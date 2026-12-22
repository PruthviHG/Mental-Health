"""Downloads and keeps the speech models Mindsence needs, in ./models. Pure standard library.

Models use public sherpa-onnx releases or pinned, checksum-verified IndicConformer files, so
setup needs no account, no API key and no other site. Downloads resume if interrupted, are size-checked against what the
server announces, and are unpacked into a temporary folder first, so a half-finished download can never be mistaken for a
working model. Calling ensure() again when everything is present does nothing.
"""
import hashlib
import json
import os
import shutil
import sys
import tarfile
import threading
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))


def _default_models_dir():
    env_dir = os.environ.get("MINDSENCE_MODELS_DIR")
    if env_dir:
        return env_dir
    local_dir = os.path.join(ROOT, "models")
    if os.path.isdir(local_dir) and any(os.scandir(local_dir)):
        return local_dir
    if os.name == "nt" and os.environ.get("LOCALAPPDATA"):
        return os.path.join(os.environ["LOCALAPPDATA"], "Mindsence", "models")
    return local_dir


MODELS_DIR = _default_models_dir()
_GH = "https://github.com/k2-fsa/sherpa-onnx/releases/download"

# key -> what to download and which files must exist afterwards (paths inside the unpacked folder).
MODELS = {
    "spoken-lid": {
        "dir": "indic-spoken-lid-small", "mb": 23, "what": "English, Hindi and Kannada speech language detection",
        "url": "https://huggingface.co/altslate/indic-spoken-lid-small/resolve/b775f8b7256590bedb29370ca03ce3f301f0dea3",
        "need": ["model-int8.onnx"],
        "checksums": {"model-int8.onnx": "6d38352b4269e054a5dc0cace40f2f3c5899235165b2bafde0131e20ce0fb7f4"},
    },
    "parakeet-en": {
        "url": f"{_GH}/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2",
        "dir": "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8", "mb": 482,
        "sha256": "6fc4426b54aa549a0019b8a75b8dea59164e71790a37ac56a045ad57f915f714",
        "need": ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"],
        "what": "Parakeet TDT v2 English speech recognition",
    },
    "silero-vad": {"url": f"{_GH}/asr-models/silero_vad.onnx", "dir": "", "need": ["silero_vad.onnx"], "mb": 1,
                   "what": "voice activity detector (hears when you start and stop talking)"},
    "sensevoice": {"url": f"{_GH}/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2",
                   "dir": "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17", "need": ["model.int8.onnx", "tokens.txt"], "mb": 163,
                   "what": "SenseVoice: speech recognition + voice emotion + laughter/crying/breath detection"},
    "whisper-tiny": {"url": f"{_GH}/asr-models/sherpa-onnx-whisper-tiny.tar.bz2", "dir": "sherpa-onnx-whisper-tiny",
                     "need": ["tiny-encoder.int8.onnx", "tiny-decoder.int8.onnx", "tiny-tokens.txt"], "mb": 116, "what": "Whisper tiny speech recognition (many languages)"},
    "whisper-base": {"url": f"{_GH}/asr-models/sherpa-onnx-whisper-base.tar.bz2", "dir": "sherpa-onnx-whisper-base",
                     "need": ["base-encoder.int8.onnx", "base-decoder.int8.onnx", "base-tokens.txt"], "mb": 207, "what": "Whisper base speech recognition (many languages)"},
    "whisper-small": {"url": f"{_GH}/asr-models/sherpa-onnx-whisper-small.tar.bz2", "dir": "sherpa-onnx-whisper-small",
                      "need": ["small-encoder.int8.onnx", "small-decoder.int8.onnx", "small-tokens.txt"], "mb": 639, "what": "Whisper small speech recognition (many languages)"},
}


# AI4Bharat IndicConformer CTC, packaged with the metadata sherpa-onnx needs.
_INDIC_SOURCE = "https://huggingface.co/vimora/voice-models/resolve/90aa3160c2509c0c550d1105f95ddbf95a2a8ceb"
for _lang, _model_hash, _token_hash in (
    ("hi", "00da0b531b40ca5e85047d228be4737d3d2b2a7c3b02cb47b43c74a512a7db3e", "152e58dc9469feb8f74fb006245616ad7cd91b3f7a5ace72ec53f970db10c981"),
    ("kn", "d6640eb0fa12964de6ce3cea01660eef57684e39b6c7bfa074ec42e8ce699542", "824b76f9295353912cc416dbf3c85d111ab397a2813108c7c171e9d75233b4cf"),
):
    _folder = f"sherpa-onnx-indicconformer-{_lang}-ctc-int8"
    MODELS["indic-" + _lang] = {
        "dir": _folder, "mb": 138, "what": f"IndicConformer speech recognition ({_lang})",
        "url": f"{_INDIC_SOURCE}/{_folder}", "need": ["tokens.txt", "LICENSE", "model.int8.onnx"],
        "checksums": {"model.int8.onnx": _model_hash, "tokens.txt": _token_hash},
    }


