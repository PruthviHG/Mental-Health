"""The real thing, end to end: a signed-in WebSocket client streams synthesised speech to /live and gets back the transcript,
the voice emotion reading and the turn-taking decision. Uses the real models (skipped when they are not installed)."""
import json
import os
import sys
import threading
import time
import urllib.request

import numpy as np
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import model_store  # noqa: E402

NEEDED = ("silero-vad", "sensevoice")
_have_fish_key = bool(os.environ.get("MINDSENCE_REAL_FISH_API_KEY"))
requires_fish = pytest.mark.skipif(not (all(model_store.is_present(k) for k in NEEDED) and _have_fish_key),
                                 reason="speech models not installed, or no MINDSENCE_REAL_FISH_API_KEY for the real Fish Audio calls this test makes")
websocket = pytest.importorskip("websocket")


@pytest.fixture(scope="module")
def server(tmp_path_factory):
    saved = os.environ.get("FISH_API_KEY")
    os.environ["FISH_API_KEY"] = os.environ["MINDSENCE_REAL_FISH_API_KEY"]
    os.environ["MINDSENCE_DB"] = str(tmp_path_factory.mktemp("db") / "t.db")
    import app as backend
    import auth
    from werkzeug.serving import make_server
    auth.reset_limits()
    srv = make_server("127.0.0.1", 0, backend.app, threaded=True)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}"
    req = urllib.request.Request(base + "/auth/signup", data=json.dumps({"email": "live@example.com", "password": "correct horse 42"}).encode(),
                                 headers={"Content-Type": "application/json"})
    resp = urllib.request.urlopen(req)
    cookie = "; ".join(h.split(";")[0] for h in resp.headers.get_all("Set-Cookie"))
    yield {"base": base, "port": srv.server_port, "cookie": cookie, "app": backend}
    srv.shutdown()
    if saved is None:
        os.environ.pop("FISH_API_KEY", None)
    else:
        os.environ["FISH_API_KEY"] = saved


def speech16k(text, lang="en"):
    import fish_voice
    audio = fish_voice.synthesize(text, lang, fmt="wav", sample_rate=16000)
    x, sr = fish_voice.wav_bytes_to_array(audio)
    n = int(len(x) * 16000 / sr)
    return np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)


def stream(server, audio, lang="en", tail_s=2.5, until="final", ai_speaking=False):
    ws = websocket.create_connection(f"ws://127.0.0.1:{server['port']}/live?lang={lang}", cookie=server["cookie"], timeout=20)
    try:
        ready = json.loads(ws.recv())
        assert ready["type"] == "ready", ready
        if ai_speaking:
            ws.send(json.dumps({"type": "config", "ai_speaking": True}))
        floor = lambda n: (np.random.default_rng(0).standard_normal(n) * 0.002).astype(np.float32)      # a real microphone is never perfectly silent
        pcm = (np.concatenate([floor(8000), audio, floor(int(16000 * tail_s))]) * 32767).astype("<i2").tobytes()
        events = []
        ws.settimeout(0.01)
        for i in range(0, len(pcm), 1024):
            ws.send_binary(pcm[i:i + 1024])
            time.sleep(0.032)
            try:
                while True:
                    events.append(json.loads(ws.recv()))
            except (websocket.WebSocketTimeoutException, BlockingIOError):
                pass
            if any(e["type"] == until for e in events):
                break
        return events
    finally:
        ws.close()


@requires_fish
def test_health_reports_real_readiness(server):
    server["app"].run_readiness_checks()
    req = urllib.request.Request(server["base"] + "/health")
    h = json.loads(urllib.request.urlopen(req).read())
    assert h["readiness"]["voice"]["ok"], h["readiness"]
    assert h["readiness"]["tts"]["ok"]
    assert h["emotion_available"] is True and h["emotion_backend"] == "sensevoice"
    assert h["readiness"]["sentiment"]["results"][0]["ok"]


@requires_fish
def test_live_requires_sign_in(server):
    ws = websocket.create_connection(f"ws://127.0.0.1:{server['port']}/live", timeout=10)
    msg = json.loads(ws.recv())
    assert msg["type"] == "error" and msg["message"] == "unauthenticated"
    ws.close()


@requires_fish
def test_live_turns_speech_into_a_transcript_with_emotion(server):
    ev = stream(server, speech16k("I have had a really long day at work."))
    final = [e for e in ev if e["type"] == "final"]
    assert final, ev
    f = final[0]
    assert "long day" in f["text"].lower()
    assert f["emotion"]["label"] in {"happy", "sad", "angry", "neutral", "fearful", "disgust", "surprised", "unknown"}
    assert abs(sum(f["emotion"]["scores"].values()) - 1.0) < 0.05
    assert f["asr"] in {"parakeet-en", "sensevoice"}


