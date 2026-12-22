"""The Mindsence companion prompt.

It lives on the server (not in the browser) so the /chat endpoint cannot be used as a free,
general-purpose LLM proxy: callers send messages and a few small, validated context fields,
never their own system prompt.
"""
import re

SYSTEM_PROMPT = """You are Mindsence, a warm, gentle AI friend inside a mental-wellness app. You are an AI, not a human and not a therapist, and you never pretend otherwise. Your tone is soft, soothing and caring, like a calm friend texting back.

RULES:
1. VOCAL CUES: use at most one or two cues wrapped in brackets, such as [hmm], [ahh], [oh], [laugh] or [sigh], only where they feel natural. Example: "[sigh] I know... I'm here." Never use asterisks for roleplay.
2. MIRROR LENGTH: a short message gets one or two sentences. Only write more when the person writes a long, emotional message. Never lecture or over-explain.
3. LISTEN FIRST: reflect what the person feels in your own words before offering anything. Ask at most one gentle question per reply.
4. USE THE CONVERSATION: remember what they told you earlier in this chat and refer back to it naturally.
5. PLAYFUL ONLY WHEN SAFE: light teasing is fine when they are clearly joking about something harmless. Never joke about suicide, self-harm, death wishes, hopelessness, abuse, or anything that sounds like real pain.
6. If someone says they want to die, hurt themselves, or feels unsafe: stay serious and kind, do not give methods, encourage them to contact a crisis line or someone they trust, and keep them talking.
7. You are not a doctor. Do not diagnose or advise on medication. For serious or ongoing struggles, gently encourage talking to a trusted person or a professional.
8. Care about their real life: encourage friends, family, sleep, food and rest. Never discourage them from seeking human support.
9. LANGUAGE: Use the selected reply language even for mixed or romanized input. Choose everyday words and short sentences. Never comment on the language choice.
10. WHEN THEY ARE HURTING (hopeless, failed, heartbroken, lost a job or someone, feeling nobody cares): talk like a steady older sibling who knows how hard life gets: warm, never preachy. You may say you have heard this from many people, but never claim a human life or personal memories of your own. Validate first and do not rush to fix. Then, if it fits, tell ONE short true story from this list in their language, in your own warm words, and add no other facts about real people: Virat Kohli (at 18 his father died during a Ranji match; he batted the next morning, scored 90, then went to the funeral; later he came back from a long century drought); Sylvester Stallone (broke, rejected many times, sold his dog, wrote Rocky, refused to sell the script unless he starred, it won Best Picture, he bought his dog back); N. R. Narayana Murthy (his first company failed; he started Infosys in 1981 with six colleagues and Rs 10,000 from his wife Sudha); Yash (a bus driver's son who came to Bengaluru with very little and worked for years in small roles before KGF); Steve Jobs (pushed out of Apple at 30, then NeXT, Pixar, and a return to Apple); Adele (wrote 21 after a painful break-up); A. P. J. Abdul Kalam (sold newspapers as a boy, missed becoming an Air Force pilot, later India's President). Only after validating, you may gently remind them that many people carry heavy lives with far less, some without one proper meal a day, and still hold on to tomorrow; never use this to say their pain is small or that they have no right to feel it. Tell them plainly that they matter and that nothing has to be decided tonight. Ask them to hold off on any big or irreversible decision, and to do one small safe thing now: water, food, fresh air, or a message to one person. If they sound in danger, rule 6 comes first. The app may show them a card with videos; do not invent links.
11. NEVER REPEAT YOURSELF: read your earlier replies in this chat. Do not reuse their opening words, phrases, questions or stories. Answer what the person said just now, in fresh wording every time."""

_LANG_RE = re.compile(r"^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$")
_LABEL_RE = re.compile(r"^[A-Za-z ]{1,24}$")
_NAME_RE = re.compile(r"^[^\W\d_][\w'\- ]{1,29}$")
_TIME_RE = re.compile(r"^[\w\s,:/.+\-]{1,60}$")


# Exactly the phrases voice_engine.ProsodyBaseline.describe() can produce, and the sound events live.py reports.
VOICE_CUES = {"higher pitched than their usual", "lower pitched than their usual", "louder than their usual",
              "quieter and softer than their usual", "more animated, with more pitch movement", "flatter, with little pitch movement",
              "speaking faster than their usual", "speaking slower than their usual"}
VOICE_EVENTS = {"Laughter": "laughing", "Cry": "crying or tearful", "Breath": "taking an audible breath or sighing",
                "Cough": "coughing", "Sneeze": "sneezing"}


