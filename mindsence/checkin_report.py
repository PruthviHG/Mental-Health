"""PDF report for the Mindsence self-check.

Stateless on purpose: the scores arrive in the request, the PDF goes back in the response, and nothing is stored on the server.
Everything the report says about the scales (names, citations, licences, cut-offs, tips) comes from assets/data/checkin.json,
the same file the web page uses, so the page and the PDF can never disagree. Scores are re-checked here (clamped to each
scale's range, levels and percentages recomputed) and never trusted as sent.
"""
import io
import json
import os
import secrets
from datetime import datetime, timezone
from xml.sax.saxutils import escape

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_PATH = os.path.join(ROOT, "assets", "data", "checkin.json")


def load_data():
    with open(DATA_PATH, encoding="utf-8") as f:
        return json.load(f)


# ---- scoring helpers (same rules as js/features/checkin.js) ----
def level_of(area, score):
    for b in area["bands"]:
        if score <= b["max"]:
            return b["level"]
    return area["bands"][-1]["level"]


def attention_pct(area, score):
    p = (score - area["min"]) / (area["max"] - area["min"])
    p = max(0.0, min(1.0, p))
    if area["polarity"] == "wellbeing":
        p = 1 - p
    return round(p * 100)


def _num(v, lo, hi):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    if v != v:  # NaN
        return None
    return max(lo, min(hi, v))


def clean_payload(payload, data):
    """Keep only what we recognise, inside each scale's range. Returns a plain dict."""
    payload = payload if isinstance(payload, dict) else {}
    areas = {a["id"]: a for a in data["areas"]}
    scores = {}
    for k, v in (payload.get("scores") or {}).items() if isinstance(payload.get("scores"), dict) else []:
        if k in areas:
            n = _num(v, areas[k]["min"], areas[k]["max"])
            if n is not None:
                scores[k] = round(n, 2)
    habits = {}
    hdefs = {h["id"]: h for h in data["habits"]}
    for k, v in (payload.get("habits") or {}).items() if isinstance(payload.get("habits"), dict) else []:
        if k in hdefs:
            n = _num(v, 0, len(hdefs[k]["options"]) - 1)
            if n is not None:
                habits[k] = int(n)
    history = []
    raw_hist = payload.get("history")
    for e in (raw_hist if isinstance(raw_hist, list) else [])[-200:]:
        if isinstance(e, dict):
            ts, bal = _num(e.get("ts"), 0, 4102444800000), _num(e.get("balance"), 0, 100)
            if ts is not None and bal is not None:
                history.append({"ts": int(ts), "balance": int(round(bal))})
    avg = {}
    for k, v in (payload.get("avgScores") or {}).items() if isinstance(payload.get("avgScores"), dict) else []:
        if k in areas:
            n = _num(v, areas[k]["min"], areas[k]["max"])
            if n is not None:
                avg[k] = round(n, 2)
    ts = _num(payload.get("ts"), 0, 4102444800000)
    return {"scores": scores, "habits": habits, "history": history, "avg": avg, "safety": bool(payload.get("safety")),
            "ts": int(ts) if ts is not None else None}


def balance_of(data, scores):
    areas = {a["id"]: a for a in data["areas"]}
    pcts = [attention_pct(areas[k], v) for k, v in scores.items()]
    return round(100 - sum(pcts) / len(pcts)) if pcts else 0


