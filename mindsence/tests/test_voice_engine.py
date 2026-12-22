

def test_acknowledgments_are_told_apart_from_real_interruptions():
    import voice_engine as ve
    for nod in ["Mm-hmm.", "Yeah.", "yeah, right", "I see.", "Got it", "okay okay", "嗯嗯", "そうですね", "हाँ", "Sí.", "Oui, d'accord", "hmm"]:
        assert ve.is_backchannel(nod), nod
    for real in ["Yeah, but wait", "no", "stop", "Wait, what?", "Really?", "Actually I disagree", "", "that is not true at all because I was there"]:
        assert not ve.is_backchannel(real), real


def test_only_filler_means_thinking():
    import voice_engine as ve
    assert ve.is_filler_only("Hmm...") and ve.is_filler_only("um, uh") and ve.is_filler_only("嗯")
    assert not ve.is_filler_only("yeah") and not ve.is_filler_only("hmm I think so") and not ve.is_filler_only("")

def test_hindi_kannada_nods_and_unfinished_thoughts():
    import voice_engine as ve
    for word in ("ಹೌದು", "ಸರಿ", "ಹೂಂ", "हाँ।", "अच्छा", "ठीक है"):
        assert ve.is_backchannel(word), word
    for words in ("ಹೌದು ಆದರೆ ನಿಲ್ಲಿ", "हाँ लेकिन रुकिए", "नहीं", "ಬೇಡ"):
        assert not ve.is_backchannel(words)
    for words in ("मुझे लगता है कि", "मैं वहाँ गया लेकिन।", "ನಾನು ಬಂದೆ ಆದರೆ", "ನನಗೆ ಅನಿಸಿದ್ದು ಅಂದರೆ"):
        assert ve.wait_after_silence(words)[0] >= 1400, words


def test_microphone_listens_only_in_the_picked_language():
    from voice_engine import VoiceEngine
    from types import SimpleNamespace
    engine = VoiceEngine.__new__(VoiceEngine)
    engine.indic_langs = {"hi", "kn"}
    engine.detector = SimpleNamespace(identify=lambda audio: "hi", scores=lambda audio: {"hi": 1.0})
    for picked in ("en", "hi", "kn"):
        for preview in (False, True):
            assert engine.spoken_language(None, picked, preview=preview) == picked


def test_local_language_detection_on_three_recordings():
    import numpy as np
    import soundfile as sf
    import model_store
    import pytest
    from pathlib import Path
    from spoken_language import SpokenLanguage
    if not model_store.is_present("spoken-lid"):
        pytest.skip("Local language detector missing")
    detector = SpokenLanguage()
    for language, expected in [("English", "en"), ("Hindi", "hi"), ("Kannada", "kn")]:
        audio, rate = sf.read(Path(model_store.ROOT) / "voice_samples" / (language + ".wav"))
        wav = np.interp(np.arange(0, len(audio), rate / 16000), np.arange(len(audio)), audio).astype(np.float32)
        assert detector.identify(wav) == expected
        assert detector.identify(wav * 0.04) == expected
        assert detector.identify(np.pad(wav, (3300, 4000))) == expected
