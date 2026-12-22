"""Live voice session: the server half of Mindsence's real-time conversation (WebSocket /live).

What it does for one open microphone:
  * hears the stream continuously (16 kHz PCM from the browser, 32 ms at a time) with a neural voice-activity detector;
  * notices the person speaking while Mindsence is talking and says so within about 100-200 ms ("interrupt"), so the
    browser can stop its voice at once -- nobody has to press anything;
  * decides when a turn is over by looking at the pause AND what was said: a finished sentence ends the turn quickly,
    "and..." / "um" / a trailing comma gets a longer hesitation grace (voice_engine.wait_after_silence);
  * transcribes the turn and reads the voice itself (emotion probabilities, laughter/crying/breath events, pitch, loudness
    and pace compared with this person's own earlier turns) and sends it all in ONE "final" message, so the words and
    the way they were said always belong to the same turn.

What it does not do: it does not write the reply. The browser feeds the transcript into the normal chat pipeline
(crisis check, conversation memory, language model, streamed speech), exactly as for a typed message. Crisis detection
never depends on anything here.

Messages from the browser: binary = int16 PCM at 16 kHz; text JSON = {"type": "config", "lang": "en"|"auto", "ai_speaking": bool}.
Messages to the browser (JSON): ready, vad {speaking}, interrupt, interrupt_cancel, partial {text}, dropped {text} (only "hmm"/"um":
the person is thinking), final {... backchannel: true when it was just "mm-hmm"/"yeah" said over Mindsence's voice}, error {message}.
"""
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor

import numpy as np

import voice_engine as ve

FRAME = ve.FRAME                     # 512 samples = 32 ms
FRAME_MS = 32
SPEECH_ON = 0.5                      # probability that counts as speech
SPEECH_ON_WHILE_AI = 0.7             # stricter while Mindsence is talking (its own voice may leak into the microphone)
SPEECH_KEEP = 0.35                   # once speaking, quieter moments still count as speech
START_FRAMES = 3                     # ~96 ms of speech starts a turn
START_FRAMES_WHILE_AI = 5            # ~160 ms of speech over Mindsence's voice is an interruption
RESUME_FRAMES = 3
PREROLL_FRAMES = 20                  # retain 640 ms so a soft first word survives delayed speech detection
PEEK_SILENCE_MS = 240                # first look at the words, after this much silence
NOISE_GIVE_UP_MS = 900               # nothing intelligible after this much silence: it was noise, not a turn
MAX_TURN_S = 30.0
MIN_SPEECH_FRAMES = 5                # a turn needs at least ~160 ms of real speech; a click or a door slam is not a turn
PARTIAL_EVERY_S = 1.5

_asr_lock = threading.Lock()         # one recognizer pass at a time per server (the models are shared)

EVENT_MIN = 0.5
EVENT_NAMES = ("Laughter", "Cry", "Breath", "Cough", "Sneeze", "Sing", "Applause", "BGM")

_HANN_512 = np.hanning(FRAME).astype(np.float32)
_HOP = FRAME // 2


def denoise_speech(audio, noise_spec):
    """Light STFT Wiener spectral gating using the room's learned idle noise profile.

    Removes steady fan/AC/room hiss before ASR while keeping a gentle floor (0.20)
    so consonants and voice timbre stay natural without musical-noise artifacts.
    """
    if noise_spec is None or len(audio) < FRAME:
        return audio
    n = len(audio)
    pad = (FRAME - (n - FRAME) % _HOP) % _HOP
    padded = np.pad(audio, (0, pad), mode="constant")
    out = np.zeros_like(padded, dtype=np.float32)
    win_sum = np.zeros_like(padded, dtype=np.float32)
    ns2 = (noise_spec * 1.15) ** 2
    for start in range(0, len(padded) - FRAME + 1, _HOP):
        frame = padded[start:start + FRAME] * _HANN_512
        spec = np.fft.rfft(frame)
        mag2 = (spec.real ** 2 + spec.imag ** 2) + 1e-10
        gain = np.clip(1.0 - ns2 / mag2, 0.20, 1.0)
        # Smooth gain across adjacent frequency bins to suppress musical-noise chirps
        if len(gain) >= 3:
            gain[1:-1] = 0.25 * gain[:-2] + 0.50 * gain[1:-1] + 0.25 * gain[2:]
        cleaned = np.fft.irfft(spec * gain, n=FRAME).astype(np.float32)
        out[start:start + FRAME] += cleaned * _HANN_512
        win_sum[start:start + FRAME] += _HANN_512 ** 2
    nz = win_sum > 1e-6
    out[nz] /= win_sum[nz]
    return np.clip(out[:n], -1.0, 1.0)


