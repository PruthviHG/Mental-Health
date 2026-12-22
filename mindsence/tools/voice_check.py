"""Listen before you decide: makes one calm sample sentence per language with the Fish Audio voice, plus a page to play them.

    python tools/voice_check.py            # needs FISH_API_KEY in .env
    -> voice_samples/index.html            # open it, play each language, and set MINDSENCE_FISH_LANGS to the ones you want
                                           #    enabled (a language not listed there still gets no voice -- Fish Audio is
                                           #    the only engine; there is no other voice to fall back to)
"""
import html
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from local_settings import load_dotenv_file
load_dotenv_file(os.path.join(ROOT, ".env"))
import fish_voice

SAMPLES = {
    "en": "I'm here with you. What happened just before you started feeling this way?",
    "hi": "मैं यहीं हूँ, आपके साथ। और बताना चाहेंगे, या बस एक पल साँस लें?",
    "kn": "ನಾನು ಇಲ್ಲೇ ಇದ್ದೇನೆ, ನಿಮ್ಮ ಜೊತೆ. ಇನ್ನಷ್ಟು ಹೇಳುತ್ತೀರಾ, ಅಥವಾ ಒಂದು ಕ್ಷಣ ಉಸಿರಾಡೋಣವೇ?",
}


def main():
    out = os.path.join(ROOT, "voice_samples")
    os.makedirs(out, exist_ok=True)
    rows = []
    for lang, text in SAMPLES.items():
        path = os.path.join(out, "%s_fish.mp3" % lang)
        try:
            if not fish_voice.api_key():
                raise RuntimeError("no FISH_API_KEY")
            audio = fish_voice.synthesize(text, lang)
            with open(path, "wb") as f:
                f.write(audio)
            cell = '<audio controls preload="none" src="%s_fish.mp3"></audio>' % lang
        except Exception as e:
            cell = "<small>not made: %s</small>" % html.escape(str(e))
        rows.append("<tr><th>%s</th><td lang='%s'>%s</td><td>%s</td></tr>" % (lang, lang, html.escape(text), cell))
    page = ("<!doctype html><meta charset=utf-8><title>Voice check</title><style>body{font:15px system-ui;margin:24px}td,th{padding:8px;border-bottom:1px solid #ddd;vertical-align:middle}"
            "</style><h1>Voice check</h1><p>Fish Audio is used for the languages listed in MINDSENCE_FISH_LANGS (now: %s); add a language there to enable it.</p>"
            "<table><tr><th>lang</th><th>sample</th><th>Fish Audio</th></tr>%s</table>") % (", ".join(sorted(fish_voice.enabled_langs())), "".join(rows))
    with open(os.path.join(out, "index.html"), "w", encoding="utf-8") as f:
        f.write(page)
    print("Open", os.path.join(out, "index.html"))


if __name__ == "__main__":
    main()
