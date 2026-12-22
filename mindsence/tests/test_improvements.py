import json
import app
import launch
import voice_engine
import web_search
from authhelper import signed_in_client


def test_search_filters_off_topic_and_invalid_links(monkeypatch):
    xml = b"""<rss><channel>
    <item><title>Unrelated news</title><link>https://example.org/1</link></item>
    <item><title>Metro</title><link>javascript:alert(1)</link></item>
    <item><title>Metro</title><link>https://example.org/3</link><description>Train</description></item>
    </channel></rss>"""
    monkeypatch.setattr(web_search, "_fetch", lambda url: xml)
    assert [r["url"] for r in web_search.search("Metro")] == ["https://example.org/3"]


def test_query_only_no_history_or_crisis(monkeypatch, tmp_path):
    client = signed_in_client(monkeypatch, tmp_path)
    asked = []
    rows = [dict(title="Metro", url="https://example.org/", date="", snippet="Train information")]
    monkeypatch.setattr(web_search, "search", lambda q, lang: asked.append(q) or rows)
    monkeypatch.setattr(app.llm_providers, "get_llm_config", lambda env: {"provider": "ollama"})
    def answer(cfg, system, msgs, *args):
        assert "private message" not in str(msgs)
        assert "Train information" in str(msgs)
        yield "A train."
    monkeypatch.setattr(app.llm_providers, "stream_chat", answer)
    req = {"messages": [{"role": "user", "content": "private message"},
                        {"role": "user", "content": "search for metro"}], "webQuery": "metro"}
    response = client.post("/chat", json=req)
    assert response.data == b"A train."
    assert json.loads(response.headers["X-Web-Sources"])[0]["title"] == "Metro"
    req["context"] = {"crisis": True}
    assert client.post("/chat", json=req).status_code != 200
    assert asked == ["metro"]


def test_recording_disambiguation():
    for title in ("someflow", "Sunflower", "sun flower", "sflow", "sandflow longer"):
        results, choose = app.recording_choices(title)
        assert choose and len(results) == 2
    for artist in ("Post Malone", "Rex Orange County"):
        results, choose = app.recording_choices("Sunflower by " + artist)
        assert not choose and results[0]["channel"] == artist
    assert app.recording_choices("Sunflower by another artist") is None


def test_artist_beats_official():
    rows, choose = app.rank_songs("sunflower by post malone", list(reversed(app._SUNFLOWER)))
    assert rows[0]["channel"] == "Post Malone" and not choose


def test_hesitations_in_song_requests():
    for words in ("I think this is not the song I.", "I asked for Sunflower from.", "Play Sunflower by"):
        assert voice_engine.wait_after_silence(words)[0] >= 1500


def test_fast_start_needs_valid_cache(monkeypatch):
    monkeypatch.setattr(launch.model_store, "read_ready", lambda: {})
    assert not launch.cached()


def test_launcher_handles_port_conflicts_and_reuses_the_running_copy(monkeypatch):
    import socket
    from unittest.mock import MagicMock
    monkeypatch.delenv("MINDSENCE_PORT", raising=False)
    def bind(addr):
        if addr[1] in (5000, 5001, 5004):
            raise OSError("busy")
    probe = MagicMock()
    probe.__enter__.return_value.bind.side_effect = bind
    monkeypatch.setattr(socket, "socket", lambda: probe)
    monkeypatch.setattr(launch, "running_version", lambda port: None)
    assert launch.choose_port("127.0.0.1", 5000) == (5002, False)
    monkeypatch.setattr(launch, "running_version", lambda port: "v34-multilingual" if port == 5004 else None)
    assert launch.choose_port("127.0.0.1", 5000) == (5004, True)
