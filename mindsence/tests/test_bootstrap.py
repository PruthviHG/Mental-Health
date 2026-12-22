"""Setup/readiness logic. The pure choices are tested directly. The readiness checks run for real (speech models, voice
engine, sentiment) against a tiny stand-in language-model server, because a real model cannot be downloaded in CI."""
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tools"))
import hardware  # noqa: E402
import llm_providers  # noqa: E402
import model_store  # noqa: E402
import bootstrap  # noqa: E402


def test_pick_by_speed_takes_the_first_fast_enough_else_the_fastest():
    assert bootstrap.pick_by_speed([("big", 3.0), ("mid", 7.5), ("small", 30.0)]) == "mid"
    assert bootstrap.pick_by_speed([("big", 1.0), ("mid", 2.5), ("small", 4.0)]) == "small"
    assert bootstrap.pick_by_speed([]) is None


def test_previous_choice_is_tried_first_without_duplicates():
    assert bootstrap.llm_try_order(["a", "b", "c"], "b") == ["b", "a", "c"]
    assert bootstrap.llm_try_order(["a", "b"], None) == ["a", "b"]


@pytest.mark.parametrize("hw,first", [
    ({"gpu": {"name": "x", "vram_gb": 24}, "ram_gb": 32, "cores": 16}, "qwen2.5:3b"),     # never a huge download, even with a big GPU
    ({"gpu": {"name": "x", "vram_gb": 8}, "ram_gb": 16, "cores": 8}, "qwen2.5:3b"),
    ({"gpu": None, "ram_gb": 64, "cores": 16}, "qwen2.5:3b"),
    ({"gpu": None, "ram_gb": 16, "cores": 8}, "qwen2.5:3b"),
    ({"gpu": None, "ram_gb": 4, "cores": 2}, "qwen2.5:1.5b"),
    ({"gpu": None, "ram_gb": 2, "cores": 2}, "qwen2.5:0.5b"),
])
def test_ladder_matches_hardware(hw, first):
    lad = [m for m, _ in hardware.llm_ladder(hw)]
    assert lad[0] == first and lad == sorted(set(lad), key=lad.index)


def test_nothing_in_any_ladder_is_over_two_gigabytes():
    for _, tag, size in hardware.LLM_GPU_TIERS + hardware.LLM_CPU_TIERS:
        gb = float(size.split()[0]) * (1 if size.endswith("GB") else 0.001)
        assert gb <= hardware.MAX_DOWNLOAD_GB, (tag, size)