class LiveSession:
    def __init__(self, engine, emit, lang="auto"):
        self.engine, self.emit, self.lang = engine, emit, (lang if lang in ("en", "hi", "kn") else "en")
        self.vad = engine.new_vad()
        self.baseline = ve.ProsodyBaseline()
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="live-asr")
        self.ai_speaking = False
        self._raw = bytearray()
        self._preroll = deque(maxlen=PREROLL_FRAMES)
        self._noise_rms = 0.008
        self._noise_spec = None
        self._reset_turn()
        self.version = 0

    # ----- public -----
    def configure(self, lang=None, ai_speaking=None):
        if lang in ("en", "hi", "kn") and lang != self.lang:
            self.discard()
            self.lang = lang
        if isinstance(ai_speaking, bool):
            self.ai_speaking = ai_speaking

    def discard(self):
        """A muted or switched microphone must never submit the previous partial turn."""
        self._raw.clear()
        if self.job:
            self.job[0].cancel()
        if self.pjob:
            self.pjob[0].cancel()
        self._end_turn(cancelled=True)

    def feed(self, pcm_bytes):
        """Give it the next piece of microphone audio (int16 LE, 16 kHz). Events are sent through `emit`."""
        self._raw += pcm_bytes
        step = FRAME * 2
        while len(self._raw) >= step:
            chunk = bytes(self._raw[:step])
            del self._raw[:step]
            self._frame(ve.pcm16_to_float(chunk))

    def close(self):
        self.pool.shutdown(wait=False, cancel_futures=True)

    # ----- state -----
    def _reset_turn(self):
        self.in_speech = False
        self.run_hi = 0
        self.utt = []
        self.silence_frames = 0
        self.hi_frames = 0
        self.resume_run = 0
        self.job = None              # (future, version) for the finished-turn read
        self.result = None
        self.wait_ms = None
        self.wait_why = ""
        self.pjob = None             # live caption read while still speaking
        self.last_partial_samples = 0
        self.interrupted = False

    def _audio(self):
        return np.concatenate(self.utt) if self.utt else np.zeros(0, np.float32)

    def _update_noise_profile(self, x, rms):
        self._noise_rms = self._noise_rms * 0.96 + rms * 0.04
        mag = np.abs(np.fft.rfft(x * _HANN_512)).astype(np.float32)
        if self._noise_spec is None:
            self._noise_spec = mag
        else:
            self._noise_spec = self._noise_spec * 0.94 + mag * 0.06

    # ----- the frame loop -----
    def _frame(self, x):
        p = self.vad.prob(x)
        rms = float(np.sqrt(np.mean(x * x)))
        if not self.in_speech:
            if p < 0.22:
                self._update_noise_profile(x, rms)
            self._preroll.append(x)
            thresh = SPEECH_ON_WHILE_AI if self.ai_speaking else SPEECH_ON
            above_floor = rms >= max(0.004, self._noise_rms * 1.25) or p >= 0.78
            hi = p >= thresh and above_floor
            self.run_hi = self.run_hi + 1 if hi else 0
            if self.run_hi >= (START_FRAMES_WHILE_AI if self.ai_speaking else START_FRAMES):
                self.in_speech = True
                self.utt = list(self._preroll)
                self.hi_frames = self.run_hi
                self.silence_frames = 0
                self.emit({"type": "vad", "speaking": True})
                if self.ai_speaking:
                    self.interrupted = True
                    self.emit({"type": "interrupt"})
            return

        self.utt.append(x)
        if p >= SPEECH_ON:
            self.hi_frames += 1
            self.resume_run += 1
        else:
            self.resume_run = 0
        if self.resume_run >= RESUME_FRAMES and self.silence_frames > 0:
            self._cancel_read()                                   # they are still talking: forget the pause
            self.silence_frames = 0
        elif p < SPEECH_KEEP:
            self.silence_frames += 1
        elif self.silence_frames == 0:
            pass

        total_s = len(self.utt) * FRAME / 16000.0
        silence_ms = self.silence_frames * FRAME_MS

        # live captions: a read of what has been said so far, now and then, while they keep talking
        if silence_ms == 0 and self.pjob is None and self.job is None and total_s >= 1.5 \
                and (len(self.utt) - self.last_partial_samples) * FRAME / 16000.0 >= PARTIAL_EVERY_S:
            self.last_partial_samples = len(self.utt)
            self.pjob = (self._submit(self._audio(), preview=True), self.version)
        self._poll_partial()

        if silence_ms >= PEEK_SILENCE_MS and self.job is None and self.result is None:
            if self.pjob:
                self.pjob[0].cancel()
                self.pjob = None
            self.job = (self._submit(self._audio()), self.version)
        if self.job is not None and self.result is None and self.job[0].done() and self.job[1] == self.version:
            self._got_result(self.job[0])
        if self.result is not None:
            if not self.resume_run and self.wait_ms is not None and silence_ms >= self.wait_ms:
                self._finish()
                return
        elif silence_ms >= NOISE_GIVE_UP_MS * 4 and self.job is not None:
            pass                                                   # still reading a very long turn: keep waiting for it
        if self.in_speech and total_s >= MAX_TURN_S:
            if self.result is None and self.job is None:
                self.job = (self._submit(self._audio()), self.version)
            if self.job is not None and self.job[0].done():
                if self.result is None:
                    self._got_result(self.job[0])
                if self.result is not None:
                    self._finish()

    # ----- reading the audio (in the background so listening never stalls) -----
    def _submit(self, audio, preview=False):
        lang = self.lang
        noise_spec = self._noise_spec.copy() if self._noise_spec is not None else None

        def work():
            with _asr_lock:
                # Clean steady room/fan noise before recognition while keeping raw audio for prosody.
                cleaned = denoise_speech(audio, noise_spec)
                peak = float(np.max(np.abs(cleaned), initial=0))
                speech = cleaned * min(6.0, 0.35 / peak) if 0 < peak < 0.12 else cleaned
                spoken = self.engine.spoken_language(speech, lang, preview=preview) if hasattr(self.engine, "spoken_language") else lang
                if preview and spoken == "en" and hasattr(self.engine, "peek"):
                    return {"text": self.engine.peek(speech, spoken), "lang": spoken}, audio
                if preview and spoken in getattr(self.engine, "indic_langs", ()):
                    return {"text": self.engine.indic.transcribe(speech, spoken), "lang": spoken}, audio
                return self.engine.listen(speech, spoken), audio
        return self.pool.submit(work)

    def _poll_partial(self):
        if self.pjob is not None and self.pjob[0].done():
            fut, ver = self.pjob
            self.pjob = None
            if ver == self.version and self.in_speech:
                try:
                    r, _ = fut.result()
                except Exception:
                    return
                if r["text"].strip():
                    self.emit({"type": "partial", "text": r["text"].strip(), "lang": r.get("lang", self.lang)})

    def _cancel_read(self):
        if self.job:
            self.job[0].cancel()
        self.version += 1
        self.job, self.result, self.wait_ms, self.wait_why = None, None, None, ""

    def _got_result(self, fut):
        try:
            r, audio = fut.result()
        except Exception as exc:
            self.job = None
            self.emit({"type": "error", "message": f"listening failed: {type(exc).__name__}"})
            self._end_turn(cancelled=True)
            return
        self.result = (r, audio)
        text = r["text"].strip()
        if not text or self.hi_frames < MIN_SPEECH_FRAMES:
            self.wait_ms, self.wait_why = NOISE_GIVE_UP_MS, "no words heard"
            self.result = (dict(r, text=""), audio)
            return
        p = ve.prosody(audio, text)
        slope = p["end_slope_st_s"] if p else None
        ratio = None
        if p and p.get("rate_wps") and self.baseline.rate:
            ratio = p["rate_wps"] / self.baseline.rate
        self.wait_ms, self.wait_why = ve.wait_after_silence(text, slope, ratio)
        if self.interrupted and ve.is_backchannel(text):
            # "mm-hmm" over Mindsence's voice: decide quickly (a short wait still lets "yeah, but..." run on as one turn)
            self.wait_ms, self.wait_why = 450, "a short acknowledgment while Mindsence was talking"
        self.emit({"type": "partial", "text": text, "lang": r.get("lang", self.lang), "backchannel": self.interrupted and ve.is_backchannel(text)})

    def _finish(self):
        r, audio = self.result
        text = r["text"].strip()
        if not text:
            self._end_turn(cancelled=True)
            return
        if not self.interrupted and ve.is_filler_only(text):
            # "hmm..." / "um..." and nothing else, while Mindsence is quiet: they are thinking. Not a message; keep listening.
            self.emit({"type": "dropped", "text": text, "why": "thinking out loud"})
            self._end_turn()
            return
        speech_s = len(audio) * 1.0 / 16000
        pros = ve.prosody(audio, text)
        described = self.baseline.describe(pros) if (pros and speech_s >= 0.6) else {"ready": False, "cues": [], "numbers": {}}
        events = [n for n in EVENT_NAMES if r["events"].get(n, 0.0) >= EVENT_MIN]
        self.emit({
            "type": "final", "text": text, "lang": r["lang"], "asr": r["asr"], "asr_ms": r["asr_ms"],
            "emotion": r["emotion"], "events": events,
            "prosody": {"cues": described["cues"], "numbers": described["numbers"], "ready": described["ready"],
                        "pace_wps": round(pros["rate_wps"], 2) if pros and pros.get("rate_wps") else None},
            "audio_s": round(speech_s, 2), "wait_ms": self.wait_ms, "wait_reason": self.wait_why,
            "interrupted": self.interrupted,
            "backchannel": bool(self.interrupted and ve.is_backchannel(text)),
        })
        self._end_turn()

    def _end_turn(self, cancelled=False):
        was_interrupt = self.interrupted
        self.emit({"type": "vad", "speaking": False})
        if cancelled and was_interrupt:
            self.emit({"type": "interrupt_cancel"})                # it was noise: the browser can let Mindsence carry on
        self.version += 1
        self._reset_turn()
        self._preroll.clear()
        self.vad.reset()


