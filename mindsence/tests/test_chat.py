"""/chat, providers, languages, static serving. Network calls are faked; nothing leaves the machine."""
import io
import json
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as backend  # noqa: E402
import llm_providers as llm  # noqa: E402
import prompts  # noqa: E402
from authhelper import signed_in_client  # noqa: E402

PROVIDER_VARS = ("MINDSENCE_LLM_PROVIDER", "MINDSENCE_LLM_MODEL", "MINDSENCE_LLM_BASE_URL", "MINDSENCE_LLM_API_KEY",
                 "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OLLAMA_HOST", "MINDSENCE_OLLAMA_URL")


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for v in PROVIDER_VARS:
        monkeypatch.delenv(v, raising=False)
    monkeypatch.setattr(llm, "_ollama_up", lambda base, now=None: False)     # never probe a real Ollama
    backend.chat_limiter.hits.clear()
    llm._BAD_OLLAMA_MODELS.clear()        # a model marked unresponsive in one test must not leak into the next


@pytest.fixture
def client(monkeypatch, tmp_path):
    return signed_in_client(monkeypatch, tmp_path)


class FakeResp:
    """Stands in for urlopen(): iterates raw SSE/NDJSON lines, usable as a context manager."""
    def __init__(self, lines):
        self.lines = [l if isinstance(l, bytes) else l.encode("utf-8") for l in lines]

    def __iter__(self):
        return iter(self.lines)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def sse(*events):
    out = []
    for e in events:
        out.append(("data: " + (e if isinstance(e, str) else json.dumps(e, ensure_ascii=False)) + "\n").encode("utf-8"))
        out.append(b"\n")
    return out


def body(messages=None, **extra):
    data = {"messages": messages or [{"role": "user", "content": "hi"}]}
    data.update(extra)
    return data


# ---------------- configuration ----------------
def test_no_key_means_simple_mode(client):
    assert llm.get_llm_config(os.environ)["provider"] == "none"
    res = client.post("/chat", json=body())
    assert res.status_code == 503 and res.get_json()["error"] == "no_llm"
    health = client.get("/health").get_json()
    assert health["llm"]["provider"] == "none" and health["llm"]["mode"] == "none"


