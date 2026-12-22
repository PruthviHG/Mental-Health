"""What this computer can do, and which models fit it. Used by the setup step (tools/bootstrap.py) and the server.

Everything here is a cheap look at the machine (memory, processor cores, NVIDIA graphics memory). Nothing is downloaded.
The choices are only a starting point: the setup step also *measures* real speed with each model and steps down if a
model is too slow for a live conversation (see tools/bootstrap.py).
"""
import os
import platform
import shutil
import subprocess

import llm_providers


def nvidia_gpu():
    """{"name", "vram_gb"} for the largest NVIDIA GPU, or None. Uses nvidia-smi, which ships with the driver."""
    exe = shutil.which("nvidia-smi")
    if not exe and os.name == "nt":
        for p in (r"C:\Windows\System32\nvidia-smi.exe", r"C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe"):
            if os.path.isfile(p):
                exe = p
                break
    if not exe:
        return None
    try:
        out = subprocess.run([exe, "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=8)
        best = None
        for line in out.stdout.strip().splitlines():
            name, mem = [s.strip() for s in line.rsplit(",", 1)]
            gb = float(mem) / 1024
            if best is None or gb > best["vram_gb"]:
                best = {"name": name, "vram_gb": round(gb, 1)}
        return best
    except Exception:
        return None


def detect():
    return {"os": platform.system(), "machine": platform.machine(), "cores": os.cpu_count() or 2,
            "ram_gb": llm_providers.total_ram_gb(), "gpu": nvidia_gpu(),
            "apple_silicon": platform.system() == "Darwin" and platform.machine() == "arm64"}


# Chat models, best first. (minimum memory in GB for that kind of machine, ollama tag, approximate download)
# The download is capped at MAX_DOWNLOAD_GB (2 GB) on purpose: nobody should wait for, or lose disk space to, a huge model.
# A model that is ALREADY installed is used first, whatever its size (see tools/bootstrap.py); this cap only limits what is
# downloaded when there is none. The speed check can still step down to a smaller one.
MAX_DOWNLOAD_GB = 2.0
LLM_GPU_TIERS = ((4.0, "qwen2.5:3b", "1.9 GB"), (0.0, "qwen2.5:1.5b", "1.0 GB"))
LLM_CPU_TIERS = ((7.5, "qwen2.5:3b", "1.9 GB"), (3.5, "qwen2.5:1.5b", "1.0 GB"), (0.0, "qwen2.5:0.5b", "0.4 GB"))


def llm_ladder(hw):
    """Models to try, best first, for this computer."""
    gpu = hw.get("gpu")
    if gpu:
        tiers, mem = LLM_GPU_TIERS, gpu["vram_gb"]
    elif hw.get("apple_silicon"):
        tiers, mem = LLM_GPU_TIERS, (hw.get("ram_gb") or 8) * 0.6          # unified memory
    else:
        tiers, mem = LLM_CPU_TIERS, hw.get("ram_gb") or 8
    ladder = [t for t in tiers if mem >= t[0]]
    return [(m, s) for _, m, s in ladder] or [(tiers[-1][1], tiers[-1][2])]


# Speech-to-text (Whisper through sherpa-onnx). Key into model_store.MODELS.
ASR_TIERS = ((16.0, 8, "whisper-small"), (6.0, 4, "whisper-base"), (0.0, 0, "whisper-tiny"))


def asr_ladder(hw):
    ram, cores = hw.get("ram_gb") or 4, hw.get("cores") or 2
    keys = [k for need_ram, need_cores, k in ASR_TIERS if ram >= need_ram and cores >= need_cores]
    return keys or ["whisper-tiny"]
