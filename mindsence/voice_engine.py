"""The listening half of live voice: hear speech, decide when a turn is over, transcribe, and read the voice itself.

Everything here runs on the person's own computer (CPU, onnxruntime / sherpa-onnx). Nothing needs an API key.

  SileroVAD       hears speech vs. not-speech 31 times a second (also drives barge-in)
  SenseVoice      ONE pass over the audio gives: the words (zh/en/ja/ko/yue), the spoken language, an acoustic emotion
                  distribution, and sound events (laughter, crying, breath, cough). The emotion numbers are the model's
                  own probabilities, read from its output layer -- not a guess made up by us.
  WhisperASR      the words for every other language (Whisper through sherpa-onnx)
  prosody         pitch, loudness, pace and pitch-ending of the audio, compared with this person's own baseline in the
                  same conversation ("a bit higher and faster than usual"). These are measurements, not diagnoses.
  turn taking     how long to wait after a pause, given what was said so far: a finished sentence ends the turn quickly,
                  a trailing "and..." / "um" / comma gets a longer hesitation grace.

Voice emotion is an ESTIMATE. It is shown and used with its uncertainty, and the unsure case ("unknown") stays unsure.
Crisis detection never depends on anything in this file (it runs in the browser, on the words, before anything else).
"""
import math
import os
import re
import threading
import time

import numpy as np

import model_store

SR = 16000
FRAME = 512                      # Silero frame: 32 ms at 16 kHz

# ---------------------------------------------------------------------------------------------------------------
# Voice activity detection
# ---------------------------------------------------------------------------------------------------------------
class SileroVAD:
    def __init__(self, onnx_path):
        import onnxruntime as ort
        so = ort.SessionOptions(); so.intra_op_num_threads = 1; so.inter_op_num_threads = 1
        self.sess = ort.InferenceSession(onnx_path, sess_options=so, providers=["CPUExecutionProvider"])
        self.reset()

    def reset(self):
        self.h = np.zeros((2, 1, 64), dtype=np.float32)
        self.c = np.zeros((2, 1, 64), dtype=np.float32)

    def prob(self, frame):
        """Speech probability (0..1) of exactly 512 float32 samples in [-1, 1]."""
        out, self.h, self.c = self.sess.run(None, {"x": frame.reshape(1, FRAME).astype(np.float32), "h": self.h, "c": self.c})
        return float(out[0][0])


# ---------------------------------------------------------------------------------------------------------------
# SenseVoice: words + language + acoustic emotion + sound events, from one pass
# ---------------------------------------------------------------------------------------------------------------
SV_LANG_IDS = {"auto": 0, "zh": 3, "en": 4, "yue": 7, "ja": 11, "ko": 12}
SV_TEXT_LANGS = ("zh", "en", "yue", "ja", "ko")           # SenseVoice transcribes these well; everything else goes to Whisper
EMOTION_TOKENS = {"HAPPY": "happy", "SAD": "sad", "ANGRY": "angry", "NEUTRAL": "neutral", "FEARFUL": "fearful",
                  "DISGUSTED": "disgust", "SURPRISED": "surprised", "EMO_UNKNOWN": "unknown"}
EVENT_TOKENS = ("Speech", "BGM", "Laughter", "Applause", "Cry", "Sneeze", "Breath", "Cough", "Sing", "Speech_Noise")


def _softmax(v):
    e = np.exp(v - np.max(v))
    return e / e.sum()