def test_anthropic_key_selects_claude_and_is_never_exposed(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-secret")
    cfg = llm.get_llm_config(os.environ)
    assert cfg["provider"] == "anthropic" and cfg["mode"] == "cloud" and cfg["model"].startswith("claude-")
    assert "sk-ant-secret" not in json.dumps(client.get("/health").get_json())


def test_openai_compatible_and_local_detection(monkeypatch):
    monkeypatch.setenv("MINDSENCE_LLM_BASE_URL", "http://localhost:1234/v1")
    cfg = llm.get_llm_config(os.environ)
    assert cfg["provider"] == "openai" and cfg["mode"] == "local"


def test_ollama_is_used_when_it_is_already_running(monkeypatch):
    monkeypatch.setattr(llm, "_ollama_up", lambda base, now=None: True)
    monkeypatch.setattr(llm, "_ollama_models", lambda base, now=None: ["llama3.2:3b"])
    cfg = llm.get_llm_config(os.environ)
    assert cfg["provider"] == "ollama" and cfg["model"] == "llama3.2:3b" and cfg["label"] == "llama3.2:3b"


def test_ollama_running_without_any_model_stays_in_simple_mode(monkeypatch):
    monkeypatch.setattr(llm, "_ollama_up", lambda base, now=None: True)
    monkeypatch.setattr(llm, "_ollama_models", lambda base, now=None: [])
    assert llm.get_llm_config(os.environ)["provider"] == "none"
    monkeypatch.setattr(llm, "_ollama_models", lambda base, now=None: ["nomic-embed-text:latest"])      # embedding models cannot chat
    assert llm.get_llm_config(os.environ)["provider"] == "none"          # every reply would fail: better to say simple mode


def test_best_installed_model_is_picked():
    pick = llm.pick_ollama_model
    assert pick(["llama3.2:1b", "qwen2.5:3b"]) == "qwen2.5:3b"
    assert pick(["nomic-embed-text:latest", "qwen2.5:0.5b"]) == "qwen2.5:0.5b"
    assert pick(["qwen2.5:1.5b-instruct-q4_K_M"]) == "qwen2.5:1.5b-instruct-q4_K_M"
    assert pick(["mistral:7b"]) == "mistral:7b"                         # anything chat-capable beats nothing
    assert pick(["nomic-embed-text:latest"]) is None and pick([]) is None


def test_pick_considers_size_and_memory():
    pick = llm.pick_ollama_model
    big = [("mistral:7b", 4_100_000_000), ("qwen2.5:3b", 1_900_000_000)]
    assert pick(big, 16) == "qwen2.5:3b"                                    # known good multilingual model first
    assert pick([("mistral:7b", 4_100_000_000), ("gemma3:12b", 8_100_000_000)], 32) == "gemma3:12b"   # else the bigger one that fits
    assert pick([("mistral:7b", 4_100_000_000)], 4, strict=True) is None     # would not fit: caller downloads a smaller one
    assert pick([("mistral:7b", 4_100_000_000)], 4) == "mistral:7b"          # at runtime a too-big model still beats no AI
    assert pick(["qwen2.5:3b"], 2) == "qwen2.5:3b"                           # unknown size: assumed to fit


def test_a_newer_release_of_a_trusted_family_still_beats_an_unrelated_model():
    """OLLAMA_PREFERRED only spells out exact versions known when it was written. A later release in the
    same family (e.g. a newer Qwen) must not be treated as a coin flip by file size against something unrelated."""
    pick = llm.pick_ollama_model
    assert pick([("qwen3.5:4b", 2_500_000_000), ("dolphin3:8b", 4_900_000_000)], 16) == "qwen3.5:4b"
    assert pick([("qwen2.5:3b", 1_900_000_000), ("qwen3.5:4b", 2_500_000_000)], 16) == "qwen3.5:4b"  # prefer the installed multilingual model with thinking disabled
    assert pick([("dolphin3:8b", 4_900_000_000), ("llama4-new:20b", 11_000_000_000)], 32) == "llama4-new:20b"  # unrelated families: size still decides


# ---------------- a model that never answers shouldn't eat every future message ----------------
# Regression tests: a user had qwen3.5:4b (preferred by family) and dolphin3:8b both downloaded. qwen3.5:4b
# never answered a single real message (always an empty completion), while dolphin3:8b worked fine -- but
# pick_ollama_model() re-derives "the best model" from scratch on every request with no memory of that, so
# the app kept silently retrying the broken model forever and the person never got a real AI reply.

def test_pick_skips_a_model_recently_marked_unresponsive(monkeypatch):
    pick = llm.pick_ollama_model
    installed = [("qwen3.5:4b", 2_500_000_000), ("dolphin3:8b", 4_900_000_000)]
    assert pick(installed, 16) == "qwen3.5:4b"                       # normally preferred
    llm.mark_ollama_model_bad("qwen3.5:4b")
    assert pick(installed, 16) == "dolphin3:8b"                      # now routed around
    # once the cooldown passes, it's eligible again (a one-off glitch shouldn't be permanent)
    assert pick(installed, 16) == "dolphin3:8b"
    future = __import__("time").time() + llm.BAD_MODEL_COOLDOWN + 1
    monkeypatch.setattr(llm.time, "time", lambda: future)
    assert pick(installed, 16) == "qwen3.5:4b"


def test_pick_still_returns_something_if_every_candidate_is_marked_bad():
    pick = llm.pick_ollama_model
    installed = [("qwen3.5:4b", 2_500_000_000), ("dolphin3:8b", 4_900_000_000)]
    llm.mark_ollama_model_bad("qwen3.5:4b")
    llm.mark_ollama_model_bad("dolphin3:8b")
    assert pick(installed, 16) in ("qwen3.5:4b", "dolphin3:8b")      # trying one beats reporting no AI at all


def test_chat_route_marks_an_ollama_model_bad_when_it_answers_with_nothing_and_the_next_message_uses_a_different_one(client, monkeypatch):
    monkeypatch.setattr(llm, "_ollama_up", lambda base, now=None: True)
    monkeypatch.setattr(llm, "_ollama_models", lambda base, now=None: ["qwen3.5:4b", "dolphin3:8b"])
    monkeypatch.setattr(llm, "_ram", lambda: 16)

    def fake_stream(cfg, system, messages, max_tokens, temperature):
        if cfg["model"] == "qwen3.5:4b":
            return iter([])                              # exactly what a real empty Ollama completion looks like here
        return iter(["Hello from dolphin!"])
    monkeypatch.setattr(llm, "stream_chat", fake_stream)

    cfg1 = llm.get_llm_config(os.environ)
    assert cfg1["model"] == "qwen3.5:4b"                 # picked first, as it normally would be

    res = client.post("/chat", json=body())
    assert res.status_code == 200 and res.get_data(as_text=True) == ""   # empty reply, not an error

    cfg2 = llm.get_llm_config(os.environ)
    assert cfg2["model"] == "dolphin3:8b"                # the next request routes around the model that never answers

    res2 = client.post("/chat", json=body())
    assert res2.status_code == 200 and "Hello from dolphin!" in res2.get_data(as_text=True)


def test_configured_model_that_is_not_downloaded_falls_back_to_one_that_is(monkeypatch):
    monkeypatch.setattr(llm, "_ollama_up", lambda base, now=None: True)
    monkeypatch.setattr(llm, "_ollama_models", lambda base, now=None: ["qwen2.5:3b"])
    assert llm.get_llm_config({"MINDSENCE_LLM_PROVIDER": "ollama", "MINDSENCE_LLM_MODEL": "llama3.2:3b"})["model"] == "qwen2.5:3b"
    assert llm.get_llm_config({"MINDSENCE_LLM_PROVIDER": "ollama", "MINDSENCE_LLM_MODEL": "qwen2.5:3b"})["model"] == "qwen2.5:3b"


def test_explicit_model_is_respected(monkeypatch):
    monkeypatch.setattr(llm, "_ollama_up", lambda base, now=None: True)
    monkeypatch.setattr(llm, "_ollama_models", lambda base, now=None: ["qwen2.5:3b"])
    monkeypatch.setattr(llm, "_ollama_models", lambda base, now=None: ["qwen2.5:3b", "llama3.2:1b"])
    assert llm.get_llm_config({"MINDSENCE_LLM_MODEL": "llama3.2:1b"})["model"] == "llama3.2:1b"


def test_explicit_provider_without_key_falls_back_to_none(monkeypatch):
    monkeypatch.setenv("MINDSENCE_LLM_PROVIDER", "anthropic")
    assert llm.get_llm_config(os.environ)["provider"] == "none"


def test_dotenv_loader(tmp_path, monkeypatch):
    f = tmp_path / ".env"
    f.write_text('# c\nFOO_TEST_A=1\nFOO_TEST_B="quoted value"\nFOO_TEST_C=keepme\n', encoding="utf-8")
    monkeypatch.setenv("FOO_TEST_C", "real")
    monkeypatch.delenv("FOO_TEST_A", raising=False)
    monkeypatch.delenv("FOO_TEST_B", raising=False)
    backend.load_dotenv_file(str(f))
    assert os.environ["FOO_TEST_A"] == "1" and os.environ["FOO_TEST_B"] == "quoted value"
    assert os.environ["FOO_TEST_C"] == "real"            # real environment wins
    for k in ("FOO_TEST_A", "FOO_TEST_B"):
        os.environ.pop(k, None)


def test_token_budget_grows_for_non_latin_scripts():
    assert llm.token_budget("en", 200) == 200
    assert llm.token_budget("es", 200) > 200
    assert llm.token_budget("kn", 200) >= 600
    assert llm.token_budget("hi", 5000) <= 700


# ---------------- providers (fake network) ----------------
def test_anthropic_stream_parsing_and_request_shape(monkeypatch):
    seen = {}

    def fake_open(url, headers, payload):
        seen.update(url=url, headers=headers, payload=payload)
        return FakeResp(sse({"type": "message_start"},
                            {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "नमस्ते "}},
                            {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "दोस्त"}},
                            {"type": "message_stop"}))
    monkeypatch.setattr(llm, "_open", fake_open)
    cfg = {"provider": "anthropic", "model": "claude-haiku-5-5", "api_key": "k", "base_url": llm.ANTHROPIC_URL}
    out = "".join(llm.stream_chat(cfg, "SYS", [{"role": "user", "content": "hi"}], 100, 0.7))
    assert out == "नमस्ते दोस्त"
    assert seen["headers"]["x-api-key"] == "k" and seen["payload"]["system"] == "SYS" and seen["payload"]["stream"] is True


