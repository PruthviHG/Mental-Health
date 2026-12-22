"""Fish Audio text-to-speech, the only voice of this project.

- The API key lives only in the server's environment (FISH_API_KEY, e.g. in .env). It is never sent to the browser, never
  logged, and never shown by /health.
- After an error that will not fix itself in seconds (bad key, no credit, rate limit) Fish Audio is skipped for a few
  minutes, so one bad key does not add a delay to every sentence.
"""
import json
import logging
import os
import re
import threading
import time
import urllib.error
import urllib.request

log = logging.getLogger("mindsence.fish")

FISH_URL = os.getenv("MINDSENCE_FISH_URL", "https://api.fish.audio/v1/tts")
# s3-pro is the model the owner asked for; its free tier is tried once if the paid one is refused (no credit).
FISH_MODEL = os.getenv("MINDSENCE_FISH_MODEL", "s3-pro")
FISH_MODELS = [FISH_MODEL] + [m for m in ("s3-pro", "s3-pro-free") if m != FISH_MODEL]
FISH_TIMEOUT = float(os.getenv("MINDSENCE_FISH_TIMEOUT", "12"))
FISH_LATENCY = os.getenv("MINDSENCE_FISH_LATENCY", "low")          # low | normal | balanced

# The voice chosen by the owner of this project: fish.audio/m/32f5f7b797364dbd8ffcb0b048b584a7 ("Cursed Doll": young,
# breathy, intimate, able to go from sweet to a whisper). It is used for every language Fish Audio is asked to speak;
# MINDSENCE_FISH_VOICE_<LANG> overrides one language, MINDSENCE_FISH_VOICE overrides all.
VOICE_DEFAULT = "32f5f7b797364dbd8ffcb0b048b584a7"
VOICE_SARAH = VOICE_DEFAULT                  # kept so older code and tests that import the name still work
DEFAULT_VOICES = {}

# Kannada is spoken as written. Keep native script intact through the whole pipeline.
ALL_LANGS = ("en", "hi", "kn")
DEFAULT_LANGS = ALL_LANGS


def api_key():
    return os.getenv("FISH_API_KEY", "").strip()


def enabled_langs():
    raw = os.getenv("MINDSENCE_FISH_LANGS", "").strip().lower()
    if not raw:
        return set(DEFAULT_LANGS)
    if raw == "all":
        return set(ALL_LANGS)
    return {c.strip() for c in raw.split(",")} & set(ALL_LANGS)


def voice_for(lang):
    """Voice id for a language: MINDSENCE_FISH_VOICE_<LANG> if set, else MINDSENCE_FISH_VOICE, else the project voice."""
    code = (lang or "en").split("-")[0].lower()
    return os.getenv("MINDSENCE_FISH_VOICE_" + code.upper(), "").strip() or DEFAULT_VOICES.get(code) or os.getenv("MINDSENCE_FISH_VOICE", "").strip() or VOICE_DEFAULT


def wanted(lang):
    """True when Fish Audio should be tried for this language right now."""
    code = (lang or "en").split("-")[0].lower()
    return bool(api_key()) and code in enabled_langs() and time.time() >= _pause_until[0]


_pause_until = [0.0]
_lock = threading.Lock()


def _pause(seconds, why):
    with _lock:
        _pause_until[0] = time.time() + seconds
    log.warning("Fish Audio paused for %ds (%s); using the fallback voice meanwhile", seconds, why)


# How the voice leans toward the person's mood. Fish Audio S2 reads free-form [bracket] cues placed in the text
# (documented at docs.fish.audio/developer-guide/core-features/emotions); a cue at the start of a sentence sets the feeling of
# that sentence. Moving the speed a few percent adds to it. These are gentle choices for a companion, not an emotion label
# claimed about the person: the person's emotion is only ever an estimate.
EMOTION_CUES = {
    "sad": "[soft tone][reassuring] ", "fearful": "[soft tone][calm] ", "angry": "[calm] ", "disgust": "[calm] ",
    "happy": "[happy] ", "surprised": "", "neutral": "",
}
EMOTION_SPEED = {"sad": 0.92, "fearful": 0.94, "angry": 0.95, "disgust": 0.97, "neutral": 1.0, "surprised": 1.02, "happy": 1.04}