def test_installed_models_are_used_first_whatever_their_size():
    GB = 2 ** 30
    have = [("llama3.2:3b", 2 * GB), ("qwen2.5:14b", 9 * GB), ("nomic-embed-text:latest", GB // 4)]
    order = bootstrap.installed_order(have, 32)                   # 32 GB: the 9 GB model fits
    assert "nomic-embed-text:latest" not in order and set(order) == {"llama3.2:3b", "qwen2.5:14b"}
    assert bootstrap.installed_order(have, 32, previous="qwen2.5:14b")[0] == "qwen2.5:14b"
    assert bootstrap.installed_order([], 8) == []


def test_an_oversized_installed_model_is_still_seen_on_a_small_ram_machine():
    # Regression: a model already on the machine proved it runs there. The old code filtered this check by a
    # "fits in 60% of RAM" guess, so on a small-RAM machine a big-but-already-working model was invisible to
    # it and bootstrap.py/setup_ai.py would go ahead and download a second, smaller model anyway, even though
    # one already worked. The size guess is right for picking what to RUN per request (llm_providers.py's own
    # runtime selection), wrong for "is anything already here at all".
    GB = 2 ** 30
    have = [("qwen2.5:14b", 9 * GB)]                              # 9 GB model, 8 GB RAM: fails the old 60% heuristic
    assert bootstrap.installed_order(have, 8) == ["qwen2.5:14b"]  # must still be offered, not silently skipped
    # The RAM-fit guess still matters for the "is it safe to download nothing and pick one at random" case:
    assert llm_providers.pick_ollama_model(have, 8, strict=True) is None             # (default require_fit=True)
    assert llm_providers.pick_ollama_model(have, 8, strict=True, require_fit=False) == "qwen2.5:14b"


def test_whisper_size_follows_machine():
    assert hardware.asr_ladder({"ram_gb": 32, "cores": 16})[0] == "whisper-small"
    assert hardware.asr_ladder({"ram_gb": 8, "cores": 4})[0] == "whisper-base"
    assert hardware.asr_ladder({"ram_gb": 4, "cores": 2})[0] == "whisper-tiny"


class _Stub(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        text = json.dumps(body["messages"]).lower()
        if "emotional tone" in text:                     # the sentiment question: answer by its content
            last = body["messages"][-1]["content"].lower()
            reply = "negative" if ("उदास" in last or "ದುಃಖ" in last or "terrible" in last or "mal" in last) else "positive"
        else:
            reply = "Hello, I am here."
        chunk = json.dumps({"choices": [{"delta": {"content": reply}}]})
        data = f"data: {chunk}\n\ndata: [DONE]\n\n".encode()
        self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.send_header("Content-Length", str(len(data))); self.end_headers()
        self.wfile.write(data)


@pytest.fixture
def stub_llm(monkeypatch):
    srv = HTTPServer(("127.0.0.1", 0), _Stub)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    monkeypatch.setenv("MINDSENCE_LLM_BASE_URL", f"http://127.0.0.1:{srv.server_port}/v1")
    monkeypatch.setenv("MINDSENCE_LLM_PROVIDER", "openai")
    monkeypatch.setenv("MINDSENCE_LLM_MODEL", "stub")
    yield
    srv.shutdown()


have_models = all(model_store.is_present(k) for k in ("silero-vad", "sensevoice"))
have_real_fish_key = bool(os.environ.get("MINDSENCE_REAL_FISH_API_KEY"))


@pytest.mark.skipif(not (have_models and have_real_fish_key),
                     reason="speech models not downloaded here, or no MINDSENCE_REAL_FISH_API_KEY for a real Fish Audio call")
def test_readiness_runs_real_inference_and_fails_closed(stub_llm, monkeypatch):
    monkeypatch.setenv("FISH_API_KEY", os.environ["MINDSENCE_REAL_FISH_API_KEY"])
    import app
    res = app.run_readiness_checks()
    for k in ("tts", "voice", "turns", "sentiment", "llm"):
        assert res[k]["ok"], (k, res[k])
    assert res["voice"]["emotion"]
    assert app.readiness_ok(res)
    # a failing language model must make the whole thing "not ready" -- nothing is silently turned off
    monkeypatch.setenv("MINDSENCE_LLM_BASE_URL", "http://127.0.0.1:9/v1")
    res = app.run_readiness_checks()
    assert not res["llm"]["ok"] and not app.readiness_ok(res)


def test_no_model_means_not_ready(monkeypatch):
    for k in ("MINDSENCE_LLM_BASE_URL", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "MINDSENCE_LLM_API_KEY"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("MINDSENCE_LLM_PROVIDER", "none")
    import app
    assert not app.readiness_ok({"tts": {"ok": True}, "voice": {"ok": True}, "turns": {"ok": True}, "sentiment": {"ok": True}, "llm": {"ok": False}})


def test_a_slow_installed_model_is_kept_and_nothing_is_downloaded(monkeypatch):
    import types
    calls = []
    fake = types.SimpleNamespace(cloud_key_configured=lambda: False, find_ollama=lambda: "ollama",
                                 installed_info=lambda: [("llama3:8b", 4_700_000_000)])
    monkeypatch.setitem(sys.modules, "setup_ai", fake)
    monkeypatch.setattr(bootstrap, "installed_order", lambda *a: ["llama3:8b"])

    def try_models(*a, download):
        calls.append(download)
        return [("llama3:8b", 2.0)]

    monkeypatch.setattr(bootstrap, "_try_models", try_models)
    assert bootstrap.step_llm({"ram_gb": 8}, {}, False)[0] == "llama3:8b"
    assert calls == [False]