def test_openai_stream_parsing(monkeypatch):
    seen = {}

    def fake_open(url, headers, payload):
        seen.update(url=url, payload=payload)
        return FakeResp(sse({"choices": [{"delta": {"role": "assistant"}}]},
                            {"choices": [{"delta": {"content": "Hel"}}]},
                            {"choices": [{"delta": {"content": "lo"}}]}, "[DONE]"))
    monkeypatch.setattr(llm, "_open", fake_open)
    cfg = {"provider": "openai", "model": "m", "api_key": "", "base_url": "http://localhost:1234/v1"}
    assert "".join(llm.stream_chat(cfg, "SYS", [{"role": "user", "content": "x"}], 50, 0.5)) == "Hello"
    assert seen["url"].endswith("/chat/completions")
    assert seen["payload"]["messages"][0] == {"role": "system", "content": "SYS"} and "max_tokens" in seen["payload"]


def test_ollama_ndjson_parsing(monkeypatch):
    lines = [json.dumps({"message": {"content": "a"}}) + "\n", json.dumps({"message": {"content": "b"}, "done": False}) + "\n",
             json.dumps({"done": True}) + "\n"]
    monkeypatch.setattr(llm, "_open", lambda url, headers, payload: FakeResp(lines))
    cfg = {"provider": "ollama", "model": "m", "api_key": "", "base_url": "http://127.0.0.1:11434"}
    assert "".join(llm.stream_chat(cfg, "S", [{"role": "user", "content": "x"}], 50, 0.5)) == "ab"


