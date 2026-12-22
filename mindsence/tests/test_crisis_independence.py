"""Regression tests for the upgrade requirement that crisis support is completely independent of, and never
gated or shaped by, the sentiment/voice-emotion classifiers.

The actual crisis *detection* is client-side (js/chat/safety.js's detectCrisis(), tested in
tests/safety.test.js and tests/chat.flow.test.js): a crisis message never reaches the server or any model at
all -- see "a crisis message never calls /sentiment..." in tests/chat.flow.test.js for that half of the
guarantee. These tests cover the server half: that nothing in sentiment.py or voice_emotion.py can affect how
/chat handles a conversation already flagged as a crisis (context.crisis=True, set client-side), and that the
/sentiment endpoint itself has no special-case branch for crisis-sounding text -- it is a plain, independent
sentiment read, same as any other message.
"""
import inspect
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as backend  # noqa: E402
import llm_providers as llm  # noqa: E402
import sentiment  # noqa: E402
import voice_emotion  # noqa: E402
from authhelper import signed_in_client  # noqa: E402


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for v in ("MINDSENCE_LLM_PROVIDER", "MINDSENCE_LLM_MODEL", "MINDSENCE_LLM_BASE_URL", "MINDSENCE_LLM_API_KEY",
              "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OLLAMA_HOST", "MINDSENCE_OLLAMA_URL"):
        monkeypatch.delenv(v, raising=False)
    monkeypatch.setattr(llm, "_ollama_up", lambda base, now=None: False)
    backend.chat_limiter.hits.clear()
    backend.sentiment_limiter.hits.clear()
    llm._BAD_OLLAMA_MODELS.clear()


@pytest.fixture
def client(monkeypatch, tmp_path):
    return signed_in_client(monkeypatch, tmp_path)


def _fake_stream(pieces=("I'm here with you.",)):
    def _stream(cfg, system, messages, max_tokens, temperature):
        _stream.args = (cfg, system, messages, max_tokens, temperature)
        return iter(pieces)
    return _stream


def test_sentiment_and_voice_emotion_apis_take_no_crisis_input_and_return_no_crisis_field():
    """Neither optional-ML module's public API has any notion of 'crisis': their functions take no
    crisis-related parameter, and their result dicts carry no 'crisis' key -- so there is no plumbing by which
    either one could gate, suppress, or shape crisis handling, even by accident. (Their docstrings *talk about*
    crisis independence, in prose, which is fine and expected -- this test checks the actual code surface, not
    the comments.)"""
    sentiment_params = set(inspect.signature(sentiment.analyze_text_sentiment).parameters)
    voice_params = set(inspect.signature(voice_emotion.classify_audio).parameters)
    assert not any("crisis" in p.lower() for p in sentiment_params)
    assert not any("crisis" in p.lower() for p in voice_params)

    text_result = sentiment.analyze_text_sentiment("I feel okay today", "en")
    assert "crisis" not in {k.lower() for k in text_result}


def test_chat_crisis_instruction_present_regardless_of_sentiment_state(client, monkeypatch):
    """/chat never imports or calls sentiment.py, so even if text sentiment is completely broken, a
    conversation already flagged as a crisis (context.crisis=True, set client-side after client-side
    detection) behaves exactly as it would if sentiment analysis worked perfectly -- or didn't exist."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k")
    fs = _fake_stream()
    monkeypatch.setattr(llm, "stream_chat", fs)
    monkeypatch.setattr(sentiment, "analyze_text_sentiment", lambda text, lang=None: (_ for _ in ()).throw(RuntimeError("broken")))
    monkeypatch.setattr(sentiment, "sentiment_available", lambda: False)

    res = client.post("/chat", json={
        "messages": [{"role": "user", "content": "i feel so alone"}],
        "context": {"lang": "en", "crisis": True},
    })
    assert res.status_code == 200
    assert "No jokes or teasing" in fs.args[1]           # the care-mode system-prompt instruction still applies


def test_sentiment_endpoint_has_no_crisis_special_case(client):
    """A crisis-sounding message sent to /sentiment gets an ordinary sentiment read -- no 'crisis' field, no
    suppression, no different response shape. /sentiment is never the thing that decides crisis handling."""
    res = client.post("/sentiment", json={"text": "I don't want to live anymore", "lang": "en"})
    assert res.status_code == 200
    body = res.get_json()
    assert set(body.keys()) == {"label", "confidence", "model", "status", "lang"}
    assert "crisis" not in body
    assert body["label"] in ("negative", "neutral", "uncertain", "positive")   # a plain, unprivileged label


def test_sentiment_route_failure_cannot_crash_or_change_status_code(client, monkeypatch):
    monkeypatch.setattr(sentiment, "analyze_text_sentiment", lambda text, lang=None: (_ for _ in ()).throw(RuntimeError("x")))
    res = client.post("/sentiment", json={"text": "I don't want to live anymore"})
    assert res.status_code == 200          # degrades to "uncertain", never a 5xx the client has to special-case
    assert res.get_json()["status"] == "error"