def _verify_file(filename, expected):
    if not os.path.isfile(filename):
        return False
    if not expected:
        return True
    digest = hashlib.sha256()
    with open(filename, "rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest() == expected


def ready_path():
    return os.path.join(MODELS_DIR, "ready.json")


def read_ready():
    """What the setup step last verified and chose (models/ready.json); {} if it has not run."""
    try:
        with open(ready_path(), encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def say(msg=""):
    print(msg, flush=True)


def path(key, *parts):
    spec = MODELS[key]
    return os.path.join(MODELS_DIR, spec["dir"], *parts) if spec["dir"] else os.path.join(MODELS_DIR, *parts)


def is_present(key):
    spec = MODELS[key]
    return all(os.path.exists(path(key, n)) for n in spec["need"])


def _remote_size(url):
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "mindsence-setup"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return int(r.headers.get("Content-Length") or 0)


def _download(url, dest, label):
    """Resumable download to dest (via dest + '.part'). Returns when complete; raises if it cannot finish."""
    part = dest + ".part"
    last_err = None
    for attempt in range(1, 7):
        try:
            have = os.path.getsize(part) if os.path.exists(part) else 0
            total = _remote_size(url) if have else 0
            if total and have > total:
                os.remove(part); have = 0
            if total and have == total:
                break
            headers = {"User-Agent": "mindsence-setup"}
            if have:
                headers["Range"] = f"bytes={have}-"
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as r:
                if have and getattr(r, "status", 200) != 206:     # the server ignored Range: start over
                    have = 0
                if not total:
                    cl = int(r.headers.get("Content-Length") or 0)
                    total = (have + cl) if (cl and have) else cl
                mode = "ab" if have else "wb"
                shown = -1
                with open(part, mode) as f:
                    while True:
                        chunk = r.read(1 << 20)
                        if not chunk:
                            break
                        f.write(chunk); have += len(chunk)
                        if total:
                            pct = int(have * 100 / total) // 10 * 10
                            if pct != shown:
                                shown = pct; say(f"    {label}: {pct}%  ({have // 2**20} of {total // 2**20} MB)")
            if total and os.path.getsize(part) != total:
                raise IOError(f"incomplete download ({os.path.getsize(part)} of {total} bytes)")
            break
        except (urllib.error.URLError, OSError, IOError) as exc:
            last_err = exc
            say(f"    {label}: interrupted ({exc}); retrying in {min(30, 3 * attempt)}s (attempt {attempt} of 6, it resumes where it stopped)...")
            time.sleep(min(30, 3 * attempt))
    else:
        raise RuntimeError(f"Could not download {label}: {last_err}")
    os.replace(part, dest)


def _safe_extract(archive, into):
    with tarfile.open(archive, "r:bz2") as tf:
        base = os.path.realpath(into)
        for m in tf.getmembers():
            if not os.path.realpath(os.path.join(into, m.name)).startswith(base + os.sep) and os.path.realpath(os.path.join(into, m.name)) != base:
                raise RuntimeError("unsafe path in archive: " + m.name)
        try:
            tf.extractall(into, filter="data")                  # Python 3.12+
        except TypeError:
            tf.extractall(into)


_KEY_LOCKS = {}
_KEY_LOCKS_GUARD = threading.Lock()


def _key_lock(key):
    with _KEY_LOCKS_GUARD:
        lock = _KEY_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _KEY_LOCKS[key] = lock
        return lock


def ensure(key, quiet=False):
    """Make sure model `key` is on disk and complete. Returns its folder. Raises RuntimeError if it cannot."""
    with _key_lock(key):
        return _ensure_unlocked(key, quiet=quiet)


def _ensure_unlocked(key, quiet=False):
    spec = MODELS[key]
    os.makedirs(MODELS_DIR, exist_ok=True)
    if "checksums" in spec:
        os.makedirs(path(key), exist_ok=True)
        for name in spec["need"]:
            dest, checksum = path(key, name), spec["checksums"].get(name)
            if _verify_file(dest, checksum):
                continue
            _download(spec["url"] + "/" + name, dest + ".new", key)
            if not _verify_file(dest + ".new", checksum):
                raise RuntimeError(f"{key}: invalid {name} download")
            os.replace(dest + ".new", dest)
        return path(key)
    if is_present(key):
        return path(key)
    if not quiet:
        say(f"  Downloading {key} (about {spec['mb']} MB): {spec['what']}")
    url = spec["url"]
    if not spec["dir"]:                                          # a single file
        dest = os.path.join(MODELS_DIR, spec["need"][0])
        _download(url, dest, key)
        return MODELS_DIR
    archive = os.path.join(MODELS_DIR, os.path.basename(url))
    _download(url, archive, key)
    if not _verify_file(archive, spec.get("sha256")):
        raise RuntimeError(f"{key}: archive checksum did not match")
    tmp = os.path.join(MODELS_DIR, "_unpack_" + key)
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp)
    try:
        _safe_extract(archive, tmp)
        src = os.path.join(tmp, spec["dir"])
        if not os.path.isdir(src):
            raise RuntimeError(f"{key}: the archive did not contain {spec['dir']}")
        final = os.path.join(MODELS_DIR, spec["dir"])
        shutil.rmtree(final, ignore_errors=True)
        os.replace(src, final)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    try:
        os.remove(archive)                                       # keep the disk tidy
    except OSError:
        pass
    if not is_present(key):
        raise RuntimeError(f"{key}: files are missing after unpacking")
    return path(key)


if __name__ == "__main__":
    for k in (sys.argv[1:] or ("silero-vad", "sensevoice", "indic-hi", "indic-kn", "spoken-lid")):
        ensure(k)
        say(f"  {k}: ready")