class SenseVoice:
    def __init__(self, folder, threads=2):
        import onnxruntime as ort
        so = ort.SessionOptions(); so.intra_op_num_threads = threads
        self.sess = ort.InferenceSession(os.path.join(folder, "model.int8.onnx"), sess_options=so, providers=["CPUExecutionProvider"])
        meta = self.sess.get_modelmeta().custom_metadata_map
        self.neg_mean = np.array([float(x) for x in meta["neg_mean"].split(",")], dtype=np.float32)
        self.inv_std = np.array([float(x) for x in meta["inv_stddev"].split(",")], dtype=np.float32)
        self.lfr_m, self.lfr_n = int(meta["lfr_window_size"]), int(meta["lfr_window_shift"])
        self.with_itn, self.without_itn = int(meta["with_itn"]), int(meta["without_itn"])
        self.tok = {}
        self.id = {}
        with open(os.path.join(folder, "tokens.txt"), encoding="utf-8") as f:
            for line in f:
                piece, idx = line.rstrip("\n").rsplit(" ", 1)
                self.tok[int(idx)] = piece; self.id[piece] = int(idx)
        self.emo_ids = [(self.id[f"<|{k}|>"], v) for k, v in EMOTION_TOKENS.items()]
        self.evt_ids = [(self.id[f"<|{k}|>"], k) for k in EVENT_TOKENS]
        lo, hi = self.id["<|zh|>"], self.id["<|su|>"]
        self.lang_ids = [(i, self.tok[i][2:-2]) for i in range(lo, hi + 1)]
        self._lock = threading.Lock()
        self._knf = None

    def _fbank(self, wav):
        import kaldi_native_fbank as knf
        o = knf.FbankOptions()
        o.frame_opts.dither = 0; o.frame_opts.snip_edges = False; o.frame_opts.window_type = "hamming"
        o.frame_opts.samp_freq = SR; o.mel_opts.num_bins = 80; o.energy_floor = 0
        f = knf.OnlineFbank(o)
        f.accept_waveform(SR, (wav * 32768.0).tolist()); f.input_finished()
        n = f.num_frames_ready
        x = np.stack([f.get_frame(i) for i in range(n)])
        m, s = self.lfr_m, self.lfr_n
        x = np.concatenate([np.repeat(x[:1], (m - 1) // 2, 0), x])         # low-frame-rate stacking, as the model was trained
        n_out = (n + s - 1) // s
        need = (n_out - 1) * s + m
        if len(x) < need:
            x = np.concatenate([x, np.repeat(x[-1:], need - len(x), 0)])
        out = np.stack([x[i * s:i * s + m].reshape(-1) for i in range(n_out)])
        return ((out + self.neg_mean) * self.inv_std).astype(np.float32)

    def analyze(self, wav, lang_hint="auto"):
        """wav: float32 mono 16 kHz. Returns text, language, emotion (with probabilities) and sound events."""
        if wav.size < SR * 0.25:
            raise ValueError("audio too short")
        wav = np.asarray(wav[: SR * 40], dtype=np.float32)
        x = self._fbank(wav)[None]
        lang_id = SV_LANG_IDS.get(lang_hint if lang_hint in SV_LANG_IDS else "auto", 0)
        with self._lock:
            logits = self.sess.run(None, {"x": x, "x_length": np.array([x.shape[1]], dtype=np.int32),
                                          "language": np.array([lang_id], dtype=np.int32),
                                          "text_norm": np.array([self.with_itn], dtype=np.int32)})[0][0]
        # The model always writes four "header" tokens first: language, emotion, sound event, text style.
        lang_p = _softmax(logits[0][[i for i, _ in self.lang_ids]])
        emo_p = _softmax(logits[1][[i for i, _ in self.emo_ids]])
        evt_p = _softmax(logits[2][[i for i, _ in self.evt_ids]])
        lang_best = int(np.argmax(lang_p))
        emo_scores = {name: round(float(p), 4) for (_, name), p in zip(self.emo_ids, emo_p)}
        label = max(emo_scores, key=emo_scores.get)
        # words: greedy CTC over the remaining frames
        ids = logits[4:].argmax(axis=1)
        pieces, prev = [], -1
        for i in ids:
            if i != prev and i != 0:
                p = self.tok.get(int(i), "")
                if not (p.startswith("<|") and p.endswith("|>")):
                    pieces.append(p)
            prev = i
        text = "".join(pieces).replace("▁", " ").strip()
        return {"text": text, "lang": self.lang_ids[lang_best][1], "lang_confidence": round(float(lang_p[lang_best]), 4),
                "emotion": {"label": label, "confidence": emo_scores[label], "scores": emo_scores},
                "events": {name: round(float(p), 4) for (_, name), p in zip(self.evt_ids, evt_p)}}


# ---------------------------------------------------------------------------------------------------------------
# Whisper (every other language)
# ---------------------------------------------------------------------------------------------------------------
def _native_path(path):
    # On Windows sherpa's token reader uses a narrow path. Keep the Unicode workspace prefix out of it.
    if os.name == "nt":
        try:
            relative = os.path.relpath(path)
            if relative.isascii():
                return relative
        except ValueError:
            pass  # Different drive.
        if not path.isascii():
            import ctypes
            short = ctypes.create_unicode_buffer(32768)
            if ctypes.windll.kernel32.GetShortPathNameW(str(path), short, len(short)) and short.value.isascii():
                return short.value
            raise RuntimeError("Launch run.bat in the project folder so speech files can be opened by relative path.")
    return path


class ParakeetASR:
    """English final transcripts. Short live previews still use the fast SenseVoice pass."""
    def __init__(self, threads):
        import sherpa_onnx
        def file(name):
            return _native_path(model_store.path("parakeet-en", name))
        self.rec = sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=file("encoder.int8.onnx"), decoder=file("decoder.int8.onnx"),
            joiner=file("joiner.int8.onnx"), tokens=file("tokens.txt"),
            model_type="nemo_transducer", num_threads=threads)
        self.lock = threading.Lock()

    def transcribe(self, wav):
        with self.lock:
            stream = self.rec.create_stream()
            stream.accept_waveform(SR, np.asarray(wav, dtype=np.float32))
            self.rec.decode_stream(stream)
            return stream.result.text.strip()


class WhisperASR:
    def __init__(self, key, threads=2):
        self.key, self.threads = key, threads
        self.size = key.split("-", 1)[1]
        self.folder = model_store.path(key)
        self._rec = {}                       # language -> recognizer (at most two kept: each one holds the model in memory)
        self._lock = threading.Lock()

    def _recognizer(self, lang):
        import sherpa_onnx
        if lang not in self._rec:
            if len(self._rec) >= 2:
                self._rec.pop(next(iter(self._rec)))
            f = lambda n: _native_path(os.path.join(self.folder, f"{self.size}-{n}"))
            self._rec[lang] = sherpa_onnx.OfflineRecognizer.from_whisper(
                encoder=f("encoder.int8.onnx"), decoder=f("decoder.int8.onnx"), tokens=f("tokens.txt"),
                language=lang or "", task="transcribe", num_threads=self.threads, decoding_method="greedy_search")
        return self._rec[lang]

    def transcribe(self, wav, lang=None):
        with self._lock:
            rec = self._recognizer(lang if lang and lang != "auto" else "")
            s = rec.create_stream()
            s.accept_waveform(SR, np.asarray(wav[: SR * 29], dtype=np.float32))
            rec.decode_stream(s)
            return s.result.text.strip()


# ---------------------------------------------------------------------------------------------------------------
# Prosody: pitch, loudness, pace, and how the sentence ends
# ---------------------------------------------------------------------------------------------------------------
def f0_track(x, sr=SR, fmin=70.0, fmax=400.0):
    """Pitch in Hz per 10 ms frame (0 where there is no clear pitch), by autocorrelation."""
    win, hop = 800, 160
    if x.size < win:
        return np.zeros(0), np.zeros(0)
    n = 1 + (x.size - win) // hop
    idx = np.arange(win)[None, :] + hop * np.arange(n)[:, None]
    fr = x[idx] * np.hanning(win)[None, :]
    fr = fr - fr.mean(axis=1, keepdims=True)
    spec = np.fft.rfft(fr, n=2048, axis=1)
    ac = np.fft.irfft(spec * np.conj(spec), axis=1)[:, :win]
    e0 = ac[:, 0] + 1e-9
    lo, hi = int(sr / fmax), int(sr / fmin)
    seg = ac[:, lo:hi] / e0[:, None]
    lag = seg.argmax(axis=1) + lo
    peak = seg.max(axis=1)
    rms = np.sqrt(e0 / win / 0.375)                                 # undo the Hann window's energy loss (about 3/8)
    voiced = (peak > 0.35) & (rms > 0.008)
    f0 = np.where(voiced, sr / lag, 0.0)
    return f0, rms


def _st(hz):
    return 12.0 * np.log2(np.asarray(hz, dtype=np.float64) / 100.0)


def prosody(wav, text=None):
    """Measurements of one spoken turn. Returns None if there is too little voiced speech to measure."""
    f0, rms = f0_track(np.asarray(wav, dtype=np.float32))
    if f0.size == 0:
        return None
    v = f0 > 0
    if v.sum() < 20:
        return None
    st = _st(f0[v])
    # remove octave jumps: keep values within 9 semitones of the median
    med = float(np.median(st)); keep = np.abs(st - med) < 9
    st = st[keep] if keep.sum() >= 15 else st
    active = rms > max(0.008, float(np.percentile(rms, 30)) * 1.5)
    db = 20 * np.log10(np.maximum(rms[active], 1e-5)) if active.any() else np.array([-60.0])
    # how the end sounds: slope of the last ~0.5 s of voiced pitch, semitones per second
    tail = np.where(v)[0]
    tail = tail[tail >= tail.max() - 50] if tail.size else tail
    slope = None
    if tail.size >= 8:
        t = tail * 0.01
        slope = float(np.polyfit(t, _st(f0[tail]), 1)[0])
        if abs(slope) > 40:                                      # a pitch-tracking glitch, not a real movement
            slope = None
    speech_s = max(0.3, float(active.sum()) * 0.01)
    rate = None
    if text:
        cjk = len(re.findall(r"[぀-ヿ㐀-鿿가-힯]", text))
        words = cjk * 0.6 if cjk > len(text) * 0.3 else len(text.split())
        rate = words / speech_s if words else None
    return {"f0_median_st": float(np.median(st)), "f0_std_st": float(np.std(st)), "level_db": float(np.percentile(db, 75)),
            "end_slope_st_s": slope, "rate_wps": rate, "voiced_s": round(float(v.sum()) * 0.01, 2), "speech_s": round(speech_s, 2)}


class ProsodyBaseline:
    """This person's own usual voice in this conversation. Changes are only reported against it, and only once there is
    enough of it (3 clear turns); before that, nothing is claimed."""
    MIN_TURNS = 3

    def __init__(self):
        self.n, self.f0, self.std, self.db, self.rate = 0, None, None, None, None

    def describe(self, p):
        """Plain-words observations about p relative to the baseline, then fold p into the baseline."""
        if not p or p["voiced_s"] < 0.6:
            return {"ready": False, "cues": [], "numbers": {}}
        out = {"ready": self.n >= self.MIN_TURNS, "cues": [], "numbers": {}}
        if out["ready"]:
            d_st = p["f0_median_st"] - self.f0
            d_db = p["level_db"] - self.db
            out["numbers"] = {"pitch_shift_semitones": round(d_st, 1), "loudness_shift_db": round(d_db, 1)}
            if d_st >= 1.8: out["cues"].append("higher pitched than their usual")
            elif d_st <= -1.8: out["cues"].append("lower pitched than their usual")
            if d_db >= 4: out["cues"].append("louder than their usual")
            elif d_db <= -5: out["cues"].append("quieter and softer than their usual")
            if self.std and self.std > 0.3:
                r = p["f0_std_st"] / self.std
                out["numbers"]["pitch_variation_ratio"] = round(r, 2)
                if r >= 1.5: out["cues"].append("more animated, with more pitch movement")
                elif r <= 0.6: out["cues"].append("flatter, with little pitch movement")
            if p["rate_wps"] and self.rate:
                r = p["rate_wps"] / self.rate
                out["numbers"]["pace_ratio"] = round(r, 2)
                if r >= 1.3: out["cues"].append("speaking faster than their usual")
                elif r <= 0.72: out["cues"].append("speaking slower than their usual")
        self.n += 1
        self.f0 = p["f0_median_st"] if self.f0 is None else 0.75 * self.f0 + 0.25 * p["f0_median_st"]
        self.std = p["f0_std_st"] if self.std is None else 0.75 * self.std + 0.25 * p["f0_std_st"]
        self.db = p["level_db"] if self.db is None else 0.75 * self.db + 0.25 * p["level_db"]
        if p["rate_wps"]:
            self.rate = p["rate_wps"] if self.rate is None else 0.75 * self.rate + 0.25 * p["rate_wps"]
        return out


# ---------------------------------------------------------------------------------------------------------------
# Turn taking
# ---------------------------------------------------------------------------------------------------------------
_HESITATION_EN = {"and", "but", "so", "because", "cause", "or", "um", "uh", "uhh", "umm", "er", "erm", "hmm", "like", "well", "then", "if", "when",
                  "that", "to", "of", "the", "a", "an", "my", "i", "it", "is", "was", "with", "for", "about", "just", "maybe", "also", "not", "than"}
# Words a finished sentence almost never ends on. The recognizer adds a full stop after the last word of every
# pause, so even "...tired lately and." is treated as unfinished.
_NEVER_FINAL_EN = {"and", "but", "because", "cause", "or", "um", "uh", "uhh", "umm", "er", "erm", "to", "of", "the", "a", "an", "my",
                   "with", "for", "if", "when", "then", "than", "also"}
_TERMINAL = re.compile(r"[.!?…。！？।؟]+[\"')\]”]*$")
_QUESTION = re.compile(r"[?？؟]+[\"')\]”]*$")
_UNFINISHED = re.compile(r"(,|;|:|—|-|…|\.\.\.|、|，)\s*$")


# ---- acknowledgments ("hmm", "yeah", "I see") versus a real interruption -------------------------------------------------
# Said while Mindsence is talking, these mean "go on, I'm listening": it should not stop. Anything with another word in it
# ("yeah but wait", "no", "stop", a question) is a real interruption. Words that can also mean "no" or "stop" are not listed.
_BACKCHANNEL = {
    "en": "mm mmm mhm mmhm hmm hm uh-huh uhhuh uh huh yeah yes yep yup ok okay right sure i see got it oh ah aha wow really true exactly alright "
          "cool nice mm-hmm mm-hm uh-huh sure sure indeed gotcha huh",
    "es": "sí si ajá aja claro vale ya entiendo mm mmm mhm hmm ah oh ok okay exacto cierto ya veo",
    "fr": "oui ouais mm mmm mhm hmm ah oh ok okay d'accord voilà je vois exactement bien sûr ben",
    "de": "ja jap mhm mm hmm ah oh ok okay genau verstehe aha klar stimmt",
    "pt": "sim é aham uhum certo ok okay entendi hmm mm ah oh claro exato",
    "it": "sì si già certo ok okay capisco mm mhm hmm ah oh aha esatto davvero",
    "hi": "हाँ हां हम्म अच्छा ठीक जी हूँ हम्म्म हाँजी haan han achha accha theek thik ji hmm hm ok okay",
    "kn": "ಹೌದು ಹೂಂ ಹ್ಮ್ ಹ್ಮ್ಮ್ ಹಾಂ ಸರಿ ಆಯ್ತು ಅಹಾ ಓಹ್ ಹೌದಾ haudu houdu sari aytu hmm",
    "zh": "嗯 哦 对 是 好 好的 啊 对对 嗯嗯 是的 明白 哦哦 嗯哼 噢 行 对的",
    "ja": "うん はい ええ そう そうですね なるほど ああ へえ ふーん うんうん はいはい そっか",
}
_BACK_WORDS = {w for s in _BACKCHANNEL.values() for w in s.split()} - {"i", "it", "got", "see"}
_FILLER_ONLY = {"um", "uh", "umm", "uhh", "er", "erm", "hmm", "hm", "mm", "mmm", "hmmm", "呃", "嗯", "えっと", "あの", "अम्म", "हम्म", "हम्म्म", "ಹ್ಮ್", "ಹ್ಮ್ಮ್", "ಹೂಂ", "ಉಮ್"}
_CJK = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\u0900-\u097f]")


def _tokens(text):
    t = re.sub(r"[^\w\s'\-\u0900-\u0963\u0c80-\u0cff\u3040-\u30ff\u3400-\u9fff]", " ", (text or "").lower())
    return [w.strip("-'") for w in t.split() if w.strip("-'")]


def _segment_cjk(s, vocab):
    """True if the string is made only of words from vocab (no spaces in these scripts)."""
    ok = [True] + [False] * len(s)
    for i in range(1, len(s) + 1):
        for j in range(max(0, i - 6), i):
            if ok[j] and s[j:i] in vocab:
                ok[i] = True
                break
    return ok[len(s)]


def is_backchannel(text):
    """Only acknowledgment sounds/words, at most six of them, no question: "mm-hmm", "yeah", "right, I see", "嗯嗯"."""
    t = (text or "").strip()
    if not t or len(t) > 40 or re.search(r"[?？]", t):
        return False
    words = _tokens(re.sub(r"\b(i see|got it)\b", "okay", t, flags=re.I))
    if not words or len(words) > 6:
        return False
    if " ".join(words) in {"ठीक है", "हाँ जी", "ಸರಿ ಸರಿ", "ಹೌದು ಸರಿ", "ಅರ್ಥ ಆಯ್ತು"}:
        return True
    if all(w in _BACK_WORDS or w in _FILLER_ONLY for w in words):
        return True
    compact = "".join(words)
    return bool(_CJK.search(compact)) and _segment_cjk(compact, _BACK_WORDS | _FILLER_ONLY)


def is_filler_only(text):
    """Only "um", "uh", "hmm": the person is thinking out loud, not saying anything to answer."""
    words = _tokens(text)
    return bool(words) and len(words) <= 3 and all(w in _FILLER_ONLY for w in words)


def wait_after_silence(text, end_slope=None, rate_ratio=None):
    """How long (milliseconds of silence) to wait before treating the turn as finished. Returns (ms, reason).

    Heuristic, tuned for English words and for any language's punctuation and pitch ending. A sentence that sounds finished
    ends the turn quickly (so replies feel immediate); a trailing 'and', 'um' or comma gets a longer hesitation grace so a
    person who is thinking is not talked over. Slower speakers get proportionally more time."""
    t = (text or "").strip()
    if not t:
        return 700, "no words yet"
    words = _tokens(t)
    last = words[-1] if words else ""
    ms, why = 680, "normal pause"
    if _QUESTION.search(t):
        ms, why = 360, "a question"
    elif _TERMINAL.search(t) and not re.search(r"(\.\.\.|…)\s*$", t):
        ms, why = 550, "a finished sentence"
        if end_slope is not None and end_slope > 4:                  # pitch still rising: may be going on
            ms, why = 640, "finished sentence but the pitch is still rising"
    if re.search(r"(\.\.\.|…)\s*$", t) or _UNFINISHED.search(t):
        ms, why = 1500, "trailing off or a comma"
    elif last in {"और", "लेकिन", "कि", "क्योंकि", "अगर", "तो", "मतलब", "हम्म", "अम्म", "मगर", "पर",
                  "ಮತ್ತು", "ಆದರೆ", "ಏಕೆಂದರೆ", "ಯಾಕೆಂದರೆ", "ಅಂದರೆ", "ಮತ್ತೆ", "ಹ್ಮ್", "ಉಮ್",
                  "aur", "lekin", "kyunki", "matlab", "aadre", "andre", "matte"} and not _QUESTION.search(t):
        ms, why = 1550, "unfinished phrase"
    elif (last in {"i", "from", "by", "we", "they", "your", "at", "into", "जिसका", "वाला", "के", "ನನ್ನ", "ಅವರ"}
          or re.search(r"\b(?:please play|play the song|i meant|i want to|can you|i was saying)[.!?]*$", t, re.I)):
        ms, why = 1650, "waiting for the rest of a phrase"
    elif last in _NEVER_FINAL_EN and not _QUESTION.search(t):
        ms, why = 1500, f"ended on '{last}'"
    elif last in _HESITATION_EN and not _TERMINAL.search(t):
        ms, why = 1500, f"ended on '{last}'"
    elif len(words) <= 2 and not _TERMINAL.search(t):
        ms, why = 850, "very short and not finished"
    if rate_ratio and rate_ratio < 0.8:                              # a slow, careful speaker
        ms = int(ms * 1.25)
    return min(ms, 2200), why


def pcm16_to_float(b):
    return np.frombuffer(b, dtype="<i2").astype(np.float32) / 32768.0


def float_to_pcm16(x):
    return (np.clip(x, -1, 1) * 32767.0).astype("<i2").tobytes()


# ---------------------------------------------------------------------------------------------------------------
# The engine: loads once, used by every live session
# ---------------------------------------------------------------------------------------------------------------
class IndicASR:
    """Separate CTC recognizers keep Hindi and Kannada in the selected script."""
    def __init__(self, threads):
        self.threads = threads
        self.models = {}
        self.lock = threading.Lock()

    def transcribe(self, wav, lang):
        import sherpa_onnx
        key = "indic-" + lang
        with self.lock:
            if lang not in self.models:
                self.models[lang] = sherpa_onnx.OfflineRecognizer.from_nemo_ctc(
                    model=_native_path(model_store.path(key, "model.int8.onnx")), tokens=_native_path(model_store.path(key, "tokens.txt")),
                    num_threads=self.threads)
            recognizer = self.models[lang]
            stream = recognizer.create_stream()
            stream.accept_waveform(SR, np.asarray(wav, dtype=np.float32))
            recognizer.decode_stream(stream)
            return stream.result.text.replace("▁", " ").strip()


class VoiceEngine:
    def __init__(self, whisper_key="whisper-tiny", threads=None):
        self.threads = threads or max(1, min(4, (os.cpu_count() or 2) // 2))
        self.whisper_key = whisper_key
        self.vad_path = model_store.path("silero-vad", "silero_vad.onnx")
        self.sense = SenseVoice(model_store.path("sensevoice"), threads=self.threads)
        self.whisper = WhisperASR(whisper_key, threads=self.threads)
        self.detector = None
        self.english = None
        if os.getenv("MINDSENCE_BACKGROUND_ASR") != "1":
            self.load_english()
        self.indic = IndicASR(self.threads)
        self.indic_langs = {code for code in ("hi", "kn") if model_store.is_present("indic-" + code)}
        if not os.path.isfile(self.vad_path):
            raise FileNotFoundError(self.vad_path)                # fail fast without building a throwaway ONNX session
        self.loaded_at = time.time()

    def load_english(self):
        if not self.english and model_store.is_present("parakeet-en") and os.getenv("MINDSENCE_EN_ASR") != "sensevoice":
            try:
                self.english = ParakeetASR(self.threads)
            except Exception as exc:
                print("English ASR falling back to SenseVoice:", type(exc).__name__)

    def refresh_indic(self):
        self.indic_langs = {code for code in ("hi", "kn") if model_store.is_present("indic-" + code)}

    def spoken_language(self, wav, selected, preview=False):
        """The picker decides. Guessing per turn wrote accented English in Devanagari."""
        # shortcut: the detector still loads but is unused here; remove it, or add an "Auto" choice that calls it.
        return selected

    def recognizer_for(self, lang):
        if lang == "en":
            return "parakeet-en" if self.english else "sensevoice"
        return "indic-" + lang if lang in self.indic_langs else self.whisper_key

    def new_vad(self):
        return SileroVAD(self.vad_path)                           # one per session: it carries the stream's memory

    def listen(self, wav, lang_hint=None):
        """Words + acoustic emotion + events for one finished turn. lang_hint: an app language code or None for automatic."""
        base = (lang_hint or "auto").split("-")[0].lower()
        t0 = time.time()
        sv_hint = base if base in SV_TEXT_LANGS else "auto"
        sv = self.sense.analyze(wav, sv_hint)
        use_sv = base in SV_TEXT_LANGS or (base in ("auto", "") and sv["lang"] in SV_TEXT_LANGS and sv["lang_confidence"] >= 0.5)
        text, engine = sv["text"], "sensevoice"
        if base == "en" and self.english:
            accurate = self.english.transcribe(wav)
            if accurate:
                text, engine = accurate, "parakeet-en"
        elif base in self.indic_langs:
            text, engine = self.indic.transcribe(wav, base), "indic-" + base
        elif not use_sv:
            text, engine = self.whisper.transcribe(wav, base if base not in ("auto", "") else None), "whisper-" + self.whisper.size
        if base in ("hi", "kn", "en"):
            sv["lang"] = base
        sv["text"], sv["asr"], sv["asr_ms"] = text, engine, int((time.time() - t0) * 1000)
        return sv

    def peek(self, wav, lang_hint=None):
        """A quick read of the turn SO FAR, used only to decide how long to wait. SenseVoice is fast enough (tens of ms)."""
        base = (lang_hint or "auto").split("-")[0].lower()
        return self.sense.analyze(wav, base if base in SV_TEXT_LANGS else "auto")["text"]


# ---------------------------------------------------------------------------------------------------------------
# One shared engine per server process (loading it takes a few seconds; every live session and /analyze-emotion reuse it)
# ---------------------------------------------------------------------------------------------------------------
_engine = None
_engine_error = None
_engine_lock = threading.Lock()


def whisper_choice():
    """Which Whisper size to use: MINDSENCE_WHISPER, else what the setup step measured as best for this computer."""
    env = os.environ.get("MINDSENCE_WHISPER", "").strip()
    if env.startswith("whisper-") and env in model_store.MODELS:
        return env
    ready = model_store.read_ready()
    key = ready.get("asr")
    for option in (key, "whisper-small", "whisper-base", "whisper-tiny"):
        if option in model_store.MODELS and option.startswith("whisper-") and model_store.is_present(option):
            return option
    return "whisper-tiny"


def _ensure_core_models():
    missing = [k for k in ("silero-vad", "sensevoice") if not model_store.is_present(k)]
    if not missing:
        return
    if len(missing) == 1:
        model_store.ensure(missing[0], quiet=True)
        return
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=2) as pool:
        futs = [pool.submit(model_store.ensure, k, True) for k in missing]
        for f in futs:
            f.result()


def get_engine():
    global _engine, _engine_error
    if _engine is None:
        _ensure_core_models()
        with _engine_lock:
            if _engine is None:
                try:
                    _engine = VoiceEngine(whisper_choice())
                    _engine_error = None
                except Exception as exc:
                    _engine_error = f"{type(exc).__name__}: {exc}"
                    raise
    return _engine


def engine_status():
    return {"loaded": _engine is not None, "error": _engine_error,
            "multilingual": bool(_engine and len(_engine.indic_langs) == 2),
            "asr": {lang: _engine.recognizer_for(lang) for lang in ("en", "hi", "kn")} if _engine else None}
