"""Gets Mindsence completely ready, then PROVES it, before the website is allowed to open.

    python tools/bootstrap.py            # run.bat calls this every launch; it only does what is still missing
    python tools/bootstrap.py --check    # only look and report, change nothing, download nothing

What it does, in order (each step prints what it is doing and retries on its own):
  1. looks at this computer (memory, cores, NVIDIA GPU);
  2. downloads the speech-hearing models (voice activity, SenseVoice for hearing + voice emotion, local IndicConformer models for Hindi and Kannada) -- resumable, checked for completeness. Speaking is Fish Audio (cloud, see fish_voice.py): nothing to
     download for it, but it needs FISH_API_KEY set in .env, checked in step 5;
  3. language model: a cloud key if one is set, otherwise a local Ollama model chosen for this computer (2 GB max download
     -- see hardware.py's LLM_*_TIERS). Every candidate is asked a real question and its speed is MEASURED (tokens/second);
     a model too slow for live conversation is stepped down to a smaller one;
  4. checks the IndicConformer models, with Whisper as a backup;
  5. real inference checks, not file checks: it speaks a sentence with Fish Audio and listens to it (speech recognition,
     voice emotion probabilities, voice-activity detection, turn-taking), reads English, Hindi and Kannada text sentiment, and gets
     an answer from the language model;
  6. writes models/ready.json (what was chosen and measured).

Exit code 0 = everything works. Anything else = NOT ready, and run.bat does not open the website.
"""
import argparse
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tools"))

import hardware  # noqa: E402
import model_store  # noqa: E402

MIN_LLM_TOKENS_PER_SECOND = 6.0      # speech runs at roughly 4 tokens/second; this keeps the voice from running dry
MAX_ASR_SECONDS_FOR_4S = 2.0         # a 4-second turn must be written down in about this time on this computer
READY_VERSION = 2


def say(msg=""):
    try:
        print(msg, flush=True)
    except UnicodeEncodeError:
        print(str(msg).encode("ascii", "replace").decode("ascii"), flush=True)


def retry(label, fn, attempts=3, delay=3):
    """Run fn() until it returns a truthy value; the automatic recovery for flaky downloads and slow starts."""
    last = None
    for i in range(1, attempts + 1):
        try:
            out = fn()
            if out:
                return out
            last = RuntimeError("returned nothing")
        except Exception as exc:                                    # noqa: BLE001 - reported below
            last = exc
        if i < attempts:
            say(f"  {label}: attempt {i} of {attempts} did not work ({last}); trying again...")
            time.sleep(delay)
    say(f"  {label}: FAILED ({last})")
    return None


# ----------------------------------------------------------------------------------------------- pure helpers (unit-tested)
def pick_by_speed(measured, minimum=MIN_LLM_TOKENS_PER_SECOND):
    """measured: [(model, tokens_per_second)] best model first. The first fast enough; if none is, the fastest one."""
    for model, tps in measured:
        if tps >= minimum:
            return model
    return max(measured, key=lambda x: x[1])[0] if measured else None


def llm_try_order(ladder_tags, previous):
    """The previously chosen model goes first (a quick re-check), then the ladder, best first, without duplicates."""
    order = [previous] if previous else []
    order += [t for t in ladder_tags if t not in order]
    return order


def installed_order(installed, ram_gb, previous=None):
    """Chat models that are already on this computer, best first (the same ranking the server uses; models too big for the
    memory are left out). The previous choice goes first. `installed` is [(name, size_bytes)]."""
    import llm_providers
    left, order = list(installed or []), []
    while left:
        best = llm_providers.pick_ollama_model(left, ram_gb, strict=True, require_fit=False)
        if not best:
            break
        order.append(best)
        left = [x for x in left if x[0] != best]
    if previous in order:
        order.remove(previous)
        order.insert(0, previous)
    return order


# ----------------------------------------------------------------------------------------------- steps
def step_hardware():
    hw = hardware.detect()
    gpu = hw["gpu"]
    say(f"  This computer: {hw['os']}, {hw['cores']} cores, {hw['ram_gb']:.1f} GB memory"
        + (f", GPU {gpu['name']} ({gpu['vram_gb']} GB)" if gpu else (", Apple silicon" if hw["apple_silicon"] else ", no NVIDIA GPU (processor only)")))
    return hw