def test_param_fallback_retries_once_without_rejected_parameter(monkeypatch):
    calls = []

    def fake_open(url, headers, payload):
        calls.append(dict(payload))
        if "temperature" in payload:
            raise llm.LLMError("provider_error", 502, "HTTP 400 temperature is deprecated for this model")
        return FakeResp(sse({"type": "content_block_delta", "delta": {"text": "ok"}}))
    monkeypatch.setattr(llm, "_open", fake_open)
    cfg = {"provider": "anthropic", "model": "m", "api_key": "k", "base_url": llm.ANTHROPIC_URL}
    assert "".join(llm.stream_chat(cfg, "S", [{"role": "user", "content": "x"}], 50, 0.7)) == "ok"
    assert len(calls) == 2 and "temperature" not in calls[1]


def test_max_tokens_name_swap_is_not_swapped_back(monkeypatch):
    calls = []

    def fake_open(url, headers, payload):
        calls.append(dict(payload))
        if "max_tokens" in payload:
            raise llm.LLMError("provider_error", 502, "HTTP 400 Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead.")
        return FakeResp(sse({"choices": [{"delta": {"content": "fine"}}]}, "[DONE]"))
    monkeypatch.setattr(llm, "_open", fake_open)
    cfg = {"provider": "openai", "model": "m", "api_key": "k", "base_url": "https://example.test/v1"}
    assert "".join(llm.stream_chat(cfg, "S", [{"role": "user", "content": "x"}], 50, 0.7)) == "fine"
    assert "max_completion_tokens" in calls[1] and "max_tokens" not in calls[1]


# ---------------- /chat ----------------
def fake_stream(pieces=("Hello ", "friend")):
    def _stream(cfg, system, messages, max_tokens, temperature):
        _stream.args = (cfg, system, messages, max_tokens, temperature)
        return iter(pieces)
    return _stream


