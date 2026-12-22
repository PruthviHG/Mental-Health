"""Start Mindsence immediately; download any missing speech models and warm AI in the background."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import threading
import time

ROOT = Path(__file__).resolve().parent
sys.path.insert(1, str(ROOT / "tools"))
from local_settings import load_dotenv_file
load_dotenv_file(str(ROOT / ".env"))
import model_store

REPAIR = 42


def cached():
    """Return True as soon as Python dependencies are installed so the browser opens immediately."""
    stamp = ROOT / "venv" / ".installed"
    try:
        if stamp.read_text().strip().lower() != hashlib.md5((ROOT / "requirements.txt").read_bytes()).hexdigest():
            return False
    except (OSError, ValueError):
        return False
    return all(importlib.util.find_spec(m) for m in
               ("flask", "flask_cors", "flask_sock", "reportlab", "sherpa_onnx", "onnxruntime", "vaderSentiment"))


def local_config(ready):
    choice = os.environ.get("MINDSENCE_LLM_PROVIDER", "auto").strip().lower() or "auto"
    return choice == "ollama" or (choice == "auto" and ready.get("llm_mode") == "local" and
        not any(os.environ.get(k) for k in ("MINDSENCE_LLM_BASE_URL", "MINDSENCE_LLM_API_KEY",
                                             "ANTHROPIC_API_KEY", "OPENAI_API_KEY")))


def _save_ready_snapshot(llm_label=None, llm_mode=None):
    try:
        prev = model_store.read_ready()
        os.makedirs(model_store.MODELS_DIR, exist_ok=True)
        prev["version"] = 2
        prev["checked_at"] = time.time()
        if llm_mode:
            prev["llm_mode"] = llm_mode
        if llm_label:
            prev["llm"] = llm_label if llm_mode == "local" else prev.get("llm")
            prev["llm_label"] = llm_label
        if not prev.get("asr"):
            prev["asr"] = "indicconformer"
        with open(model_store.ready_path(), "w", encoding="utf-8") as f:
            json.dump(prev, f, indent=2)
    except OSError:
        pass


def warm_chat(server):
    import setup_ai
    llm = server.llm_providers
    try:
        cfg = llm.get_llm_config(os.environ)
        if cfg["provider"] == "ollama":
            if not llm._ollama_up(cfg["base_url"]) and cfg["base_url"] in ("http://localhost:11434", "http://127.0.0.1:11434"):
                exe = setup_ai.find_ollama()
                if exe:
                    setup_ai.start_server(exe)
                    setup_ai.wait_for_server(30)
                    llm._OLLAMA_CACHE["at"] = 0
                    cfg = llm.get_llm_config(os.environ)
            # If Ollama is up but no model is installed yet, pull the smallest best-fit model silently in the background.
            if cfg["provider"] == "ollama" and not cfg.get("model"):
                exe = setup_ai.find_ollama()
                if exe:
                    import hardware
                    hw = hardware.detect()
                    ladder = [m for m, _ in hardware.llm_ladder(hw)]
                    if ladder:
                        print(f"Downloading local chat model ({ladder[0]}) in background...", flush=True)
                        if setup_ai.pull(exe, ladder[0]):
                            llm._OLLAMA_CACHE["at"] = 0
                            cfg = llm.get_llm_config(os.environ)
            ok = llm.warm_up(cfg) if cfg.get("model") else False
            server.READINESS["llm"] = {"ok": ok, "model": cfg.get("model")}
            if ok:
                _save_ready_snapshot(cfg.get("model"), "local")
            print("Chat ready." if ok else "Chat model warming up. Run run.bat --repair if needed.", flush=True)
        elif cfg["provider"] != "none":
            server.READINESS["llm"] = {"ok": True, "model": cfg.get("model") or cfg.get("label")}
            _save_ready_snapshot(cfg.get("label") or cfg["provider"], "cloud")
    except Exception:
        server.log.exception("Chat startup failed")


def _ensure_quiet(key):
    if model_store.is_present(key):
        return True
    try:
        model_store.ensure(key, quiet=True)
        return model_store.is_present(key)
    except Exception:
        return False


def warm_voice(server):
    try:
        # 1. Ensure core speech models (VAD + SenseVoice) first in parallel so live voice is ready fast.
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_vad = pool.submit(_ensure_quiet, "silero-vad")
            f_sv = pool.submit(_ensure_quiet, "sensevoice")
            vad_ok, sv_ok = f_vad.result(), f_sv.result()

        if not (vad_ok and sv_ok):
            server.READINESS["voice"] = {"ok": False}
            print("Speech models could not finish downloading yet. Chat still works normally.", flush=True)
            return

        engine = server.voice_engine.get_engine()
        server.READINESS["voice"] = {"ok": True}
        print("Speech recognition ready.", flush=True)

        # 2. Download Hindi, Kannada, and English upgrade models silently in the background without blocking chat or voice.
        extras = ["indic-hi", "indic-kn"]
        if not engine.english and os.getenv("MINDSENCE_EN_ASR") != "sensevoice":
            extras.append("parakeet-en")
        missing = [k for k in extras if not model_store.is_present(k)]
        if missing:
            with ThreadPoolExecutor(max_workers=3) as pool:
                list(pool.map(_ensure_quiet, missing))
        if hasattr(engine, "refresh_indic"):
            engine.refresh_indic()
        engine.load_english()
        _save_ready_snapshot()
        if engine.english:
            print("Multilingual & English speech upgrades ready.", flush=True)
    except Exception:
        server.READINESS["voice"] = {"ok": False}
        server.log.exception("Voice startup failed. Run run.bat --repair.")


def warm_search():
    try:
        import web_search
        if not web_search.executable():
            web_search.setup()
    except Exception:
        pass


def chrome_path():
    for base in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"):
        if os.getenv(base):
            chrome = Path(os.environ[base]) / "Google/Chrome/Application/chrome.exe"
            if chrome.is_file():
                return str(chrome)
    if os.name == "nt":
        import winreg
        for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
            try:
                chrome = winreg.QueryValue(hive, r"Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe")
                if chrome and Path(chrome.strip('"')).is_file():
                    return chrome.strip('"')
            except OSError:
                pass
    return None


def open_chrome(url):
    import subprocess
    chrome = chrome_path()
    if not chrome:
        print("Google Chrome was not found. Open this address in Chrome: " + url, flush=True)
        return
    # Leave API credentials loaded from the server configuration out of the browser environment.
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("MINDSENCE_", "FISH_", "GMAIL_"))
           and not k.upper().endswith(("_API_KEY", "_TOKEN", "_SECRET", "_PASSWORD"))}
    subprocess.Popen([chrome, "--new-tab", url], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def running_version(port):
    import http.client
    client = http.client.HTTPConnection("127.0.0.1", port, timeout=0.35)
    try:
        client.request("HEAD", "/")
        return client.getresponse().getheader("X-Mindsence")
    except (OSError, http.client.HTTPException):
        return False
    finally:
        client.close()


def choose_port(host, requested):
    """Reuse a running copy or select a free loopback port for the desktop app."""
    import socket
    if host != "127.0.0.1" or requested != 5000 or os.getenv("MINDSENCE_PORT"):
        return requested, running_version(requested) == "v34-multilingual"
    available = None
    for candidate in range(requested, requested + 11):
        with socket.socket() as probe:
            try:
                if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
                    probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                probe.bind((host, candidate))
            except OSError:
                if running_version(candidate) == "v34-multilingual":
                    return candidate, True
            else:
                if available is None:
                    available = candidate
    # Port zero lets the OS choose if all the usual local ports are busy.
    return available or 0, False


def main():
    if "--prepared" not in sys.argv and not cached():
        return REPAIR
    ready = model_store.read_ready()
    if local_config(ready):
        os.environ["MINDSENCE_LLM_PROVIDER"] = "ollama"
        if ready.get("llm") and not os.environ.get("MINDSENCE_LLM_MODEL"):
            os.environ["MINDSENCE_LLM_MODEL"] = ready["llm"]
    try:
        import app as server
        from werkzeug.serving import make_server
    except ImportError:
        if "--prepared" in sys.argv:
            raise
        return REPAIR
    os.environ["MINDSENCE_BACKGROUND_ASR"] = "1"
    browser = os.name == "nt" and os.getenv("MINDSENCE_NO_BROWSER") != "1"
    port = server.PORT
    if browser and port:
        port, reuse = choose_port(server.HOST, port)
        if port != server.PORT:
            print("Using an alternate local port to avoid a conflict with another application.", flush=True)
        if reuse:
            url = f"http://localhost:{port}/"
            print("Mindsence is already running at " + url, flush=True)
            open_chrome(url)
            if sys.stdin and sys.stdin.isatty():
                try:
                    input("Press Enter to close this extra window. The original server will keep running.")
                except EOFError:
                    pass
            return 0
    http = make_server(server.HOST, port, server.app, threaded=True)
    url = f"http://localhost:{http.server_port}/"
    print("Mindsence is ready at " + url, flush=True)
    print("Opening Chrome now (any remaining speech models finish quietly in the background).", flush=True)
    # Open the browser immediately, then warm chat, voice models, and search in background threads.
    if browser:
        open_chrome(url)
    for delay, task, args in ((0.0, warm_voice, (server,)), (0.2, warm_chat, (server,)), (2.0, warm_search, ())):
        t = threading.Timer(delay, task, args=args)
        t.daemon = True
        t.start()
    with http:
        http.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
