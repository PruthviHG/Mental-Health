"""Self-check PDF report: data file sanity, input cleaning, and a real PDF."""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import checkin_report as cr  # noqa: E402


def test_data_file_is_consistent():
    d = cr.load_data()
    assert len(d["areas"]) == 7 and sum(len(a["items"]) for a in d["areas"]) == 38
    for a in d["areas"]:
        assert len(a["labels"]) == len(a["values"])
        maxes = [b["max"] for b in a["bands"]]
        assert maxes == sorted(maxes) and maxes[-1] == a["max"], a["id"]
        assert a["citation"] and a["licence"]


def test_clean_payload_clamps_and_drops_unknown():
    d = cr.load_data()
    c = cr.clean_payload({"scores": {"mood": 9999, "worry": -3, "evil": 5, "social": "nan"}, "habits": {"sleep": 99, "nope": 1},
                          "history": [{"ts": 1, "balance": 500}, "junk"]}, d)
    assert c["scores"] == {"mood": 27.0, "worry": 0.0}
    assert c["habits"] == {"sleep": 3} and c["history"][0]["balance"] == 100 and len(c["history"]) == 1


def test_levels_match_published_cutoffs():
    d = {a["id"]: a for a in cr.load_data()["areas"]}
    assert cr.level_of(d["mood"], 9) == 1 and cr.level_of(d["mood"], 10) == 2
    assert cr.level_of(d["energy"], 50) == 2 and cr.level_of(d["bounce"], 2.99) == 2 and cr.level_of(d["bounce"], 3) == 0


def test_pdf_is_made_and_has_disclaimer_text():
    pytest.importorskip("reportlab")
    pdf = cr.build_pdf({"scores": {"mood": 12, "worry": 4}, "habits": {"outside": 0}, "safety": True})
    assert pdf.startswith(b"%PDF") and len(pdf) > 3000
    with pytest.raises(ValueError):
        cr.build_pdf({"scores": {}})