# ----------------------------------------------------------------------------------------------------------------
# Flask glue
# ----------------------------------------------------------------------------------------------------------------
def register(app, sock, auth, log):
    import json

    @sock.route("/live")
    def live(ws):
        from flask import request

        def send(obj):
            if obj.get("type") == "vad" and obj.get("speaking"):
                print("Voice: speech detected.", flush=True)
            ws.send(json.dumps(obj))

        if auth.current_user() is None or not auth.same_origin_ok():
            send({"type": "error", "message": "unauthenticated"})
            return
        try:
            if ve._engine is None:
                send({"type": "status", "state": "preparing"})
            engine = ve.get_engine()
        except Exception as exc:
            log.exception("Live voice engine could not start")
            send({"type": "error", "message": "voice engine not ready: " + str(exc)})
            return
        sess = LiveSession(engine, send, request.args.get("lang", "auto"))
        print("Voice: connected. Waiting for microphone audio.", flush=True)
        received_audio = False
        send({"type": "ready", "asr": engine.recognizer_for(sess.lang),
              "multilingual": bool(len(engine.indic_langs) == 2), "sample_rate": 16000, "frame": FRAME})
        try:
            while True:
                msg = ws.receive()
                if msg is None:
                    break
                if isinstance(msg, (bytes, bytearray)):
                    if not received_audio and msg:
                        print("Voice: receiving microphone audio.", flush=True)
                        received_audio = True
                    sess.feed(msg)
                else:
                    try:
                        data = json.loads(msg)
                    except ValueError:
                        continue
                    if isinstance(data, dict) and data.get("type") == "discard":
                        sess.discard()
                    elif isinstance(data, dict) and data.get("type") == "config":
                        sess.configure(data.get("lang"), data.get("ai_speaking"))
        except Exception as exc:                                    # the browser closing the socket ends the loop here
            if exc.__class__.__name__ not in ("ConnectionClosed", "ConnectionClosedOK", "ConnectionClosedError"):
                log.warning("Live voice session ended: %s", exc)
        finally:
            sess.close()
            print("Voice: disconnected.", flush=True)