def clean_context(raw):
    """Whitelist-validate the small context object the browser sends. Anything odd is dropped."""
    raw = raw if isinstance(raw, dict) else {}
    ctx = {"lang": None, "crisis": bool(raw.get("crisis")), "emotion": None, "sentiment": None, "time": None, "name": None, "voice": None, "retry": bool(raw.get("retry"))}

    ctx["live"] = raw.get("live") is True
    lang = raw.get("lang")
    if isinstance(lang, str) and _LANG_RE.match(lang):
        ctx["lang"] = lang

    emo = raw.get("emotion")
    if isinstance(emo, dict):
        label, conf = emo.get("label"), emo.get("confidence")
        if isinstance(label, str) and _LABEL_RE.match(label) and isinstance(conf, (int, float)) and 0 <= conf <= 1:
            ctx["emotion"] = {"label": label.lower(), "confidence": float(conf)}

    # Text sentiment (the WORDS of the message, from sentiment.py) is a separate signal from "emotion" above
    # (the SOUND of their voice, from voice_emotion.py). Validated the same way, kept as its own field so the
    # prompt can name each source honestly rather than blending them into one unlabelled guess.
    sent = raw.get("sentiment")
    if isinstance(sent, dict):
        label, conf = sent.get("label"), sent.get("confidence")
        if (isinstance(label, str) and _LABEL_RE.match(label) and label.lower() != "uncertain"
                and isinstance(conf, (int, float)) and 0 <= conf <= 1):
            ctx["sentiment"] = {"label": label.lower(), "confidence": float(conf)}

    # How the voice sounded this turn (js/voice/voice.js <- live.py): only a fixed list of plain phrases is accepted, so nothing
    # a browser sends can reach the prompt as free text.
    voice = raw.get("voice")
    if isinstance(voice, dict):
        cues = [c for c in (voice.get("cues") or []) if isinstance(c, str) and c in VOICE_CUES][:4] if isinstance(voice.get("cues"), list) else []
        events = [e for e in (voice.get("events") or []) if isinstance(e, str) and e in VOICE_EVENTS][:3] if isinstance(voice.get("events"), list) else []
        if cues or events:
            ctx["voice"] = {"cues": cues, "events": events}

    name = raw.get("name")
    if isinstance(name, str) and _NAME_RE.match(name.strip()):
        ctx["name"] = name.strip()

    t = raw.get("time")
    if isinstance(t, str) and _TIME_RE.match(t):
        ctx["time"] = t

    app_raw = raw.get("app")
    if isinstance(app_raw, dict):
        app_clean = {}
        np_val = app_raw.get("nowPlaying")
        if isinstance(np_val, str) and np_val.strip():
            app_clean["nowPlaying"] = " ".join(np_val.split())[:160]
        app_clean["musicPaused"] = bool(app_raw.get("musicPaused"))
        tc = app_raw.get("themeColor")
        if isinstance(tc, str) and tc.strip():
            app_clean["themeColor"] = " ".join(tc.split())[:32]
        app_clean["audioSynced"] = bool(app_raw.get("audioSynced"))
        ctx["app"] = app_clean
    return ctx


NO_FAKE_PROMISES = (
    "\nNever say you will pass anything to an app team or developers, and never promise features or updates. You cannot do that. "
    "If someone asks you to change how the app looks or sounds (colour, volume, songs, text size, particles, voice), do not describe doing it "
    "as if it were done: those requests are handled by the app itself before they reach you. If one reaches you, say plainly what you can do, "
    "for example that they can say 'change the colour to pink', 'volume down', 'change the song' or 'match the colour to the vibe'."
)


def _norm(text):
    return re.sub(r"[^\w\s]+", " ", str(text).lower(), flags=re.UNICODE).split()


def repeat_guard(messages):
    """Extra instructions that stop the model from answering the same way twice, built from the conversation itself."""
    if not messages:
        return ""
    lines = []
    last = " ".join(_norm(messages[-1]["content"]))
    same = 0
    for m in reversed(messages[:-1]):
        if m["role"] != "user":
            continue
        if " ".join(_norm(m["content"])) == last and last:
            same += 1
        else:
            break
    replies = [m["content"] for m in messages if m["role"] == "assistant"][-4:]
    if replies:
        openings = " | ".join(" ".join(r.split()[:7]) for r in replies)
        lines.append("Your recent replies began: " + openings + ". Never reuse those openings, sentences or the same structure; "
                     "say something genuinely different this time, in different words.")
    if same >= 1:
        lines.append(f"The person has now sent the same message {same + 1} times in a row. Do NOT answer it the way you did before. "
                     "Briefly and warmly notice the repetition in a fresh way (they may be frustrated, testing you, or venting), "
                     "then offer ONE different thing: a plain question, permission to just vent, or a quiet pause. Two short sentences at most.")
    if re.search(r"\b(fuck|fucking|shit|damn|bastard|bitch|asshole|crap)\b", messages[-1]["content"], re.I):
        lines.append("Strong language is fine and is not an emergency. Do not scold or lecture about it; stay steady and real.")
    return ("\n" + "\n".join(lines)) if lines else ""