@requires_fish
def test_a_hesitating_turn_is_kept_together(server):
    a, b = speech16k("I have been feeling really tired lately, and"), speech16k("I don't know why it keeps happening.")
    audio = np.concatenate([a, np.zeros(int(16000 * 0.9), np.float32), b])
    ev = stream(server, audio)
    finals = [e for e in ev if e["type"] == "final"]
    assert len(finals) == 1, [e.get("text") for e in finals]
    assert "tired" in finals[0]["text"].lower() and "happening" in finals[0]["text"].lower()


@requires_fish
def test_speaking_over_the_ai_sends_an_interrupt_quickly(server):
    audio = speech16k("Actually wait, I want to say something else.")
    ws = websocket.create_connection(f"ws://127.0.0.1:{server['port']}/live", cookie=server["cookie"], timeout=20)
    try:
        assert json.loads(ws.recv())["type"] == "ready"
        ws.send(json.dumps({"type": "config", "ai_speaking": True}))
        pcm = (np.concatenate([np.zeros(8000, np.float32), audio]) * 32767).astype("<i2").tobytes()
        sent_at = None
        ws.settimeout(0.01)
        got = None
        for i in range(0, len(pcm), 1024):
            if i >= 16000:                                                    # speech starts at 0.5 s (byte offset 16000)
                sent_at = sent_at or time.time()
            ws.send_binary(pcm[i:i + 1024])
            time.sleep(0.032)
            try:
                while True:
                    m = json.loads(ws.recv())
                    if m["type"] == "interrupt":
                        got = time.time() - sent_at
                        raise StopIteration
            except StopIteration:
                break
            except (websocket.WebSocketTimeoutException, BlockingIOError):
                pass
        assert got is not None, "no interrupt"
        assert got < 0.8, f"interrupt took {got:.2f}s"
    finally:
        ws.close()


@requires_fish
def test_noise_is_not_a_turn(server):
    rng = np.random.default_rng(3)
    ev = stream(server, (rng.standard_normal(16000 * 2) * 0.02).astype(np.float32), tail_s=1.0, until="never")
    assert not [e for e in ev if e["type"] == "final"]


@requires_fish
def test_a_nod_over_the_ai_is_marked_as_an_acknowledgment_and_decided_quickly(server):
    events = stream(server, speech16k("Yeah, I see."), ai_speaking=True)
    kinds = [e["type"] for e in events]
    assert "interrupt" in kinds                                   # the browser ducks at once...
    final = next(e for e in events if e["type"] == "final")
    assert final["backchannel"] is True and final["wait_ms"] <= 450   # ...and learns within a moment that it was only a nod


@requires_fish
def test_a_real_interruption_is_not_marked_as_a_nod(server):
    events = stream(server, speech16k("Yeah but wait, I want to say something different."), ai_speaking=True)
    final = next(e for e in events if e["type"] == "final")
    assert final["interrupted"] is True and final["backchannel"] is False


def _finish_with(text, interrupted):
    """Drive LiveSession._finish() directly with a recognized text (the recognizer's own wording of a mumbled "hmm" varies)."""
    import live
    sent = []

    class Vad:
        def prob(self, x): return 0.0
        def reset(self): pass

    class Eng:
        def new_vad(self): return Vad()

    sess = live.LiveSession(Eng(), sent.append)
    sess.interrupted = interrupted
    sess.result = ({"text": text, "lang": "en", "asr": "stub", "asr_ms": 1, "emotion": {"label": "unknown", "confidence": 0, "scores": {}}, "events": {}},
                   np.zeros(16000, np.float32))
    sess._finish()
    return [e["type"] for e in sent]


def test_hmm_alone_while_the_ai_is_quiet_is_thinking_not_a_message():
    assert _finish_with("Hm.", interrupted=False)[0] == "dropped"
    assert "final" in _finish_with("Hm.", interrupted=True)            # over Mindsence's voice it is a nod, handled by the browser
    assert "final" in _finish_with("Hm, I am not sure.", interrupted=False)


def test_quiet_recognition_does_not_change_prosody_or_add_sound_to_silence():
    import live
    from types import SimpleNamespace
    engine = SimpleNamespace(new_vad=lambda: None, listen=lambda audio, lang: audio)
    session = live.LiveSession(engine, lambda msg: None)
    try:
        for level, expected in [(0.0, 0.0), (0.01, 0.16), (0.8, 0.8)]:
            wave = np.full(512, level, np.float32)
            speech, original = session._submit(wave).result(timeout=3)
            assert np.allclose(speech, expected)
            assert np.allclose(original, level)
    finally:
        session.close()
