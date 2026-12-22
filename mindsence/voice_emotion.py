"""Acoustic speech-emotion recognition: what a person's VOICE sounds like (pitch, prosody, tone), from a short
recorded clip. This is deliberately a separate concept from text sentiment (sentiment.py), which only ever
looks at words. A person can say something cheerful in a flat, exhausted voice, or something sad in a bright
one -- this module reports the latter signal only, never mixes the two, and is not a clinical assessment of
anyone's mental state. See README.md "Voice emotion" for the full disclosure and limitations.

Backends (selected with MINDSENCE_VOICE_EMOTION_BACKEND, default "sensevoice"):
  sensevoice  - SenseVoice (FunAudioLLM), run locally through ONNX (no PyTorch, about 160 MB, installed and verified by run.bat).
                It reads emotion straight from the sound: the numbers are the model's own output probabilities
                (happy / sad / angry / neutral / fearful / disgust / surprised / unknown). See voice_engine.py.
                It works in the same pass that transcribes the speech, in zh/en/ja/ko/yue, and gives usable (less certain) readings in other languages.
  wav2vec2    - ehcalabres/wav2vec2-lg-xlsr-en-speech-emotion-recognition (English-only training data; this is
                the backend this project has actually run end-to-end and tested against real audio).
  emotion2vec - iic/emotion2vec_plus_base via FunASR. Implemented behind the same interface below so it can be
                selected and benchmarked once network/model-hub access is available, but it has NOT been
                evaluated in this project (downloading its weights requires reaching modelscope.cn or
                huggingface.co, both unreachable in this development sandbox). Treat it as experimental: do
                not take its presence here as a claim that it is installed, working, or more/less accurate
                than wav2vec2 -- nobody has measured that yet. See README.md "Voice emotion backends" for the
                evaluation this would need before it could become the default.

Both backends return the same shape from classify_audio(): {"emotion", "confidence", "scores", "model", "backend"}.
Nothing here is ever reached by, or able to influence, crisis detection (js/chat/safety.js) -- that runs
entirely client-side, before a message or recording is sent anywhere.
"""
import importlib.util
import os
import shutil
import subprocess
import threading

EMOTION_MODEL = os.getenv("MINDSENCE_EMOTION_MODEL", "ehcalabres/wav2vec2-lg-xlsr-en-speech-emotion-recognition")
EMOTION2VEC_MODEL = os.getenv("MINDSENCE_EMOTION2VEC_MODEL", "iic/emotion2vec_plus_base")
DEFAULT_BACKEND = "sensevoice"
BACKEND = os.getenv("MINDSENCE_VOICE_EMOTION_BACKEND", DEFAULT_BACKEND).strip().lower()
MAX_AUDIO_SECONDS = int(os.getenv("MINDSENCE_MAX_AUDIO_SECONDS", "20"))
MIN_AUDIO_SECONDS = float(os.getenv("MINDSENCE_MIN_AUDIO_SECONDS", "0.5"))

_HEAD_KEYS = ("classifier.dense.weight", "classifier.dense.bias", "classifier.output.weight", "classifier.output.bias")

_bundle = {"model": None, "error": None, "backend": None}
_lock = threading.Lock()


def _wav2vec2_deps_available():
    return all(importlib.util.find_spec(m) is not None for m in ("torch", "transformers", "librosa"))


def _emotion2vec_deps_available():
    return all(importlib.util.find_spec(m) is not None for m in ("funasr", "torch"))


def _sensevoice_available():
    import model_store
    mods = all(importlib.util.find_spec(m) is not None for m in ("onnxruntime", "kaldi_native_fbank", "numpy"))
    return mods and model_store.is_present("sensevoice")


def emotion_available(backend=None):
    """Whether the dependencies (and, for sensevoice, the model files) for the given or configured backend are there. Cheap: no model load."""
    backend = (backend or BACKEND)
    if backend == "sensevoice":
        return _sensevoice_available()
    if backend == "emotion2vec":
        return _emotion2vec_deps_available()
    return _wav2vec2_deps_available()


# ------------------------------------------------------------------
# sensevoice backend (default): one shared engine, see voice_engine.py
# ------------------------------------------------------------------
def _build_sensevoice_model():
    import voice_engine
    return {"engine": voice_engine.get_engine()}


