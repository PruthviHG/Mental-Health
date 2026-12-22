"""Fish Audio voice: the key stays on the server, languages route to it correctly, and any failure is reported
plainly (502) -- there is no other engine left to silently swap in."""
import io
import json
import os
import sys
import urllib.error

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as backend  # noqa: E402
import fish_voice  # noqa: E402
from test_backend import client  # noqa: E402,F401

KEY = "sk-fish-TEST-ONLY-0000"
MP3 = b"ID3" + b"x" * 400
PCM = b"\x00\x20" * 3000


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


@pytest.fixture
def fish(monkeypatch):
    """Fish Audio turned on, the network replaced by a recorder."""
    calls = []

    def fake_urlopen(req, timeout=0):
        calls.append({"url": req.full_url, "headers": {k.lower(): v for k, v in req.header_items()}, "body": json.loads(req.data)})
        return FakeResponse(PCM if calls[-1]["body"]["format"] == "pcm" else MP3)

    monkeypatch.setenv("FISH_API_KEY", KEY)
    for k in ("MINDSENCE_FISH_LANGS", "MINDSENCE_FISH_VOICE", "MINDSENCE_FISH_VOICE_EN", "MINDSENCE_FISH_VOICE_JA"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setattr(fish_voice.urllib.request, "urlopen", fake_urlopen)
    monkeypatch.setattr(fish_voice, "_pause_until", [0.0])
    backend.audio_cache.items.clear(); backend.audio_cache.size = 0
    return calls


def say(client, text, lang):
    return client.post("/tts", json={"text": text, "lang": lang})


def test_english_uses_fish_with_the_soft_voice_and_the_key_only_in_the_header(client, fish):
    r = say(client, "Hello, I am here with you.", "en")
    assert r.status_code == 200 and r.data == MP3 and r.mimetype == "audio/mpeg"
    c = fish[0]
    assert c["url"] == "https://api.fish.audio/v1/tts"
    assert c["headers"]["authorization"] == "Bearer " + KEY and c["headers"]["model"] == fish_voice.FISH_MODEL
    assert c["body"]["reference_id"] == fish_voice.VOICE_SARAH and c["body"]["format"] == "mp3"
    assert KEY not in json.dumps(c["body"])


def test_the_projects_chosen_voice_is_used_for_every_fish_language(client, fish):
    assert fish_voice.VOICE_DEFAULT == "32f5f7b797364dbd8ffcb0b048b584a7"
    say(client, "मैं यहीं हूँ।", "hi")
    say(client, "ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ.", "kn")
    assert [c["body"]["reference_id"] for c in fish] == [fish_voice.VOICE_DEFAULT] * 2


def test_three_languages_only_even_with_all_enabled(client, fish, monkeypatch):
    assert fish_voice.enabled_langs() == {"hi", "en", "kn"}
    monkeypatch.setenv("MINDSENCE_FISH_LANGS", "all")
    assert say(client, "Hallo", "de").status_code == 400 and not fish
    r = say(client, "ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ನಿಮ್ಮ ಜೊತೆ.", "kn")
    assert r.status_code == 200 and fish[-1]["body"]["reference_id"] == fish_voice.VOICE_DEFAULT


def test_no_key_means_no_voice_at_all(client, fish, monkeypatch):
    monkeypatch.delenv("FISH_API_KEY")
    r = say(client, "Hello there friend", "en")
    assert r.status_code == 502 and fish == []                     # no other engine left to try


def test_a_rejected_key_is_reported_and_pauses_fish(client, fish, monkeypatch):
    def deny(req, timeout=0):
        fish.append("fish-called")
        raise urllib.error.HTTPError(req.full_url, 402, "Payment Required", {}, None)
    monkeypatch.setattr(fish_voice.urllib.request, "urlopen", deny)
    r = say(client, "First sentence here", "en")
    assert r.status_code == 502                                    # no fallback left: a clear error, not silent audio
    say(client, "Second sentence here", "en")
    assert fish.count("fish-called") == len(fish_voice.FISH_MODELS)      # each model once; then paused: the second sentence did not retry
    assert not fish_voice.wanted("en")


def test_a_network_error_is_reported_and_never_leaks_the_key(client, fish, monkeypatch, caplog):
    def down(req, timeout=0):
        raise OSError("connection refused " + req.full_url)
    monkeypatch.setattr(fish_voice.urllib.request, "urlopen", down)
    with caplog.at_level("DEBUG"):
        r = say(client, "Are you there", "en")
    assert r.status_code == 502
    assert KEY not in r.get_data(as_text=True) and KEY not in caplog.text


def test_health_and_pages_never_show_the_key(client, fish):
    assert KEY not in client.get("/health").get_data(as_text=True)
    assert client.get("/health").get_json()["tts_engine"] == "fish-audio"
    for path in ("/", "/performance"):
        assert KEY not in client.get(path).get_data(as_text=True)


def test_repeated_text_is_served_from_cache(client, fish):
    say(client, "Same words twice", "en"); say(client, "Same words twice", "en")
    assert sum(1 for c in fish if isinstance(c, dict) and "url" in c) == 1          # second one came from the cache


def test_speed_follows_the_app_request_and_is_clamped(fish):
    fish_voice.synthesize("hello hello hello", "en", 12)
    assert fish[0]["body"]["prosody"]["speed"] == 1.16
    fish_voice.synthesize("hello hello hello", "en", 999)
    assert fish[1]["body"]["prosody"]["speed"] == 2.0


def test_mood_and_cues_reach_fish_as_its_own_tags(client, fish):
    r = client.post("/tts", json={"text": "I am here... haah... take your time.", "lang": "en", "emotion": "sad"})
    body = fish[0]["body"]
    assert body["text"].startswith("[soft tone][reassuring] ") and "[sighing]" in body["text"] and "haah" not in body["text"]
    assert body["prosody"]["speed"] < 1.0
    client.post("/tts", json={"text": "That is lovely, heh... really.", "lang": "en", "emotion": "happy"})
    assert fish[1]["body"]["text"].startswith("[happy] ") and "[chuckling]" in fish[1]["body"]["text"]


def test_a_refused_model_is_followed_by_the_other_one(fish, monkeypatch):
    seen = []
    def deny_first(req, timeout=0):
        seen.append({k.lower(): v for k, v in req.header_items()}["model"])
        if len(seen) == 1:
            raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {}, None)
        return FakeResponse(MP3)
    monkeypatch.setattr(fish_voice.urllib.request, "urlopen", deny_first)
    assert fish_voice.synthesize("hello hello hello", "en") == MP3 and len(set(seen)) == 2 and fish_voice.wanted("en")