def step_speech_models(hw, only_check):
    need = ["silero-vad", "sensevoice"]       # hearing only -- speaking is Fish Audio (cloud), nothing local to fetch
    ok = True
    for key in need:
        if model_store.is_present(key):
            say(f"  {key}: ready")
        elif only_check:
            say(f"  {key}: MISSING"); ok = False
        else:
            say(f"  {key}: downloading ({model_store.MODELS[key]['mb']} MB)...")
            ok = bool(retry(key, lambda k=key: model_store.ensure(k), attempts=4)) and ok
    return ok


def step_whisper(hw, ready, only_check):
    """Pick the biggest Whisper that is fast enough here. Uses a spoken test phrase so the timing is real."""
    import numpy as np
    import fish_voice
    import voice_engine as ve
    if not fish_voice.api_key():
        say("  FISH_API_KEY is not set in .env -- Fish Audio is the only voice now, and this step needs it to "
            "generate a calibration sentence."); return None, None
    ladder = hw_asr = hardware.asr_ladder(hw)
    previous = ready.get("asr")
    order = ([previous] if previous in ladder else []) + [k for k in ladder if k != previous]
    installed = [k for k in order if model_store.is_present(k)]
    if installed:
        order = installed
    audio = fish_voice.synthesize(
        "I have been feeling a bit tired lately, and I would really like to talk it through with someone.",
        "en", fmt="wav", sample_rate=16000)
    x, sr = fish_voice.wav_bytes_to_array(audio)
    wav = np.interp(np.linspace(0, len(x) - 1, int(len(x) * 16000 / sr)), np.arange(len(x)), x).astype(np.float32)
    secs = len(wav) / 16000
    chosen, rtf, tried = None, None, []
    for key in order:
        if not model_store.is_present(key):
            if only_check:
                say(f"  {key}: not downloaded"); continue
            say(f"  {key}: downloading ({model_store.MODELS[key]['mb']} MB)...")
            if not retry(key, lambda k=key: model_store.ensure(k), attempts=3):
                continue
        wh = ve.WhisperASR(key)
        wh.transcribe(wav[: 16000], "en")                         # load + warm up
        t = time.time(); text = wh.transcribe(wav, "en"); dt = time.time() - t
        per4 = dt * 4.0 / secs
        say(f"  {key}: wrote down {secs:.1f} s of speech in {dt:.2f} s (about {per4:.1f} s for a 4 s turn)")
        tried.append((key, per4, text))
        if per4 <= MAX_ASR_SECONDS_FOR_4S and "tired" in text.lower():
            chosen, rtf = key, dt / secs
            break
    if chosen is None and tried:                                   # nothing was fast enough: the fastest that heard correctly
        good = [t for t in tried if "tired" in t[2].lower()] or tried
        k, per4, _ = min(good, key=lambda t: t[1])
        chosen, rtf = k, per4 / 4.0
        say(f"  (no Whisper size met the speed target; using the fastest: {k})")
    return chosen, rtf


def _llm_env():
    return os.environ


