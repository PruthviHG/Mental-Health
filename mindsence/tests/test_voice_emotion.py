"""Tests for the voice_emotion.py backend-selection interface itself (wav2vec2 vs emotion2vec): dependency
detection, lazy loading, dispatch, and status reporting. These never download real model weights -- that would
need network access this environment (and CI in general) does not have -- so model construction/inference is
monkeypatched. See tests/test_emotion_head.py for math verified against a real (if untrained) wav2vec2 head,
and tests/test_backend.py for the /analyze-emotion HTTP contract and audio-format edge cases.
"""
import pytest

import voice_emotion


@pytest.fixture(autouse=True)
def _reset_bundle(monkeypatch):
    voice_emotion._bundle = {"model": None, "error": None, "backend": None}
    monkeypatch.setattr(voice_emotion, "BACKEND", "wav2vec2")           # these tests exercise the older backend's plumbing
    yield
    voice_emotion._bundle = {"model": None, "error": None, "backend": None}


def test_default_backend_is_sensevoice():
    # Small ONNX model installed and verified by run.bat (no PyTorch); wav2vec2 / emotion2vec stay selectable by hand.
    assert voice_emotion.DEFAULT_BACKEND == "sensevoice"


def test_emotion_available_checks_the_right_dependencies_per_backend(monkeypatch):
    monkeypatch.setattr(voice_emotion, "_wav2vec2_deps_available", lambda: True)
    monkeypatch.setattr(voice_emotion, "_emotion2vec_deps_available", lambda: False)
    assert voice_emotion.emotion_available("wav2vec2") is True
    assert voice_emotion.emotion_available("emotion2vec") is False
    # and the configured default when no backend is named explicitly
    monkeypatch.setattr(voice_emotion, "BACKEND", "wav2vec2")
    assert voice_emotion.emotion_available() is True


def test_status_reports_backend_and_load_state_without_ever_including_audio_or_weights():
    s = voice_emotion.status()
    assert set(s.keys()) == {"backend", "loaded", "error"}
    assert s["loaded"] is False
    assert s["error"] is None
    assert s["backend"] == voice_emotion.BACKEND


def test_get_emotion_model_builds_wav2vec2_by_default(monkeypatch):
    monkeypatch.setattr(voice_emotion, "BACKEND", "wav2vec2")
    built = {"wav2vec2": 0, "emotion2vec": 0}
    monkeypatch.setattr(voice_emotion, "_build_emotion_model", lambda: built.__setitem__("wav2vec2", built["wav2vec2"] + 1) or {"stub": "wav2vec2"})
    monkeypatch.setattr(voice_emotion, "_build_emotion2vec_model", lambda: built.__setitem__("emotion2vec", built["emotion2vec"] + 1) or {"stub": "emotion2vec"})
    model = voice_emotion.get_emotion_model()
    assert model == {"stub": "wav2vec2"}
    assert built == {"wav2vec2": 1, "emotion2vec": 0}
    assert voice_emotion.status()["loaded"] is True
    assert voice_emotion.status()["backend"] == "wav2vec2"
    # loaded once, cached after that (second call must not rebuild)
    voice_emotion.get_emotion_model()
    assert built["wav2vec2"] == 1


def test_get_emotion_model_builds_emotion2vec_when_configured(monkeypatch):
    monkeypatch.setattr(voice_emotion, "BACKEND", "emotion2vec")
    monkeypatch.setattr(voice_emotion, "_build_emotion2vec_model", lambda: {"stub": "emotion2vec"})
    model = voice_emotion.get_emotion_model()
    assert model == {"stub": "emotion2vec"}
    assert voice_emotion.status()["backend"] == "emotion2vec"


def test_get_emotion_model_load_failure_is_recorded_and_reraised(monkeypatch):
    monkeypatch.setattr(voice_emotion, "BACKEND", "wav2vec2")
    def boom():
        raise RuntimeError("model download unreachable")
    monkeypatch.setattr(voice_emotion, "_build_emotion_model", boom)
    with pytest.raises(RuntimeError):
        voice_emotion.get_emotion_model()
    s = voice_emotion.status()
    assert s["loaded"] is False
    assert "unreachable" in s["error"]


def test_classify_audio_dispatches_to_the_loaded_backend(monkeypatch):
    import numpy as np
    monkeypatch.setattr(voice_emotion, "_load_speech", lambda path: (np.zeros(16000, dtype="float32"), 16000))
    monkeypatch.setattr(voice_emotion, "get_emotion_model", lambda: {"fake": True})
    voice_emotion._bundle["backend"] = "emotion2vec"
    calls = []
    monkeypatch.setattr(voice_emotion, "_classify_emotion2vec", lambda bundle, speech: calls.append("emotion2vec") or {"emotion": "calm", "confidence": 0.5, "scores": {}, "model": "x", "backend": "emotion2vec"})
    monkeypatch.setattr(voice_emotion, "_classify_wav2vec2", lambda bundle, speech: calls.append("wav2vec2") or {})
    result = voice_emotion.classify_audio("irrelevant-path")
    assert calls == ["emotion2vec"]
    assert result["backend"] == "emotion2vec"


def test_classify_audio_rejects_audio_shorter_than_the_minimum(monkeypatch):
    import numpy as np
    monkeypatch.setattr(voice_emotion, "_load_speech", lambda path: (np.zeros(10, dtype="float32"), 16000))
    with pytest.raises(ValueError, match="too short"):
        voice_emotion.classify_audio("irrelevant-path")


def test_result_shape_is_consistent_across_backends(monkeypatch):
    """Both backends must hand back the same keys, so app.py and the client don't need to special-case either one."""
    import numpy as np
    monkeypatch.setattr(voice_emotion, "_load_speech", lambda path: (np.zeros(16000, dtype="float32"), 16000))
    for backend, classify_fn, fake_result in [
        ("wav2vec2", "_classify_wav2vec2", {"emotion": "happy", "confidence": 0.9, "scores": {"happy": 0.9}, "model": "m1", "backend": "wav2vec2"}),
        ("emotion2vec", "_classify_emotion2vec", {"emotion": "calm", "confidence": 0.6, "scores": {"calm": 0.6}, "model": "m2", "backend": "emotion2vec"}),
    ]:
        voice_emotion._bundle = {"model": {"fake": True}, "error": None, "backend": backend}
        monkeypatch.setattr(voice_emotion, "get_emotion_model", lambda: {"fake": True})
        monkeypatch.setattr(voice_emotion, classify_fn, lambda bundle, speech, r=fake_result: r)
        result = voice_emotion.classify_audio("irrelevant-path")
        assert set(result.keys()) == {"emotion", "confidence", "scores", "model", "backend"}


# ---- the default backend, for real (skipped when the speech models are not installed) ----
def _have_models():
    import model_store
    return model_store.is_present("sensevoice")


@pytest.mark.skipif(not _have_models(), reason="SenseVoice model not installed")
def test_sensevoice_backend_reads_a_real_recording(monkeypatch):
    import os
    import model_store
    monkeypatch.setattr(voice_emotion, "BACKEND", "sensevoice")
    wav = os.path.join(model_store.path("sensevoice"), "test_wavs", "en.wav")
    r = voice_emotion.classify_audio(wav)
    assert r["backend"] == "sensevoice"
    assert r["emotion"] in {"happy", "sad", "angry", "neutral", "fearful", "disgust", "surprised", "unknown"}
    assert abs(sum(r["scores"].values()) - 1.0) < 0.05 and 0 <= r["confidence"] <= 1