def _classify_sensevoice(bundle, speech):
    emo = bundle["engine"].sense.analyze(speech, "auto")["emotion"]
    return {"emotion": emo["label"], "confidence": emo["confidence"], "scores": emo["scores"],
            "model": "sensevoice-small-int8-2024-07-17", "backend": "sensevoice"}


def _load_speech_basic(path):
    """16 kHz mono float32 from WAV/FLAC/OGG (soundfile), or from anything else via ffmpeg. No librosa needed."""
    import numpy as np
    import soundfile as sf

    def read(p):
        x, sr = sf.read(p, dtype="float32", always_2d=True)
        x = x.mean(axis=1)
        if sr != 16000 and x.size:
            n = int(x.size * 16000 / sr)
            x = np.interp(np.linspace(0, x.size - 1, n), np.arange(x.size), x).astype(np.float32)
        return x[: 16000 * MAX_AUDIO_SECONDS]
    try:
        return read(path), 16000
    except Exception:
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            raise ValueError("Could not read this audio format (and ffmpeg, needed for it, is not installed)")
        wav_path = path + ".conv.wav"
        try:
            subprocess.run([ffmpeg, "-y", "-i", path, "-ar", "16000", "-ac", "1", wav_path], capture_output=True, timeout=30, check=True)
            return read(wav_path), 16000
        except Exception:
            raise ValueError("Could not read this audio format")
        finally:
            try:
                os.unlink(wav_path)
            except OSError:
                pass


# ------------------------------------------------------------------
# wav2vec2 backend (older, English-only; kept selectable, needs torch + transformers + librosa installed by hand)
# ------------------------------------------------------------------
def _load_checkpoint_state(repo):
    """Raw tensors from the checkpoint (we need the classifier head transformers would discard)."""
    from huggingface_hub import hf_hub_download
    try:
        from safetensors.torch import load_file
        return load_file(hf_hub_download(repo, "model.safetensors"))
    except Exception:
        import torch
        return torch.load(hf_hub_download(repo, "pytorch_model.bin"), map_location="cpu")


def _build_emotion_model():
    """Load encoder + the model's own classifier head.

    ehcalabres/wav2vec2-lg-xlsr-en-speech-emotion-recognition was trained with a custom head
    (mean-pool -> dense -> tanh -> output). The stock Wav2Vec2ForSequenceClassification does not
    have these layers, so loading through it silently RANDOMISES the head (the
    "classifier.dense.* UNEXPECTED / classifier.weight MISSING" warning) and predictions are noise.
    """
    import torch
    from transformers import AutoConfig, Wav2Vec2FeatureExtractor, Wav2Vec2Model

    # Leave CPU for the browser and the rest of the machine; wav2vec2 on every core makes the whole PC feel frozen.
    torch.set_num_threads(int(os.getenv("MINDSENCE_TORCH_THREADS", "2")))

    config = AutoConfig.from_pretrained(EMOTION_MODEL)
    extractor = Wav2Vec2FeatureExtractor.from_pretrained(EMOTION_MODEL)
    encoder = Wav2Vec2Model.from_pretrained(EMOTION_MODEL).eval()

    state = _load_checkpoint_state(EMOTION_MODEL)
    missing = [k for k in _HEAD_KEYS if k not in state]
    if missing:
        raise RuntimeError(f"Checkpoint has no classifier head weights {missing}; "
                           "set MINDSENCE_EMOTION_MODEL to a compatible model.")

    n_labels = len(config.id2label)
    hidden = config.hidden_size
    if tuple(state["classifier.output.weight"].shape) != (n_labels, hidden):
        raise RuntimeError("Classifier head shape does not match the model config.")

    dense = torch.nn.Linear(hidden, hidden)
    output = torch.nn.Linear(hidden, n_labels)
    dense.load_state_dict({"weight": state["classifier.dense.weight"], "bias": state["classifier.dense.bias"]})
    output.load_state_dict({"weight": state["classifier.output.weight"], "bias": state["classifier.output.bias"]})

    id2label = {int(k): v for k, v in config.id2label.items()}
    return {"extractor": extractor, "encoder": encoder, "dense": dense.eval(), "output": output.eval(), "id2label": id2label}