def step_llm(hw, ready, only_check):
    """Returns (model_tag_or_provider_label, tokens_per_second or None, mode)."""
    import llm_providers
    import setup_ai
    # A cloud key means the person already chose a provider: verify it for real, download nothing.
    if setup_ai.cloud_key_configured():
        cfg = llm_providers.get_llm_config(os.environ)
        say(f"  Using the cloud model {cfg.get('label')} ({cfg['provider']}); checking it answers...")
        reply = retry("cloud model", lambda: "".join(llm_providers.stream_chat(cfg, "Reply in one short sentence.", [{"role": "user", "content": "Say hello."}], 24, 0.2)).strip())
        return (cfg.get("label") or cfg["provider"]), None, "cloud" if reply else None

    exe = setup_ai.find_ollama()
    if not exe:
        if only_check:
            say("  Ollama: not installed"); return None, None, None
        if not setup_ai.install_ollama():
            return None, None, None
        exe = setup_ai.find_ollama()
        if not exe:
            say("  Ollama installed but not found yet: close this window and run run.bat again."); return None, None, None
    installed = setup_ai.installed_info()
    if installed is None:
        if only_check:
            say("  Ollama: installed but not running"); return None, None, None
        setup_ai.start_server(exe)
        if not setup_ai.wait_for_server(60):
            say("  Ollama did not start."); return None, None, None
        installed = setup_ai.installed_info()
        if installed is None:
            say("  Cannot read installed models. No download attempted.")
            return None, None, None
    # Never treat a failed inventory request as evidence that there are no models.
    # Only when none is installed does it download the best fit of at most 2 GB (hardware.MAX_DOWNLOAD_GB).
    sizes = {m: s for _, tiers in ((0, hardware.LLM_GPU_TIERS), (1, hardware.LLM_CPU_TIERS)) for _, m, s in tiers}
    have = installed_order(installed, hw.get("ram_gb"), ready.get("llm") if ready.get("llm_mode") == "local" else None)
    if have:
        say(f"  Already installed on this computer: {', '.join(have)}. Using that first; nothing is downloaded while it works.")
    measured = _try_models(setup_ai, exe, have, sizes, only_check, download=False)
    if have and not measured:
        say("  Installed models did not answer. Check Ollama and retry. No model was downloaded.")
        return None, None, None
    if not have:
        ladder = [m for m, _ in hardware.llm_ladder(hw)]
        say("  No chat model installed. Selecting the best one that fits this computer (2 GB at most)...")
        measured = _try_models(setup_ai, exe, ladder[:1], sizes, only_check, download=True)
    pick = pick_by_speed(measured)
    if pick:
        return pick, dict(measured)[pick], "local"
    return None, None, None


def _try_models(setup_ai, exe, order, sizes, only_check, download):
    """Ask each model a real question and time it, best first; stop at the first fast enough one. Returns [(tag, tokens/s)]."""
    measured = []
    for tag in order:
        if download and not setup_ai.has_model(setup_ai.installed_models() or [], tag):
            if only_check:
                say(f"  {tag}: not downloaded"); continue
            say(f"  {tag}: downloading ({sizes.get(tag, '?')}), the best fit for this computer...")
            if not retry(tag, lambda t=tag: setup_ai.pull(exe, t), attempts=2):
                continue
        ok, text, secs = setup_ai.prove_it_answers(tag)
        if not ok:
            say(f"  {tag}: did not answer ({text or 'empty reply'})"); continue
        tps = measure_tps(setup_ai, tag)
        say(f"  {tag}: answers, {tps:.1f} tokens/second" if tps else f"  {tag}: answers (speed not measurable)")
        measured.append((tag, tps or 0.0))
        if tps and tps >= MIN_LLM_TOKENS_PER_SECOND:
            break
        if tps:
            say(f"  {tag} is too slow for a live conversation on this computer ({tps:.1f} < {MIN_LLM_TOKENS_PER_SECOND:.0f} tokens/second): trying a smaller one...")
    return measured


def measure_tps(setup_ai, tag):
    """Real generation speed: Ollama reports how many tokens it produced and how long that took (loading time excluded)."""
    try:
        out = setup_ai.api("/api/generate", {"model": tag, **({"think": False} if tag.startswith("qwen3") else {}), "prompt": "Write two calm sentences about rain on a window.", "stream": False,
                                             "keep_alive": "1h", "options": {"num_predict": 32, "temperature": 0.3}}, timeout=300)
        n, d = out.get("eval_count") or 0, (out.get("eval_duration") or 0) / 1e9
        if n and d:
            return n / d
    except Exception:                                               # noqa: BLE001
        pass
    return None


def step_verify(ready_llm_tag):
    """Everything the live conversation depends on, by actually running it. Returns (ok, details)."""
    if ready_llm_tag:
        os.environ["MINDSENCE_LLM_MODEL"] = ready_llm_tag if ":" in ready_llm_tag else os.environ.get("MINDSENCE_LLM_MODEL", "")
    import app as backend
    result = backend.run_readiness_checks(deep=True)
    for name in ("tts", "voice", "turns", "multilingual_asr", "sentiment", "llm", "fish"):
        if name == "fish" and "fish" not in result:
            continue
        r = result.get(name) or {}
        say(f"  {name:17s} {'OK' if r.get('ok') else 'FAILED'}  {_brief(r)}")
    return backend.readiness_ok(result) and bool(result.get("multilingual_asr", {}).get("ok")), result


