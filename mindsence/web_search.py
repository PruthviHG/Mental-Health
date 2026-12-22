"""Opt-in web lookups. Only the current query goes to a fixed search endpoint."""
import hashlib
import html
import io
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

BIN = Path(__file__).resolve().parent / "tools" / "bin" / "obscura.exe"
RELEASE = "https://github.com/h4ckf0r0day/obscura/releases/download/v0.2.9/obscura-x86_64-windows-no-render.zip"
SHA256 = "34fe04b5fea0687a456cfb31b392a6880e1e8931c64dcd688156df14bdcd99bb"
_slots = threading.BoundedSemaphore(3)
_LIMIT = 1024 * 1024


def executable():
    return str(BIN) if os.name == "nt" and BIN.is_file() else shutil.which("obscura")


def setup():
    if executable() or sys.platform != "win32":
        return
    with urllib.request.urlopen(RELEASE, timeout=45) as res:
        archive = res.read(50_000_000)
    if hashlib.sha256(archive).hexdigest() != SHA256:
        raise ValueError("Unexpected Obscura checksum")
    BIN.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        # Raw RSS fetch works without a browser worker.
        tmp = BIN.with_suffix(".tmp")
        tmp.write_bytes(z.read("obscura.exe"))
        tmp.replace(BIN)


def _fetch(url):
    binary = executable()
    if binary:
        # No shell or inherited provider credentials. Never fetch a URL supplied by a user or a search result.
        env = {k: v for k, v in os.environ.items() if k.upper() in
               {"SYSTEMROOT", "WINDIR", "TEMP", "TMP", "PATH", "LANG", "SSL_CERT_FILE", "SSL_CERT_DIR"}}
        try:
            with tempfile.TemporaryDirectory() as work:
                proc = subprocess.run([binary, "fetch", url, "--dump", "original", "--timeout", "6"],
                                      cwd=work, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                      stderr=subprocess.DEVNULL, timeout=8, check=True,
                                      creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                if b"<rss" in proc.stdout[:500]:
                    return proc.stdout[:_LIMIT]
        except (OSError, subprocess.SubprocessError):
            pass
    with urllib.request.urlopen(url, timeout=5) as response:
        return response.read(_LIMIT)


def _plain(text):
    return " ".join(re.sub(r"<[^>]*>", " ", html.unescape(text or "")).split())


def _terms(text):
    words = re.findall(r"[\w\u0900-\u097f\u0c80-\u0cff]+", text.casefold())
    skip = set("a an the i is what who how when why where which do does are has in at for from on of and by to please tell me about news latest today headlines current now show find क्या है में की का के खबर आज समाचार ಬಗ್ಗೆ ಏನು ಸುದ್ದಿ".split())
    return {w for w in words if w not in skip and len(w) >= 2}


def _results(url, terms, news):
    try:
        xml = _fetch(url)
        if b"<!ENTITY" in xml.upper():
            return []
        nodes = ET.fromstring(xml).findall("./channel/item")
    except (ET.ParseError, OSError, ValueError):
        return []
    rows = []
    for node in nodes:
        link = (node.findtext("link") or "").strip()
        try:
            parsed = urllib.parse.urlsplit(link)
        except ValueError:
            continue
        title = _plain(node.findtext("title"))
        if (parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username
                or len(link) > 1250 or not title or any(row["url"] == link for row in rows)):
            continue
        desc = _plain(node.findtext("description"))
        words = _terms(title + " " + desc)
        if terms and len(terms & words) < max(1, min(3, (len(terms) + 1) // 2)):
            continue
        if re.search(r"\b(?:xxx|xnxx|porn|pornhub|xvideos)\b", title + " " + link, re.I):
            continue
        rows.append(dict(title=title[:140], url=link, snippet=desc[:350],
                         date=(node.findtext("pubDate") or "")[:32] if news else ""))
        if len(rows) == 4:
            break
    return rows


def search(query, lang="en"):
    if not _slots.acquire(blocking=False):
        return []
    try:
        query = query.strip().rstrip(".?!।")
        terms = _terms(query)
        news = re.search(r"\b(news|headlines|latest|today)\b|समाचार|खबर|ಸುದ್ದಿ", query, re.I)
        if not news:
            compact = " ".join(w for w in re.findall(r"[\w\u0900-\u097f\u0c80-\u0cff]+", query) if w.casefold() in terms)
            url = "https://www.bing.com/search?" + urllib.parse.urlencode(
                {"format": "rss", "q": compact or query, "setlang": lang, "cc": "IN", "adlt": "strict"})
            rows = _results(url, terms, False)
            if rows:
                return rows
        url = "https://news.google.com/rss/search?" + urllib.parse.urlencode(
            {"q": query, "hl": lang + "-IN", "gl": "IN", "ceid": "IN:" + lang})
        return _results(url, terms, True)
    finally:
        _slots.release()


def source_header(rows):
    import json
    sources = []
    for row in rows:
        source = {"title": row["title"], "url": row["url"]}
        encoded = json.dumps(sources + [source], ensure_ascii=True, separators=(",", ":"))
        if len(encoded) <= 6000:
            sources.append(source)
    return json.dumps(sources, ensure_ascii=True, separators=(",", ":"))