def build_pdf(payload):
    """Returns the PDF as bytes. Raises ImportError if reportlab is not installed, ValueError if there is nothing to report."""
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_LEFT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    data = load_data()
    c = clean_payload(payload, data)
    if not c["scores"]:
        raise ValueError("no scores")
    areas = [a for a in data["areas"] if a["id"] in c["scores"]]
    now = datetime.now(timezone.utc)
    taken = datetime.fromtimestamp(c["ts"] / 1000, timezone.utc) if c["ts"] else now
    report_id = "MS-" + now.strftime("%Y%m%d") + "-" + secrets.token_hex(3).upper()
    balance = balance_of(data, c["scores"])

    ink, cyan, soft = colors.HexColor("#111827"), colors.HexColor("#0e7490"), colors.HexColor("#f1f5f9")
    lv_col = [colors.HexColor("#15803d"), colors.HexColor("#b45309"), colors.HexColor("#be123c")]
    ss = getSampleStyleSheet()
    base = ParagraphStyle("base", parent=ss["Normal"], fontName="Helvetica", fontSize=9.5, leading=13.5, textColor=ink, alignment=TA_LEFT)
    small = ParagraphStyle("small", parent=base, fontSize=8, leading=11, textColor=colors.HexColor("#475569"))
    h1 = ParagraphStyle("h1", parent=base, fontName="Helvetica-Bold", fontSize=20, leading=24, textColor=cyan)
    h2 = ParagraphStyle("h2", parent=base, fontName="Helvetica-Bold", fontSize=12.5, leading=16, textColor=cyan, spaceBefore=12, spaceAfter=5, keepWithNext=1)
    h3 = ParagraphStyle("h3", parent=base, fontName="Helvetica-Bold", fontSize=10, leading=13, spaceBefore=6, keepWithNext=1)
    bullet = ParagraphStyle("bullet", parent=base, leftIndent=12, bulletIndent=2, spaceAfter=2)
    P = lambda t, s=base: Paragraph(t, s)
    E = escape

    story = [P("Mindsence Self-Check Report", h1), P("A private wellbeing check-in based on published screening questionnaires", small), Spacer(1, 6)]
    meta = Table([[P("<b>Report ID</b>", small), P(report_id, small), P("<b>Check taken</b>", small), P(taken.strftime("%d %b %Y, %H:%M UTC"), small)],
                  [P("<b>Report created</b>", small), P(now.strftime("%d %b %Y, %H:%M UTC"), small), P("<b>Areas checked</b>", small), P(str(len(areas)), small)]],
                 colWidths=[28 * mm, 52 * mm, 28 * mm, 52 * mm])
    meta.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), soft), ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))
    story += [meta, Spacer(1, 8)]

    # --- safety first ---
    if c["safety"]:
        box = Table([[P("<b>Please read first.</b> In this check-in you said you have had thoughts of being better off dead or of hurting yourself. "
                        "Those thoughts matter and you do not have to carry them alone. Please contact a crisis line, a doctor or someone you trust today. "
                        "If you are in danger, call your local emergency number now. Helplines are listed in the section 'Where to get help'.", base)]], colWidths=[160 * mm])
        box.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#fffbeb")), ("BOX", (0, 0), (-1, -1), 1, colors.HexColor("#f59e0b")), ("LEFTPADDING", (0, 0), (-1, -1), 8), ("RIGHTPADDING", (0, 0), (-1, -1), 8), ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
        story += [box, Spacer(1, 8)]

    # --- summary ---
    story.append(P("1. Summary", h2))
    hist = c["history"]
    avg_bal = round(sum(e["balance"] for e in hist) / len(hist)) if hist else None
    story.append(P(f"<b>Balance score: {balance} / 100</b> (higher is calmer). This is the average of how far each checked area is from its healthiest range, shown as 100 minus that distance.", base))
    if hist:
        story.append(P(f"Saved check-ins on the person's device: <b>{len(hist)}</b>. Average Balance score across them: <b>{avg_bal}</b>. "
                       f"Lowest: {min(e['balance'] for e in hist)}. Highest: {max(e['balance'] for e in hist)}.", base))
    notable = [a["title"] for a in areas if level_of(a, c["scores"][a["id"]]) == 2]
    some = [a["title"] for a in areas if level_of(a, c["scores"][a["id"]]) == 1]
    story.append(P("Areas worth talking to someone about: <b>%s</b>." % (E(", ".join(notable)) if notable else "none this time"), base))
    story.append(P("Areas worth some care: <b>%s</b>." % (E(", ".join(some)) if some else "none this time"), base))

    # --- notice ---
    story.append(P("2. Important notice", h2))
    for d in data["disclaimers"]:
        story.append(Paragraph(E(d), bullet, bulletText="•"))

    # --- results table ---
    story.append(P("3. Your results", h2))
    story.append(P("'Match' shows how strongly your answers point to an area, as a percentage of that scale's range. It is <b>not</b> the probability that you have a disorder.", small))
    story.append(Spacer(1, 4))
    rows = [[P("<b>Area</b>", small), P("<b>Scale</b>", small), P("<b>Score (range)</b>", small), P("<b>Match</b>", small), P("<b>Average*</b>", small), P("<b>Level</b>", small)]]
    styles = [("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")), ("BACKGROUND", (0, 0), (-1, 0), soft), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]
    for i, a in enumerate(areas, start=1):
        sc = c["scores"][a["id"]]
        lv = level_of(a, sc)
        av = c["avg"].get(a["id"])
        rows.append([P(E(a["title"]), small), P(E(a["instrument"].split(" (")[0]), small), P(f"{sc:g} ({a['min']} to {a['max']})", small), P(f"{attention_pct(a, sc)}%", small),
                     P(f"{av:g}" if av is not None else "-", small), P(E(data["levels"][lv]), small)])
        styles.append(("TEXTCOLOR", (5, i), (5, i), lv_col[lv]))
    t = Table(rows, colWidths=[36 * mm, 38 * mm, 28 * mm, 16 * mm, 18 * mm, 30 * mm], repeatRows=1)
    t.setStyle(TableStyle(styles))
    story += [t, P("*Average of your saved check-ins on your device, when more than one exists.", small)]

    # --- per-area meaning + advice ---
    story.append(P("4. What this means and what you can try", h2))
    for a in areas:
        sc = c["scores"][a["id"]]
        lv = level_of(a, sc)
        block = [P(f"{E(a['title'])} - <font color='{lv_col[lv].hexval().replace('0x', '#')}'>{E(data['levels'][lv])}</font>", h3), P(E(a["cutoffNote"]), small)]
        tips = a["tips"].get(str(lv), [])
        if lv == 0:
            block.append(P("Your answers fall in the steadier range for this area. Keep doing what helps.", base))
        for tip in tips:
            block.append(Paragraph(E(tip), bullet, bulletText="•"))
        story.append(KeepTogether(block))

    hdefs = {h["id"]: h for h in data["habits"]}
    if c["habits"]:
        story.append(P("5. Habit check (not a validated scale)", h2))
        story.append(P("These few questions are not a scientific scale. They only help choose practical tips.", small))
        flagged = [hdefs[k] for k, v in c["habits"].items() if v in hdefs[k]["flag"]]
        for k, v in c["habits"].items():
            story.append(P(f"{E(hdefs[k]['q'])} <b>{E(hdefs[k]['options'][v])}</b>", base))
        story.append(Spacer(1, 3))
        if flagged:
            story.append(P("Small things to try this week", h3))
            for h in flagged:
                story.append(Paragraph(E(h["tip"]), bullet, bulletText="•"))
        else:
            story.append(P("Your habits look balanced. Keep them up.", base))

    if len(hist) > 1:
        story.append(P("6. Your recent check-ins", h2))
        last = hist[-10:]
        rows = [[P("<b>Date</b>", small), P("<b>Balance score</b>", small)]] + [[P(datetime.fromtimestamp(e["ts"] / 1000, timezone.utc).strftime("%d %b %Y, %H:%M UTC"), small), P(str(e["balance"]), small)] for e in reversed(last)]
        ht = Table(rows, colWidths=[60 * mm, 40 * mm])
        ht.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")), ("BACKGROUND", (0, 0), (-1, 0), soft)]))
        story.append(ht)

    story.append(P("Where to get help", h2))
    story.append(P("If you are in danger or thinking about harming yourself, contact your local emergency number or a crisis line now. Numbers can change, so please verify them locally.", base))
    for hl in data["helplines"]:
        story.append(Paragraph(f"<b>{E(hl['region'])}</b>: {E(hl['name'])} - {E(hl['contact'])}", bullet, bulletText="•"))

    story.append(P("Instruments, sources and acknowledgements", h2))
    for a in areas:
        story.append(KeepTogether([P(f"<b>{E(a['instrument'])}</b>", base), P(E(a["citation"]), small), P(E(a["licence"]), small), Spacer(1, 4)]))
    story.append(P("Percentages, level names and the Balance score are calculated by Mindsence from your answers. Where a scale has no published cut-off, the bands are a Mindsence rough guide and are marked as such above.", small))

    story.append(P("Limits and privacy", h2))
    story.append(P("This report was created automatically by the Mindsence website at your request. It is not a medical record, a diagnosis, a clinical assessment or a certified document, and it carries no signature of any health professional. "
                   "Screening questionnaires can miss people and can flag people who are fine. A qualified professional looks at your whole situation. You may share this report with a doctor or counsellor if you wish.", base))
    story.append(P("Your answers and history are stored only on your own device. This report was generated for you and the server does not keep a copy.", base))

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(colors.HexColor("#64748b"))
        canvas.drawString(20 * mm, 10 * mm, f"Mindsence Self-Check Report  |  {report_id}  |  Not a medical diagnosis")
        canvas.drawRightString(A4[0] - 20 * mm, 10 * mm, f"Page {doc.page}")
        canvas.restoreState()

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=18 * mm, bottomMargin=18 * mm,
                            title="Mindsence Self-Check Report", author="Mindsence", subject="Self-check report (not a diagnosis)")
    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()
