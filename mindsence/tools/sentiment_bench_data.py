"""Labelled test set for tools/benchmark_sentiment.py.

Written by the team: small (60 rows), hand-labelled, English only (the only language sentiment.py claims to
support -- see sentiment.py's SUPPORTED_LANGS). Published as-is, including what the system gets wrong. This is
illustrative, not a research-grade benchmark: it is not a substitute for a published, independently-labelled
corpus, and the macro-F1/UAR it reports should be read as "how this specific lexicon behaves on messages that
sound like what people type into a wellness-companion chat," not a general claim about VADER's accuracy.

Each row: (text, label) where label in {"positive", "negative", "neutral"}. "uncertain" is not a ground-truth
class here -- it is sentiment.py's own low-confidence escape hatch, so a row that sentiment.py calls
"uncertain" is scored as a *miss* against whichever of positive/negative/neutral it was labelled -- that is
the honest, conservative way to score a system that is allowed to decline to answer.
"""

ROWS = [
    # positive
    ("I had a really good day today, thank you for listening", "positive"),
    ("I finally finished my project and I feel so proud of myself", "positive"),
    ("Talking to you always makes me feel better", "positive"),
    ("I'm excited for the weekend, we're going hiking", "positive"),
    ("My therapist session went great today", "positive"),
    ("I got a good night's sleep for once, feeling refreshed", "positive"),
    ("Thank you so much, this really helped me", "positive"),
    ("I love spending time with my family", "positive"),
    ("I'm grateful for the small things today", "positive"),
    ("Things are finally looking up for me", "positive"),
    ("I made a new friend at work and it was lovely", "positive"),
    ("I feel calm and at peace right now", "positive"),
    ("I'm proud of how far I've come this year", "positive"),
    ("What a wonderful, relaxing weekend that was", "positive"),
    ("I smiled a lot today, it felt nice", "positive"),
    # negative
    ("I feel so alone and nobody understands me", "negative"),
    ("Today was awful, everything went wrong", "negative"),
    ("I'm so stressed about my exams I can't sleep", "negative"),
    ("I had a huge fight with my best friend and I feel terrible", "negative"),
    ("I hate how my job makes me feel", "negative"),
    ("I'm exhausted and nothing seems to help", "negative"),
    ("I feel like a failure no matter what I do", "negative"),
    ("I've been crying all day and I don't know why", "negative"),
    ("Everything feels heavy and pointless lately", "negative"),
    ("I'm furious at how I was treated today", "negative"),
    ("I feel anxious and on edge all the time", "negative"),
    ("My parents keep fighting and it's breaking my heart", "negative"),
    ("I messed up badly and I feel so ashamed", "negative"),
    ("I'm scared about what's coming next", "negative"),
    ("Nothing has gone right this whole week", "negative"),
    # neutral / low-signal (plain statements, no clear emotional charge)
    ("I went to the store and bought groceries", "neutral"),
    ("My class starts at 9am tomorrow", "neutral"),
    ("I usually walk to work in the morning", "neutral"),
    ("Can you remind me what we talked about yesterday", "neutral"),
    ("I'm not sure what to do this weekend", "neutral"),
    ("It's been a pretty ordinary day so far", "neutral"),
    ("I have a meeting at 3pm", "neutral"),
    ("I'm just checking in, nothing much to report", "neutral"),
    ("What time is it where you are", "neutral"),
    ("I read a book earlier today", "neutral"),
    ("I need to do laundry later", "neutral"),
    ("I'm thinking about what to cook for dinner", "neutral"),
    ("My schedule changed a bit this week", "neutral"),
    ("I took the bus instead of driving today", "neutral"),
    ("I haven't decided what to do yet", "neutral"),
    # mixed phrasing / idioms that could trip up a lexicon-based approach -- kept in, scored honestly either way
    ("This traffic is killing me but I'll be fine", "negative"),
    ("I'm dying of laughter at this meme", "positive"),
    ("I'm not having the best day but I'm hanging in there", "negative"),
    ("Could be worse, could be better, just an average Tuesday", "neutral"),
    ("I guess things are okay, nothing special", "neutral"),
    ("I'm a little tired but otherwise fine", "neutral"),
    ("This was the best session we've had in a while", "positive"),
    ("I really don't want to talk about today", "negative"),
    ("I feel kind of in-between, hard to explain", "neutral"),
    ("That joke you made actually cheered me up", "positive"),
    ("I'm worried but also hopeful about tomorrow", "negative"),
    ("I appreciate you checking in on me", "positive"),
    ("Today was rough, but tomorrow is a new day", "negative"),
    ("I'm somewhat okay I think, hard to say", "neutral"),
    ("I can't stop smiling, today was amazing", "positive"),
]