def expressive_text(text, emotion=None):
    """Turn the app's own soft cues into Fish Audio's, and add the mood cue. [sigh]/[laugh] arrive from the browser as
    "haah..." / "heh..." (or as brackets when the server is called directly). Breath-only cues have no Fish equivalent and are dropped."""
    t = text
    t = re.sub(r"\bhaah\.\.\.", "[sighing] ", t, flags=re.I)
    t = re.sub(r"\bheh\.\.\.", "[chuckling] ha ha ", t, flags=re.I)
    t = re.sub(r"\[sigh\]", "[sighing] ", t, flags=re.I)
    t = re.sub(r"\[laugh\]", "[chuckling] ha ha ", t, flags=re.I)
    t = re.sub(r"\[(hmm|ahh|oh)\]", lambda m: m.group(1).capitalize() + "... ", t, flags=re.I)
    t = re.sub(r"\[breath\]", " ", t, flags=re.I)
    t = re.sub(r"\s+", " ", t).strip()
    return EMOTION_CUES.get(emotion or "", "") + t


def wav_bytes_to_array(data):
    """(float32 samples in [-1, 1], sample_rate) from WAV bytes -- stdlib only (`wave`), no extra dependency.
    For decoding this module's own fmt="wav" output (the startup self-test's round trip, and bootstrap.py's
    Whisper-speed calibration); the app's real TTS traffic to the browser stays MP3 and is never decoded here."""
    import io
    import wave
    import numpy as np
    with wave.open(io.BytesIO(data), "rb") as w:
        sr, sw, ch, n = w.getframerate(), w.getsampwidth(), w.getnchannels(), w.getnframes()
        raw = w.readframes(n)
    if sw == 2:
        samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif sw == 1:
        samples = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sw == 4:
        samples = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"unsupported WAV sample width: {sw} bytes")
    if ch > 1:
        samples = samples.reshape(-1, ch).mean(axis=1)
    return samples.astype(np.float32), sr


def _open_audio(text, lang, extra_rate, emotion, fmt, sample_rate):
    """Open the Fish response. The caller closes it on completion or interruption."""
    speed = (1.0 + int(extra_rate) / 100.0 + 0.04) * EMOTION_SPEED.get(emotion or "", 1.0)
    speed = max(0.5, min(2.0, speed))
    body = {
        "text": expressive_text(text, emotion), "reference_id": voice_for(lang), "format": fmt,
        "latency": FISH_LATENCY, "normalize": True, "prosody": {"speed": round(speed, 2)},
    }
    if fmt == "mp3":
        body["mp3_bitrate"] = 128
    if sample_rate:
        body["sample_rate"] = int(sample_rate)
    body = json.dumps(body).encode("utf-8")
    last_code = None
    for model in FISH_MODELS:
        req = urllib.request.Request(FISH_URL, data=body, method="POST", headers={
            "Authorization": "Bearer " + api_key(), "Content-Type": "application/json", "model": model,
        })
        try:
            return urllib.request.urlopen(req, timeout=FISH_TIMEOUT)
        except urllib.error.HTTPError as e:
            e.close()
            last_code = e.code
            if e.code in (400, 402, 403, 404) and model != FISH_MODELS[-1]:
                continue                                    # this model is refused for this key: try the other one
            if e.code in (401, 402, 403):
                _pause(900, "HTTP %d - check the key or the credit" % e.code)
            elif e.code in (429, 503):
                _pause(60, "HTTP %d - busy" % e.code)
            raise RuntimeError("Fish Audio HTTP %d" % e.code) from None          # never include the request (it holds the key)
        except Exception as e:
            log.warning("Fish Audio request failed (%s)", type(e).__name__)
            raise RuntimeError("Fish Audio unreachable") from None
    else:
        raise RuntimeError("Fish Audio HTTP %s" % last_code)


def synthesize(text, lang, extra_rate=0, emotion=None, fmt="mp3", sample_rate=None):
    """Complete MP3 clips for typed chat or WAV clips for setup checks."""
    with _open_audio(text, lang, extra_rate, emotion, fmt, sample_rate) as resp:
        audio = resp.read()
    if len(audio) < 200:
        raise RuntimeError("Fish Audio returned no audio")
    return audio


PCM_RATE = 24000


def stream_pcm(text, lang, extra_rate, emotion):
    """Yield signed little-endian mono samples as soon as they arrive."""
    with _open_audio(text, lang, extra_rate, emotion, "pcm", PCM_RATE) as response:
        block = response.read(4096)
        if len(block) < 2 or block.startswith((b"RIFF", b"ID3", b'{"error"')):
            raise RuntimeError("Unexpected Fish Audio response")
        while block:
            yield block
            block = response.read(4096)
