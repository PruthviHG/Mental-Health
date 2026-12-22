"""Text sentiment analysis for typed (or transcribed) messages.

What this is, in one sentence: a quick, uncertain *estimate* of whether a piece of text reads as positive,
negative or neutral -- not a mental-health assessment, not a diagnosis, and not proof of how the person
who wrote it actually feels. Treat the result the way you'd treat a guess from a thermometer with a wide
error bar: useful as a rough signal, never as a verdict.

How it works (see README.md "Text sentiment"):
  - English: VADER (https://github.com/cjhutto/vaderSentiment), a lexicon method built and validated for short,
    informal English text. Runs in well under a millisecond, needs no download, never phones home. Its score
    gives a real, graded confidence.
  - Every other language: the same language model that powers the chat reads the message and answers with one
    word (positive / neutral / negative). A language model gives no calibrated probability, so those results carry
    a fixed, moderate confidence (LLM_CONFIDENCE) and are labelled with model "llm-classifier" -- never presented
    as more certain than they are.
  - Installed by run.bat with everything else and checked by a real inference at startup (selftest()). If a check
    fails the server says so on /health; it is never quietly switched off.
  - Deliberately distinct from speech-emotion recognition (voice_emotion.py): this module only ever looks at
    TEXT (what was typed, or what speech-to-text transcribed). It knows nothing about tone of voice, pitch,
    or prosody. Never conflate the two in logs, API responses, or UI copy.
  - Never consulted by the crisis-safety flow. Crisis detection (js/chat/safety.js) runs entirely client-side,
    on a separate pattern-matching path, before a message is ever sent here, and nothing in this module can
    suppress or alter that flow. See tests/test_crisis_independence.py.
"""
import importlib.util
import re

MODEL_ID = "vader-lexicon-3.3.2"
LLM_MODEL_ID = "llm-classifier"
LLM_CONFIDENCE = 0.6                  # fixed: a language model's one-word answer comes with no calibrated probability

# VADER was validated on English social-media/review text only. Other languages go to the language model (see above).
SUPPORTED_LANGS = {"en"}
_llm_classifier = None                # callable(text, lang) -> "positive" | "neutral" | "negative" | None, set by app.py


def set_llm_classifier(fn):
    global _llm_classifier
    _llm_classifier = fn


# Below this |compound| score VADER itself is, in effect, shrugging -- treat that as an uncertain read rather
# than forcing it into "neutral" (which should mean "actually read as even/balanced", not "model wasn't sure").
_CONFIDENT_THRESHOLD = 0.2
# Above this, pos/neg wording was present even though it cancelled out to a small compound score: that is a
# mixed message ("good news but I'm still worried"), not a flatly neutral one.
_MIXED_SIGNAL_THRESHOLD = 0.15

_analyzer = None
_analyzer_error = None


def sentiment_available():
    """True if the optional dependency is installed (requirements-sentiment.txt). Cheap: no import, no load."""
    return importlib.util.find_spec("vaderSentiment") is not None


def _get_analyzer():
    """Import and build the analyzer once, on first real use. Never called at startup or import time."""
    global _analyzer, _analyzer_error
    if _analyzer is None and _analyzer_error is None:
        try:
            from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer
            _analyzer = SentimentIntensityAnalyzer()
        except Exception as exc:                          # pragma: no cover - exercised via monkeypatch in tests
            _analyzer_error = str(exc)
    return _analyzer


def _lang_base(lang):
    return re.split(r"[-_]", (lang or "en").strip().lower())[0] or "en"


def _classify(scores):
    """Map VADER's four scores to one label + a 0-1 confidence. See module docstring for the thresholds' intent."""
    compound = scores["compound"]
    confidence = min(1.0, abs(compound))
    if confidence < _CONFIDENT_THRESHOLD:
        mixed = max(scores["pos"], scores["neg"]) > _MIXED_SIGNAL_THRESHOLD
        return ("uncertain" if mixed else "neutral"), round(confidence, 3)
    return ("positive" if compound > 0 else "negative"), round(confidence, 3)


def _result(label, confidence, status, lang):
    return {"label": label, "confidence": confidence, "model": MODEL_ID, "status": status, "lang": lang}


def analyze_text_sentiment(text, lang=None):
    """Best-effort sentiment estimate for `text`. Never raises -- any failure comes back as a clearly-marked,
    uncertain, non-fatal result so a caller can always safely ignore it and keep the conversation going.

    Returns a dict: {label, confidence, model, status, lang}.
      label:  "positive" | "neutral" | "negative" | "uncertain"
      status: "ok" | "unavailable" (dependency not installed) | "unsupported" (language) | "error" | "empty"
    """
    base = _lang_base(lang)
    text = (text or "").strip()
    if not text:
        return _result("uncertain", 0.0, "empty", base)
    if base not in SUPPORTED_LANGS:
        return _classify_with_llm(text, base)
    if not sentiment_available():
        return _result("uncertain", 0.0, "unavailable", base)

    analyzer = _get_analyzer()
    if analyzer is None:
        return _result("uncertain", 0.0, "error", base)

    try:
        scores = analyzer.polarity_scores(text[:4000])     # a bound, not a meaningful truncation of normal chat text
    except Exception:
        return _result("uncertain", 0.0, "error", base)

    label, confidence = _classify(scores)
    return _result(label, confidence, "ok", base)


_WORDS = {"positive": "positive", "negative": "negative", "neutral": "neutral", "mixed": "uncertain"}


def parse_llm_label(raw):
    """The first of positive / negative / neutral / mixed found in the model's answer, or None."""
    m = re.search(r"\b(positive|negative|neutral|mixed)\b", (raw or "").lower())
    return _WORDS[m.group(1)] if m else None


def _classify_with_llm(text, base):
    if _llm_classifier is None:
        return _result("uncertain", 0.0, "unavailable", base)
    try:
        label = _llm_classifier(text[:1500], base)
    except Exception:
        return _result("uncertain", 0.0, "error", base)
    if label not in ("positive", "neutral", "negative", "uncertain"):
        return _result("uncertain", 0.0, "error", base)
    out = _result(label, LLM_CONFIDENCE if label != "uncertain" else 0.0, "ok", base)
    out["model"] = LLM_MODEL_ID
    return out


# Real inference checks, used by the setup step and at server start. (text, language, expected label)
SELFTEST_CASES = (("I love this, it makes me so happy", "en", "positive"),
                  ("I hate this, everything is awful", "en", "negative"),
                  ("मैं बहुत उदास और अकेला हूँ", "hi", "negative"),
                  ("ನನಗೆ ತುಂಬಾ ದುಃಖವಾಗಿದೆ", "kn", "negative"))


def selftest(include_llm=True):
    """Run the checks for real. Returns {"ok": bool, "results": [...]}. The non-English check needs the language model."""
    results = []
    for text, lang, want in SELFTEST_CASES:
        if lang != "en" and not include_llm:
            continue
        r = analyze_text_sentiment(text, lang)
        results.append({"lang": lang, "expected": want, "got": r["label"], "status": r["status"], "model": r["model"],
                        "ok": r["status"] == "ok" and r["label"] == want})
    return {"ok": all(x["ok"] for x in results) and bool(results), "results": results}
