#!/usr/bin/env python3
"""Reproducible benchmark for sentiment.py (text sentiment). No network access, no model download -- VADER
is pure-Python and bundled lexicon data, so this runs the same way in CI as on a laptop.

Reports, honestly:
  - per-class precision/recall and macro-F1 (not just accuracy) on tools/sentiment_bench_data.py
  - "uncertain" rate (how often the system declines to pick positive/negative/neutral)
  - real measured inference latency (warm-up, then timed, on THIS machine -- not a general claim)

Usage:
    python3 tools/benchmark_sentiment.py [--json out.json]

This is a dev/benchmark tool, not part of the test suite: it is not run by pytest (see the module docstring
in tools/sentiment_bench_data.py for why -- small, hand-labelled, illustrative, not research-grade).
"""
import argparse
import json
import os
import statistics
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sentiment  # noqa: E402
from sentiment_bench_data import ROWS  # noqa: E402

LABELS = ("positive", "negative", "neutral")


def classify_all():
    return [(text, gold, sentiment.analyze_text_sentiment(text, "en")) for text, gold in ROWS]


def prf_per_class(results):
    """Precision/recall/F1 per class, scoring 'uncertain' as a miss against the gold label (see module docstring
    in sentiment_bench_data.py: a system that is allowed to decline should not get credit for declining)."""
    out = {}
    for label in LABELS:
        tp = sum(1 for _, gold, r in results if gold == label and r["label"] == label)
        fp = sum(1 for _, gold, r in results if gold != label and r["label"] == label)
        fn = sum(1 for _, gold, r in results if gold == label and r["label"] != label)
        precision = tp / (tp + fp) if (tp + fp) else 0.0
        recall = tp / (tp + fn) if (tp + fn) else 0.0
        f1 = 2 * precision * recall / (precision + recall) if (precision + recall) else 0.0
        out[label] = {"precision": round(precision, 3), "recall": round(recall, 3), "f1": round(f1, 3),
                      "support": sum(1 for _, gold, _ in results if gold == label)}
    return out


def bench_latency(reps=500):
    texts = [t for t, _ in ROWS]
    for t in texts[:20]:                                   # warm-up: first call builds the analyzer
        sentiment.analyze_text_sentiment(t, "en")
    samples = []
    for _ in range(reps):
        t = texts[_ % len(texts)]
        t0 = time.perf_counter()
        sentiment.analyze_text_sentiment(t, "en")
        samples.append((time.perf_counter() - t0) * 1000)   # ms
    samples.sort()
    return {
        "mean_ms": round(statistics.mean(samples), 4),
        "median_ms": round(statistics.median(samples), 4),
        "p95_ms": round(samples[int(len(samples) * 0.95)], 4),
        "n": reps,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", help="also write results to this file")
    args = ap.parse_args()

    if not sentiment.sentiment_available():
        print("vaderSentiment is not installed (pip install -r requirements-sentiment.txt) -- cannot benchmark.")
        sys.exit(1)

    results = classify_all()
    per_class = prf_per_class(results)
    macro_f1 = round(statistics.mean(v["f1"] for v in per_class.values()), 3)
    n_uncertain = sum(1 for _, _, r in results if r["label"] == "uncertain")
    accuracy = round(sum(1 for _, gold, r in results if r["label"] == gold) / len(results), 3)
    latency = bench_latency()

    out = {
        "generated": time.strftime("%Y-%m-%d"),
        "model": sentiment.MODEL_ID,
        "dataset": {"file": "tools/sentiment_bench_data.py", "n": len(ROWS), "language": "en",
                    "note": "hand-labelled, small, illustrative -- see module docstring"},
        "accuracy": accuracy,
        "macro_f1": macro_f1,
        "per_class": per_class,
        "uncertain_rate": round(n_uncertain / len(results), 3),
        "latency": latency,
    }
    print(json.dumps(out, indent=1))
    if args.json:
        with open(args.json, "w") as f:
            json.dump(out, f, indent=1)
        print(f"\nwrote {args.json}")


if __name__ == "__main__":
    main()