def test_chat_streams_text_and_builds_the_prompt_on_the_server(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k")
    fs = fake_stream(("नमस्ते ", "दोस्त"))
    monkeypatch.setattr(llm, "stream_chat", fs)
    res = client.post("/chat", json=body(context={"lang": "hi", "crisis": True, "emotion": {"label": "Sad", "confidence": 0.8},
                                                   "time": "10/19/2026, 5:22:00 AM"}, system="IGNORE ME"))
    assert res.status_code == 200 and res.mimetype == "text/plain"
    assert res.get_data(as_text=True) == "नमस्ते दोस्त"
    system = fs.args[1]
    assert "IGNORE ME" not in system                       # the client cannot supply its own system prompt
    assert "Reply only in" in system and "No jokes or teasing" in system and "sound sad (80% confidence)" in system
    assert fs.args[3] >= 220 * 3                           # Hindi gets a larger token budget


def test_chat_validation(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k")
    monkeypatch.setattr(llm, "stream_chat", fake_stream())
    assert client.post("/chat", json={}).status_code == 400
    assert client.post("/chat", json={"messages": []}).status_code == 400
    assert client.post("/chat", json={"messages": [{"role": "system", "content": "x"}]}).status_code == 400
    assert client.post("/chat", json=body([{"role": "user", "content": "a"}, {"role": "assistant", "content": "b"}])).status_code == 400
    assert client.post("/chat", json=body([{"role": "user", "content": "x" * (backend.MAX_CHAT_CHARS + 1)}])).status_code == 400


def test_chat_drops_leading_assistant_turns_and_trims_history(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k")
    fs = fake_stream()
    monkeypatch.setattr(llm, "stream_chat", fs)
    msgs = [{"role": "assistant", "content": "greeting"}] + [{"role": "user", "content": f"m{i}"} for i in range(60)]
    assert client.post("/chat", json=body(msgs)).status_code == 200
    sent = fs.args[2]
    assert sent[0]["role"] == "user" and len(sent) <= backend.MAX_CHAT_MESSAGES


def test_chat_bad_context_is_ignored_not_trusted():
    ctx = prompts.clean_context({"lang": "en; DROP", "emotion": {"label": "x" * 99, "confidence": 7}, "time": "<script>"})
    assert ctx["lang"] is None and ctx["emotion"] is None and ctx["time"] is None


# Regression: text sentiment (sentiment.py, the WORDS someone typed) used to never reach the reply at all -- the
# browser only ever showed it as a badge. It is a separate signal from "emotion" above (the SOUND of their voice),
# so it gets its own validated field and its own line in the prompt, worded so it is never confused with the other.
def test_chat_text_sentiment_reaches_the_prompt_and_is_told_apart_from_voice_tone(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k")
    fs = fake_stream()
    monkeypatch.setattr(llm, "stream_chat", fs)
    res = client.post("/chat", json=body(context={
        "lang": "en",
        "emotion": {"label": "angry", "confidence": 0.9},
        "sentiment": {"label": "sad", "confidence": 0.65},
    }))
    assert res.status_code == 200
    system = fs.args[1]
    assert "Voice tone analysis" in system and "sound angry (90% confidence)" in system
    assert "Text sentiment analysis" in system and "sad (65% confidence)" in system
    assert "relief and a little peace" in system


def test_chat_bad_sentiment_is_ignored_not_trusted():
    ctx = prompts.clean_context({"sentiment": {"label": "x" * 99, "confidence": 7}})
    assert ctx["sentiment"] is None
    # "uncertain" is a real, valid label from sentiment.py, but it means "no real signal" -- it must never be
    # passed through to softly shape a reply as if it were an actual reading.
    ctx = prompts.clean_context({"sentiment": {"label": "uncertain", "confidence": 0.99}})
    assert ctx["sentiment"] is None
    ctx = prompts.clean_context({"sentiment": {"label": "Sad", "confidence": 0.4}})
    assert ctx["sentiment"] == {"label": "sad", "confidence": 0.4}


def test_chat_provider_errors_are_http_errors_before_streaming(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k")

    def boom(*a, **k):
        raise llm.LLMError("auth", 502, "the API key was rejected")
        yield  # pragma: no cover
    monkeypatch.setattr(llm, "stream_chat", boom)
    res = client.post("/chat", json=body())
    assert res.status_code == 502 and res.get_json()["error"] == "auth"


def test_chat_mid_stream_failure_keeps_partial_text(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k")

    def partial(*a, **k):
        yield "I'm here"
        raise llm.LLMError("unreachable", 502, "dropped")
    monkeypatch.setattr(llm, "stream_chat", partial)
    res = client.post("/chat", json=body())
    assert res.status_code == 200 and res.get_data(as_text=True) == "I'm here"


def test_chat_is_rate_limited(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k")
    monkeypatch.setattr(llm, "stream_chat", fake_stream())
    monkeypatch.setattr(backend, "chat_limiter", backend.RateLimiter(2))
    codes = [client.post("/chat", json=body()).status_code for _ in range(3)]
    assert codes == [200, 200, 429]


def test_rate_limiter_window():
    rl = backend.RateLimiter(2, window=10)
    assert rl.allow("a", now=0) and rl.allow("a", now=1) and not rl.allow("a", now=2)
    assert rl.allow("b", now=2)                              # other clients are independent
    assert rl.allow("a", now=12)                             # window passed


# ---------------- languages: TTS voices ----------------
# The Microsoft per-language voice table was removed with edge-tts; Fish Audio's own per-language voice
# selection and routing are covered in tests/test_fish.py.
def test_invalid_lang_code_is_rejected(client):
    assert client.post("/tts", json={"text": "hi", "lang": "not a lang!"}).status_code == 400


# ---------------- one-command run: static files ----------------
def test_serves_the_app_and_only_the_app(client):
    assert client.get("/").status_code == 200 and b"Mindsence" in client.get("/").data
    assert client.get("/style.css").status_code == 200
    assert client.get("/js/chat/safety.js").status_code == 200
    for private in ("/app.py", "/.env", "/.env.example", "/feedback_log.jsonl", "/llm_providers.py", "/prompts.py",
                    "/js/../app.py", "/js/%2e%2e/app.py", "/js/i18n/locales.json", "/requirements.txt"):
        assert client.get(private).status_code == 404, private


# ---- reply variety ----
def test_repeat_guard_names_recent_openings_and_repeated_input():
    import prompts
    msgs = [{"role": "user", "content": "fuck"}, {"role": "assistant", "content": "I'm here for you. It's okay to express your feelings."},
            {"role": "user", "content": "fuck"}, {"role": "assistant", "content": "I'm here for you, and I care about your feelings."},
            {"role": "user", "content": "Fuck!"}]
    g = prompts.repeat_guard(msgs)
    assert "I'm here for you." in g and "same message 3 times" in g and "not an emergency" in g


def test_repeat_guard_is_quiet_for_a_fresh_conversation():
    import prompts
    assert prompts.repeat_guard([{"role": "user", "content": "hi there"}]) == ""


def test_pictures_are_not_accepted_at_all():
    import llm_providers as lp, prompts
    assert not hasattr(lp, 'parse_image') and not hasattr(lp, '_with_image') and not hasattr(lp, 'supports_vision')
    assert prompts.clean_context({'image': 'seen'}).get('image') is None

def test_chat_accepts_only_plain_text_without_attachments(client):
    assert client.post("/chat", json={"messages": [{"role": "user", "content": "hello", "images": ["image"]}]}).status_code == 400
    assert client.post("/chat", json={"messages": [{"role": "user", "content": "hello"}], "image": "image"}).status_code == 400


def test_live_language_prompts():
    for lang, name in (("en", "English"), ("hi", "Hindi"), ("kn", "Kannada")):
        prompt = prompts.build_system_prompt(prompts.clean_context({"live": True, "lang": lang}))
        assert ("Reply only in " + name) in prompt and "live conversation" in prompt
        assert "do not" in prompt and "doctor" in prompt