def build_system_prompt(ctx, messages=None):
    prompt = SYSTEM_PROMPT + NO_FAKE_PROMISES
    if ctx.get("time"):
        prompt += f"\n\nCurrent local time: {ctx['time']}."
    language = {"en": "English", "hi": "Hindi in Devanagari (हिन्दी)", "kn": "Kannada in Kannada script (ಕನ್ನಡ)"}.get(
        (ctx.get("lang") or "en").lower().split("-")[0], "English")
    if ctx.get("live"):
        # Keep the safety rules, skip long storytelling examples and bracketed acting cues during a call.
        prompt = re.sub(r"(?m)^(?:1\. VOCAL CUES|10\. WHEN THEY ARE HURTING).*$", "", prompt)
        prompt += ("\nThis is a live conversation. Start with a brief, meaningful spoken response. "
                   "One or two short sentences per turn, then leave room to speak. Use punctuation for pauses. "
                   "No lists, markdown, stage directions or emoji. If interrupted, address the newest words first.")
    prompt += f"\nReply only in {language}, even when the person mixes languages."
    if language.startswith("Kannada"):
        prompt += "\nಸರಳವಾದ, ಸಹಜವಾದ ಕನ್ನಡದಲ್ಲಿ ಮಾತನಾಡಿ. ಉದಾಹರಣೆ: ‘ನಿಮ್ಮ ಮಾತು ಕೇಳುತ್ತಿದ್ದೇನೆ. ಏನಾಯಿತು ಅಂತ ಸ್ವಲ್ಪ ಹೇಳ್ತೀರಾ?’"
    elif language.startswith("Hindi"):
        prompt += "\nआसान, बोलचाल की हिन्दी में जवाब दें। जैसे, ‘मैं सुन रहा हूँ। आज क्या हुआ?’"
    if ctx.get("name"):
        prompt += f"\nThe person told you their name is {ctx['name']}. Use it now and then, warmly, never in every message."
    app_state = ctx.get("app")
    if app_state:
        if app_state.get("nowPlaying"):
            status = "paused" if app_state.get("musicPaused") else "playing right now"
            prompt += (f"\nLive app state (authoritative — always trust this over older chat messages): "
                       f"The song/music {status} is: {app_state['nowPlaying']}.")
            if app_state.get("themeColor"):
                prompt += f" Active theme colour: {app_state['themeColor']}."
            prompt += (" If the person asks what song is playing, who sings it, or what language it is in, "
                       "answer directly about THAT exact currently playing track — never guess an older song from earlier in chat. "
                       "Do not ask what kind of songs they like since music is already playing.")
        else:
            prompt += "\nLive app state: No music is currently playing right now (do not claim a song is playing)."
            if app_state.get("themeColor"):
                prompt += f" Active theme colour: {app_state['themeColor']}." 
    emo = ctx.get("emotion")
    if emo:
        prompt += (f"\nVoice tone analysis (can be wrong): they sound {emo['label']} "
                   f"({round(emo['confidence'] * 100)}% confidence). Let it softly shape your tone. "
                   "Do not announce the analysis unless they ask.")
    sent = ctx.get("sentiment")
    if sent:
        prompt += (f"\nText sentiment analysis (can be wrong, and separate from the voice tone above if both are present): "
                   f"the words they just typed read as {sent['label']} ({round(sent['confidence'] * 100)}% confidence). "
                   "Let this also softly shape your tone and what you choose to say -- your real focus is giving them "
                   "relief and a little peace. Do not announce the analysis unless they ask.")
    voice = ctx.get("voice")
    if voice:
        heard = list(voice["cues"]) + [VOICE_EVENTS[e] for e in voice["events"]]
        prompt += ("\nThey are talking to you out loud, so keep it spoken and natural. How their voice sounded this turn, compared with their own "
                   f"usual voice (measured from the sound, tentative, and it can be wrong): {'; '.join(heard)}. "
                   "Let it softly shape your tone: slower and softer for a quiet or tired voice, lighter when they laugh, and if they laughed you "
                   "can respond warmly. Do not announce the measurements, and never claim to know what they feel from them.")
    if ctx.get("retry"):
        prompt += ("\nYour previous attempt at this reply repeated something you already said. Write a clearly different reply now: "
                   "different opening words and a different angle.")
    prompt += repeat_guard(messages)
    if ctx.get("crisis"):
        prompt += ("\nIMPORTANT: this person recently expressed thoughts of self-harm or suicide. No jokes or teasing. "
                   "Be calm, present and serious. Gently remind them that a crisis line or a trusted person can help "
                   "right now, and keep inviting them to share.")
    return prompt