def test_per_language_voice_override(fish, monkeypatch):
    monkeypatch.setenv("MINDSENCE_FISH_VOICE_EN", "abc123")
    assert fish_voice.voice_for("en-GB") == "abc123" and fish_voice.voice_for("ja") == fish_voice.VOICE_DEFAULT


def test_the_key_is_not_in_any_project_file():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    for dirpath, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in ("node_modules", ".git", "__pycache__", ".pytest_cache")]
        for f in files:
            if f.endswith((".py", ".js", ".html", ".md", ".css", ".example", ".json", ".bat")):
                assert "sk-fish-" not in open(os.path.join(dirpath, f), encoding="utf-8", errors="ignore").read().replace("sk-fish-TEST-ONLY", "") \
                    or f == "test_fish.py", f


def test_s3_pro_is_first_and_a_network_blip_does_not_mute_the_only_voice(monkeypatch):
    seen = []

    def boom(req, timeout):
        seen.append(req.get_header("Model"))
        raise OSError("network blip")

    monkeypatch.setenv("FISH_API_KEY", "not-a-real-key")
    monkeypatch.setattr(fish_voice.urllib.request, "urlopen", boom)
    monkeypatch.setattr(fish_voice, "_pause_until", [0.0])
    with pytest.raises(RuntimeError):
        fish_voice.synthesize("hello", "en")
    assert seen == ["s3-pro"]
    assert fish_voice.wanted("en")

def test_live_audio_streams_the_same_reference_before_end_of_clip(client, fish, monkeypatch):
    blocks = []
    def stream(text, lang, rate, emotion):
        assert (lang, rate, emotion) == ("kn", -9, "sad")
        blocks.append("open")
        try:
            yield b"A" * 4096
            blocks.append("second")
            yield b"B" * 1024
        finally:
            blocks.append("closed")
    monkeypatch.setattr(fish_voice, "stream_pcm", stream)
    r = client.post("/tts", json={"text": "ನಮಸ್ಕಾರ", "lang": "kn", "live": True, "rate": -9, "emotion": "sad"}, buffered=False)
    assert r.status_code == 200 and r.headers["X-PCM-Rate"] == "24000"
    assert next(iter(r.response)) == b"A" * 4096 and blocks == ["open"]
    r.close()
    assert blocks == ["open", "closed"]


def test_pcm_request_uses_chosen_fish_voice_in_all_three_languages(client, fish):
    for lang in ("en", "hi", "kn"):
        r = client.post("/tts", json={"text": "test voice", "lang": lang, "live": True})
        assert r.status_code == 200 and r.mimetype == "audio/pcm"
        assert r.data == PCM
        assert fish[-1]["body"]["format"] == "pcm"
        assert fish[-1]["body"]["reference_id"] == "32f5f7b797364dbd8ffcb0b048b584a7"
