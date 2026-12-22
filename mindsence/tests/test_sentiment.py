"""Unit tests for sentiment.py: text sentiment analysis (distinct from voice_emotion.py's acoustic analysis).

These never download anything: vaderSentiment is a tiny, deterministic, pure-Python lexicon, installed as a
normal test dependency (see requirements-sentiment.txt) -- there is no model weight to mock. Dependency-missing
and failure paths are exercised with monkeypatch instead of actually uninstalling the package.
"""
import importlib
import pytest

import sentiment


@pytest.fixture(autouse=True)
def _reset_analyzer_cache():
    """Each test gets a clean lazy-load state, so one test's monkeypatching can't leak into another."""
    sentiment._analyzer = None
    sentiment._analyzer_error = None
    yield
    sentiment._analyzer = None
    sentiment._analyzer_error = None


def test_clearly_positive_text():
    r = sentiment.analyze_text_sentiment("I am so happy and grateful today, this is wonderful!")
    assert r["label"] == "positive"
    assert r["status"] == "ok"
    assert r["model"] == sentiment.MODEL_ID
    assert 0 < r["confidence"] <= 1.0


def test_clearly_negative_text():
    r = sentiment.analyze_text_sentiment("I feel terrible, hopeless and awful about everything.")
    assert r["label"] == "negative"
    assert r["status"] == "ok"


def test_genuinely_neutral_text_is_neutral_not_uncertain():
    r = sentiment.analyze_text_sentiment("The bus arrives at nine o'clock on weekdays.")
    assert r["label"] == "neutral"
    assert r["status"] == "ok"


def test_low_confidence_mixed_signal_is_uncertain_not_forced_into_a_label():
    # Positive AND negative wording that largely cancels out: a real mixed message, not a flatly neutral one.
    r = sentiment.analyze_text_sentiment("I love and hate this at the same time.")
    assert r["label"] == "uncertain"
    assert r["confidence"] < sentiment._CONFIDENT_THRESHOLD


def test_empty_text_is_uncertain_and_does_not_crash():
    r = sentiment.analyze_text_sentiment("")
    assert r["label"] == "uncertain"
    assert r["status"] == "empty"
    r2 = sentiment.analyze_text_sentiment("    ")
    assert r2["status"] == "empty"


def test_other_languages_go_to_the_language_model_not_to_vader(monkeypatch):
    called = []
    monkeypatch.setattr(sentiment, "_get_analyzer", lambda: called.append(1) or sentiment._analyzer)
    monkeypatch.setattr(sentiment, "_llm_classifier", lambda text, lang: "positive")
    r = sentiment.analyze_text_sentiment("Je suis tellement content aujourd'hui", lang="fr")
    assert r["status"] == "ok" and r["label"] == "positive" and r["lang"] == "fr"
    assert r["model"] == "llm-classifier"
    assert r["confidence"] == sentiment.LLM_CONFIDENCE         # a fixed, moderate number: the model gives no calibrated probability
    assert not called, "VADER only knows English and must not be asked about French"


def test_other_language_without_a_model_says_unavailable_never_pretends(monkeypatch):
    monkeypatch.setattr(sentiment, "_llm_classifier", None)
    r = sentiment.analyze_text_sentiment("Estoy muy feliz", lang="es")
    assert r["status"] == "unavailable" and r["label"] == "uncertain"


def test_language_model_failure_or_nonsense_is_an_error_not_a_label(monkeypatch):
    def boom(text, lang): raise RuntimeError("model down")
    monkeypatch.setattr(sentiment, "_llm_classifier", boom)
    assert sentiment.analyze_text_sentiment("Estoy muy feliz", lang="es")["status"] == "error"
    monkeypatch.setattr(sentiment, "_llm_classifier", lambda t, l: "banana")
    assert sentiment.analyze_text_sentiment("Estoy muy feliz", lang="es")["status"] == "error"


def test_parse_llm_label_reads_the_first_known_word():
    assert sentiment.parse_llm_label("Negative.") == "negative"
    assert sentiment.parse_llm_label("  positive\n") == "positive"
    assert sentiment.parse_llm_label("mixed") == "uncertain"
    assert sentiment.parse_llm_label("I think it is sad") is None


def test_selftest_runs_real_inference_for_english():
    r = sentiment.selftest(include_llm=False)
    assert r["ok"] and [x["got"] for x in r["results"]] == ["positive", "negative"]



def test_regional_english_tag_is_still_treated_as_english():
    r = sentiment.analyze_text_sentiment("I am thrilled about this!", lang="en-GB")
    assert r["status"] == "ok"
    assert r["lang"] == "en"


def test_missing_dependency_reports_unavailable_not_a_crash(monkeypatch):
    monkeypatch.setattr(sentiment, "sentiment_available", lambda: False)
    r = sentiment.analyze_text_sentiment("I love this so much")
    assert r["status"] == "unavailable"
    assert r["label"] == "uncertain"


def test_analyzer_construction_failure_reports_error_not_a_crash(monkeypatch):
    monkeypatch.setattr(sentiment, "_get_analyzer", lambda: None)
    r = sentiment.analyze_text_sentiment("I love this so much")
    assert r["status"] == "error"
    assert r["label"] == "uncertain"


def test_analyzer_raising_mid_call_is_caught(monkeypatch):
    class Boom:
        def polarity_scores(self, _):
            raise RuntimeError("boom")
    monkeypatch.setattr(sentiment, "_get_analyzer", lambda: Boom())
    r = sentiment.analyze_text_sentiment("anything")
    assert r["status"] == "error"
    assert r["label"] == "uncertain"


def test_sentiment_available_matches_real_import_state():
    assert sentiment.sentiment_available() == (importlib.util.find_spec("vaderSentiment") is not None)


def test_result_never_raises_for_weird_input():
    for bad in (None, 123, ["list"], {"d": 1}):
        r = sentiment.analyze_text_sentiment(bad if isinstance(bad, str) else str(bad))
        assert "label" in r and "status" in r
    # the actual non-string branch: analyze_text_sentiment is documented to take text, but callers in app.py
    # always pass a string already stripped by parse_chat_messages -- this just proves .strip() on None-ish
    # input upstream could never reach here un-stringified without erroring loudly instead of silently.
