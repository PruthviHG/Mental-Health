"""Start Mindsence for mobile / any-device access without opening Chrome on this PC.

1. Starts the Mindsence server (or reuses an already-running copy) with NO_BROWSER=1.
2. Launches a free HTTPS Cloudflare Quick Tunnel so any phone, tablet, or laptop
   can open Mindsence with full microphone/voice support just by typing the URL.
3. Also prints the same-Wi-Fi LAN URL as a local fallback.
"""
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(1, str(ROOT / "tools"))

os.environ["MINDSENCE_NO_BROWSER"] = "1"
os.environ.setdefault("MINDSENCE_HOST", "0.0.0.0")

from local_settings import load_dotenv_file
load_dotenv_file(str(ROOT / ".env"))
import launch
import model_store

CF_URL = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
TRYCF_RE = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com", re.I)


def lan_ip():
    """Best-effort local Wi-Fi IPv4 address for same-network access."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        return None


def find_or_get_cloudflared():
    """Find cloudflared on PATH or download the standalone exe into LocalAppData (once)."""
    found = shutil.which("cloudflared")
    if found:
        return found
    candidates = [
        Path(os.environ.get("LOCALAPPDATA", str(ROOT))) / "Mindsence" / "bin" / "cloudflared.exe",
        Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "cloudflared" / "cloudflared.exe",
        Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "cloudflared" / "cloudflared.exe",
    ]
    for c in candidates:
        if c.is_file():
            return str(c)
    if os.name != "nt":
        return None
    dest = candidates[0]
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_suffix(".exe.part")
    print("Downloading secure mobile tunnel helper (cloudflared, ~35 MB, one-time)...", flush=True)
    try:
        req = urllib.request.Request(CF_URL, headers={"User-Agent": "Mindsence-Mobile/1.0"})
        with urllib.request.urlopen(req, timeout=90) as r, open(part, "wb") as f:
            shutil.copyfileobj(r, f, length=1 << 20)
        os.replace(part, dest)
        print("Tunnel helper ready.", flush=True)
        return str(dest)
    except Exception as exc:
        print(f"Could not download cloudflared ({exc}). Same Wi-Fi link will still work.", flush=True)
        try:
            part.unlink(missing_ok=True)
        except OSError:
            pass
        return None


def print_banner(public_url, local_ip, port):
    print("\n" + "=" * 64, flush=True)
    print("  MINDSENCE MOBILE IS READY  (works on any phone / tablet / PC)", flush=True)
    print("=" * 64, flush=True)
    if public_url:
        print("\n  Type this URL on your phone (full chat + voice mic + music):", flush=True)
        print(f"\n      {public_url}\n", flush=True)
    if local_ip:
        print(f"  Same Wi-Fi URL (text chat):  http://{local_ip}:{port}", flush=True)
    print(f"  This PC (optional):          http://localhost:{port}", flush=True)
    print("\n  Keep this window open while using Mindsence on your phone.", flush=True)
    print("  Press Ctrl+C to stop.", flush=True)
    print("=" * 64 + "\n", flush=True)


def start_tunnel(port, stop_event):
    """Run cloudflared quick tunnel and print the HTTPS URL as soon as it is assigned."""
    exe = find_or_get_cloudflared()
    ip = lan_ip()
    if not exe:
        print_banner(None, ip, port)
        return None
    print("Starting secure HTTPS link for your phone...", flush=True)
    proc = subprocess.Popen(
        [exe, "tunnel", "--url", f"http://127.0.0.1:{port}", "--no-autoupdate"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )

    def reader():
        shown = False
        try:
            for line in proc.stdout:
                m = TRYCF_RE.search(line)
                if m and not shown:
                    shown = True
                    print_banner(m.group(0), ip, port)
                if stop_event.is_set():
                    break
        except Exception:
            pass
        if not shown and not stop_event.is_set():
            print("HTTPS tunnel could not connect; you can still use the Wi-Fi URL below.", flush=True)
            print_banner(None, ip, port)

    t = threading.Thread(target=reader, daemon=True)
    t.start()
    return proc


def main():
    if "--prepared" not in sys.argv and not launch.cached():
        return launch.REPAIR

    ready = model_store.read_ready()
    if launch.local_config(ready):
        os.environ["MINDSENCE_LLM_PROVIDER"] = "ollama"
        if ready.get("llm") and not os.environ.get("MINDSENCE_LLM_MODEL"):
            os.environ["MINDSENCE_LLM_MODEL"] = ready["llm"]

    try:
        import app as server
        from werkzeug.serving import make_server
    except ImportError:
        if "--prepared" in sys.argv:
            raise
        return launch.REPAIR

    os.environ["MINDSENCE_BACKGROUND_ASR"] = "1"
    requested = server.PORT or 5000
    port, reuse = launch.choose_port("127.0.0.1", requested)
    stop_event = threading.Event()
    tunnel_proc = None

    if reuse:
        print(f"Mindsence server is already running on port {port}. Connecting mobile tunnel...", flush=True)
        tunnel_proc = start_tunnel(port, stop_event)
        try:
            while tunnel_proc is None or tunnel_proc.poll() is None:
                time.sleep(0.5)
        except KeyboardInterrupt:
            pass
        finally:
            stop_event.set()
            if tunnel_proc and tunnel_proc.poll() is None:
                tunnel_proc.terminate()
        return 0

    host = os.environ.get("MINDSENCE_HOST", "0.0.0.0")
    http = make_server(host, port, server.app, threaded=True)
    actual_port = http.server_port
    print(f"Mindsence server started on port {actual_port} (no browser opened on this PC).", flush=True)

    # Warm speech models, local LLM, and web search in background threads.
    for delay, task, args in (
        (0.0, launch.warm_voice, (server,)),
        (0.2, launch.warm_chat, (server,)),
        (2.0, launch.warm_search, ()),
    ):
        t = threading.Timer(delay, task, args=args)
        t.daemon = True
        t.start()

    # Launch HTTPS tunnel in parallel so the phone URL prints within ~3 seconds.
    tunnel_holder = [None]
    def _launch_tunnel():
        tunnel_holder[0] = start_tunnel(actual_port, stop_event)
    threading.Thread(target=_launch_tunnel, daemon=True).start()

    try:
        with http:
            http.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Mindsence Mobile...", flush=True)
    finally:
        stop_event.set()
        proc = tunnel_holder[0]
        if proc and proc.poll() is None:
            proc.terminate()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