def _brief(r):
    for k in ("heard", "reply", "note", "error"):
        if r.get(k):
            return f"({str(r[k])[:100]})"
    if r.get("results"):
        return "(" + ", ".join(f"{x['lang']}:{x['got']}" for x in r["results"]) + ")"
    return ""


def main(argv=None):
    from local_settings import load_dotenv_file
    load_dotenv_file(os.path.join(ROOT, ".env"))
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="only report; change and download nothing")
    args = ap.parse_args(argv)
    say("Mindsence setup and checks")
    say("--------------------------")
    ready = model_store.read_ready()
    only = args.check
    t0 = time.time()

    from concurrent.futures import ThreadPoolExecutor

    say("1/5  This computer"); hw = step_hardware()
    say("2/5  Downloading speech models & checking language model in parallel")

    def _ensure_model(key, attempts=3):
        if model_store.is_present(key):
            say(f"  {key}: ready")
            return True
        if only:
            say(f"  {key}: MISSING")
            return False
        say(f"  {key}: downloading ({model_store.MODELS[key]['mb']} MB)...")
        ok = bool(retry(key, lambda k=key: model_store.ensure(k), attempts=attempts))
        if ok:
            say(f"  {key}: ready")
        return ok

    def _setup_search():
        import web_search
        if not only and not web_search.executable():
            try:
                web_search.setup()
            except Exception:
                say("  Obscura unavailable. Search will use direct RSS.")

    with ThreadPoolExecutor(max_workers=5) as pool:
        f_vad = pool.submit(_ensure_model, "silero-vad", 4)
        f_sv = pool.submit(_ensure_model, "sensevoice", 4)
        f_hi = pool.submit(_ensure_model, "indic-hi", 2)
        f_kn = pool.submit(_ensure_model, "indic-kn", 2)
        f_search = pool.submit(_setup_search)
        say("3/5  Language model")
        llm, tps, mode = step_llm(hw, ready, only)
        vad_ok, sv_ok = f_vad.result(), f_sv.result()
        hi_ok, kn_ok = f_hi.result(), f_kn.result()
        f_search.result()

    if not (vad_ok and sv_ok):
        say("\nNOT READY: the speech models are incomplete."); return 1
    if not llm:
        say("\nNOT READY: no language model is answering."); return 1

    say("4/5  Local speech recognition (Parakeet English upgrade will download in background after launch)")
    asr, rtf = "indicconformer", None
    if not (hi_ok and kn_ok):
        say("  IndicConformer unavailable. Checking Whisper as a backup.")
        asr, rtf = step_whisper(hw, ready, only)
    if not asr:
        say("\nNOT READY: no Whisper model could be checked."); return 1
    if asr.startswith("whisper-"):
        os.environ["MINDSENCE_WHISPER"] = asr
    if mode == "local":
        os.environ["MINDSENCE_LLM_MODEL"] = llm
    say("5/5  Real checks (speaking, listening, voice emotion, turn-taking, sentiment, language model)")
    ok, details = step_verify(llm if mode == "local" else None)
    if not ok:
        say("\nNOT READY: at least one check failed (see above)."); return 1
    if not only:
        os.makedirs(model_store.MODELS_DIR, exist_ok=True)
        with open(model_store.ready_path(), "w", encoding="utf-8") as f:
            json.dump({"version": READY_VERSION, "checked_at": time.time(), "llm": llm if mode == "local" else None, "llm_mode": mode,
                       "llm_label": llm, "llm_tokens_per_second": round(tps, 1) if tps else None, "asr": asr,
                       "asr_realtime_factor": round(rtf, 2) if rtf else None,
                       "hardware": {"cores": hw["cores"], "ram_gb": round(hw["ram_gb"] or 0, 1), "gpu": hw["gpu"], "apple_silicon": hw["apple_silicon"]}}, f, indent=2)
    say(f"\nREADY ({time.time() - t0:.0f} s). Language model: {llm}" + (f" at {tps:.1f} tokens/second" if tps else "") + f"; speech recognition: {asr}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