def _classify_wav2vec2(bundle, speech):
    import torch
    m = bundle
    inputs = m["extractor"](speech, sampling_rate=16000, return_tensors="pt", padding=True)
    with torch.no_grad():
        feats = m["encoder"](inputs.input_values).last_hidden_state.mean(dim=1)   # mean pooling over time
        logits = m["output"](torch.tanh(m["dense"](feats)))
    probs = torch.softmax(logits, dim=-1)[0]

    scores = {m["id2label"][i]: round(float(p), 4) for i, p in enumerate(probs)}
    label = max(scores, key=scores.get)
    return {"emotion": label, "confidence": scores[label], "scores": scores, "model": EMOTION_MODEL, "backend": "wav2vec2"}


# ------------------------------------------------------------------
# emotion2vec backend (implemented, NOT evaluated here -- see module docstring)
# ------------------------------------------------------------------
def _build_emotion2vec_model():
    from funasr import AutoModel
    return {"engine": AutoModel(model=EMOTION2VEC_MODEL)}


def _classify_emotion2vec(bundle, speech):
    # FunASR's emotion2vec wrapper takes a waveform array directly and returns per-label scores; see its own
    # docs for the exact output shape (https://github.com/modelscope/FunASR). This path is untested here.
    out = bundle["engine"].generate(speech, granularity="utterance", extract_embedding=False)
    result = out[0] if isinstance(out, list) and out else {}
    raw_scores = dict(zip(result.get("labels", []), result.get("scores", [])))
    scores = {k: round(float(v), 4) for k, v in raw_scores.items()}
    label = max(scores, key=scores.get) if scores else "unknown"
    return {"emotion": label, "confidence": scores.get(label, 0.0), "scores": scores,
            "model": EMOTION2VEC_MODEL, "backend": "emotion2vec"}


# ------------------------------------------------------------------
# Shared: audio decoding, lazy model load, dispatch
# ------------------------------------------------------------------
def _load_speech(path):
    """librosa only decodes what libsndfile understands (WAV, FLAC, OGG/Vorbis...), not webm/opus or mp4 --
    the usual browser recording formats. The client converts to WAV before uploading, so this is normally a
    no-op; it only matters when that client-side conversion failed and the raw recording was sent instead."""
    import librosa
    try:
        return librosa.load(path, sr=16000, mono=True, duration=MAX_AUDIO_SECONDS)
    except Exception:
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            raise ValueError("Could not read this audio format (and ffmpeg, needed for it, is not installed)")
        wav_path = path + ".conv.wav"
        try:
            subprocess.run([ffmpeg, "-y", "-i", path, "-ar", "16000", "-ac", "1", wav_path],
                           capture_output=True, timeout=30, check=True)
            return librosa.load(wav_path, sr=16000, mono=True, duration=MAX_AUDIO_SECONDS)
        except Exception:
            raise ValueError("Could not read this audio format")
        finally:
            try:
                os.unlink(wav_path)
            except OSError:
                pass


def get_emotion_model():
    """Load once, on first use (keeps startup and tests fast), for whichever backend is configured."""
    if _bundle["model"] is None:
        with _lock:
            if _bundle["model"] is None:
                backend = BACKEND
                builder = {"emotion2vec": _build_emotion2vec_model, "sensevoice": _build_sensevoice_model}.get(backend, _build_emotion_model)
                try:
                    import logging
                    logging.getLogger("mindsence").info("Loading voice-emotion model (%s) ...", backend)
                    _bundle["model"] = builder()
                    _bundle["backend"] = backend
                    _bundle["error"] = None
                except Exception as exc:
                    _bundle["error"] = str(exc)
                    import logging
                    logging.getLogger("mindsence").exception("Voice-emotion model failed to load (%s)", backend)
                    raise
    return _bundle["model"]


def status():
    """For /health: never includes model weights or audio, just whether a model is ready."""
    return {"backend": BACKEND, "loaded": _bundle["model"] is not None, "error": _bundle["error"]}


def classify_audio(path):
    """Return {"emotion", "confidence", "scores", "model", "backend"} for an audio file path."""
    speech, _ = (_load_speech_basic if BACKEND == "sensevoice" else _load_speech)(path)
    if speech.size < 16000 * MIN_AUDIO_SECONDS:
        raise ValueError("Audio is too short to analyse")

    model = get_emotion_model()
    if _bundle["backend"] == "sensevoice":
        return _classify_sensevoice(model, speech)
    if _bundle["backend"] == "emotion2vec":
        return _classify_emotion2vec(model, speech)
    return _classify_wav2vec2(model, speech)
