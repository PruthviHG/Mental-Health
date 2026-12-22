"""Local routing for the English microphone. One language is chosen per utterance."""
import threading
import numpy as np
import model_store

RATE = 16000
WINDOW = 4 * RATE


def _filters():
    # Whisper uses 80 area-normalized Slaney triangles on a 400-point FFT.
    log_step = np.log(6.4) / 27
    mel = np.linspace(0, 15 + np.log(8) / log_step, 82)
    hz = np.where(mel < 15, mel * (200 / 3), 1000 * np.exp(log_step * (mel - 15)))
    freq = np.arange(201) * (RATE / 400)
    lower, peak, upper = hz[:-2, None], hz[1:-1, None], hz[2:, None]
    triangles = np.maximum(0, np.minimum((freq - lower) / (peak - lower), (upper - freq) / (upper - peak)))
    return (triangles * (2 / (upper - lower))).astype(np.float32)


class SpokenLanguage:
    """altslate/indic-spoken-lid-small, pinned in model_store. No network access during recognition."""
    def __init__(self):
        import onnxruntime as ort
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        opts.inter_op_num_threads = 1
        self.session = ort.InferenceSession(model_store.path("spoken-lid", "model-int8.onnx"),
                                           sess_options=opts, providers=["CPUExecutionProvider"])
        self.verifier = None
        self.lock = threading.Lock()
        self.filters = _filters()
        self.window = np.hanning(401)[:-1].astype(np.float32)

    def scores(self, wav):
        x = np.asarray(wav[:WINDOW], dtype=np.float32)
        count = max(1, len(x) // 320)
        x = np.pad(x, (0, WINDOW - len(x)))
        frames = np.lib.stride_tricks.sliding_window_view(np.pad(x, 200, mode="reflect"), 400)[::160][:400]
        power = np.square(np.abs(np.fft.rfft(frames * self.window))).astype(np.float32)
        mel = np.log10(np.maximum(self.filters @ power.T, 1e-10))
        features = (np.maximum(mel, mel.max() - 8) + 4) / 4
        logits = self.session.run(None, {"input_features": features[None].astype(np.float32),
                                         "n_frames": np.array([count], dtype=np.int64)})[0][0]
        # Only the three installed languages can be selected.
        logits = logits[[13, 0, 5]]
        weights = np.exp(logits - logits.max())
        return dict(zip(("en", "hi", "kn"), (weights / weights.sum()).tolist()))

    def verify(self, wav):
        # Reuse a local Whisper model only on ambiguous speech. No additional download.
        import sherpa_onnx
        from voice_engine import _native_path
        key = next((k for k in ("whisper-base", "whisper-tiny") if model_store.is_present(k)), None)
        if not key:
            return None
        with self.lock:
            if self.verifier is None:
                def part(name):
                    return _native_path(model_store.path(key, key.split("-")[1] + "-" + name + ".int8.onnx"))
                cfg = sherpa_onnx.SpokenLanguageIdentificationWhisperConfig(encoder=part("encoder"), decoder=part("decoder"))
                self.verifier = sherpa_onnx.SpokenLanguageIdentification(
                    sherpa_onnx.SpokenLanguageIdentificationConfig(whisper=cfg, num_threads=4))
            stream = self.verifier.create_stream()
            stream.accept_waveform(RATE, np.asarray(wav[:RATE * 8], dtype=np.float32))
            return self.verifier.compute(stream)

    def identify(self, wav):
        # Normalize only the detector input. Preserve the original volume for prosody.
        peak = float(np.max(np.abs(wav[:WINDOW]), initial=0))
        if 0 < peak < 0.12:
            wav = np.asarray(wav, dtype=np.float32) * min(32, 0.5 / peak)
        scores = self.scores(wav)
        best = max(scores, key=scores.get)
        if scores[best] >= 0.83:
            return best
        try:
            second = self.verify(wav)
            if second in scores:
                return second
        except (RuntimeError, ValueError, ImportError, OSError):
            pass
        # A different window can help with a lead-in or a trailing pause.
        if len(wav) > RATE * 2:
            opening = self.scores(wav[:RATE * 3 // 2])
            return max(scores, key=lambda lang: scores[lang] + opening[lang])
        return best
