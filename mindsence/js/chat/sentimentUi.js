// ==========================================
// --- TEXT SENTIMENT (what the words say), shown separately from VOICE EMOTION (what the voice sounds like) ---
// Analyzed server-side (sentiment.py) from the plain text of what was typed or transcribed. This is a rough,
// uncertain estimate -- positive/neutral/negative/uncertain -- never a diagnosis, and it never gates or
// delays the actual reply: it is requested in the background, after the message is already on its way, and
// if it is slow, unavailable, or fails, the conversation simply continues with no badge shown.
// ==========================================
let sentimentAvailable = true;        // set from /health: the optional dependency may not be installed
let sentimentBadgeTimer = null;

// Latest text-sentiment reading, kept the same way js/voice/voice.js keeps lastEmotion: a short-lived reading
// with a confidence floor, so a stale or shaky guess never quietly colours a reply long after it stopped
// being true. It used to only ever reach a badge (cosmetic) and never the model -- the actual reply never
// softened or picked its words based on the sentiment of what was typed, only on voice tone when spoken.
let lastSentiment = null;

function getFreshSentiment() {
    if (!lastSentiment) return null;
    const fresh = Date.now() - lastSentiment.ts <= MINDSENCE.emotionMaxAgeMs;
    return fresh && lastSentiment.confidence >= MINDSENCE.emotionMinConfidence ? lastSentiment : null;
}

function setSentimentBadge(result) {
    const badge = document.getElementById('sentiment-badge');
    if (!badge) return;
    clearTimeout(sentimentBadgeTimer);
    if (!result || result.status !== "ok" || result.label === "uncertain") {
        badge.classList.add('hidden');
        lastSentiment = null;
        return;
    }
    badge.textContent = `TEXT: ${result.label.toUpperCase()}`;
    badge.title = `Estimated from the words you typed (not your tone of voice), ${Math.round(result.confidence * 100)}% confidence. Not a diagnosis.`;
    badge.classList.remove('hidden');
    sentimentBadgeTimer = setTimeout(() => badge.classList.add('hidden'), MINDSENCE.emotionMaxAgeMs);
    lastSentiment = { label: result.label, confidence: typeof result.confidence === 'number' ? result.confidence : 0, ts: Date.now() };
}

// Reads the sentiment of `text`. The same text is only ever read once: live voice asks for it while the person is still
// finishing (the pause-time caption), so it is already there when the turn is sent. Callers cap how long they wait.
let _sentimentMemo = { text: null, promise: null, at: 0 };
function requestTextSentiment(text) {
    const trimmed = (text || "").trim();
    if (!trimmed) return Promise.resolve();
    const lang = /[\u0C80-\u0CFF]/.test(trimmed) ? "kn" : /[\u0900-\u097F]/.test(trimmed) ? "hi" :
        typeof convLang !== "undefined" ? convLang : undefined;
    if (_sentimentMemo.lang === lang && _sentimentMemo.text === trimmed && _sentimentMemo.promise && Date.now() - _sentimentMemo.at < 10000) return _sentimentMemo.promise;
    lastSentiment = null;                                // an older message's mood must never colour this one
    _sentimentMemo = { text: trimmed, lang, promise: _readTextSentiment(trimmed, lang), at: Date.now() };
    return _sentimentMemo.promise;
}
function prefetchTextSentiment(text) { requestTextSentiment(text); }

async function _readTextSentiment(trimmed, lang) {
    if (!sentimentAvailable || typeof fetch === "undefined") return;
    try {
        const res = await fetch(SENTIMENT_API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: trimmed, lang })
        });
        if (!res.ok) return;                              // silent: a badge is a nice-to-have, never an error to surface
        const result = await res.json();
        if (_sentimentMemo.text === trimmed && _sentimentMemo.lang === lang) setSentimentBadge(result);
    } catch (e) { /* offline, timed out, whatever -- the chat itself does not depend on this */ }
}

if (typeof window !== "undefined") {
    window.setSentimentBadge = setSentimentBadge;
    window.requestTextSentiment = requestTextSentiment;
    window.prefetchTextSentiment = prefetchTextSentiment;
    window.getFreshSentiment = getFreshSentiment;
}
