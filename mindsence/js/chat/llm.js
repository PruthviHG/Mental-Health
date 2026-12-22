// ==========================================
// --- LLM LAYER (talks to the backend /chat) ---
// The browser never holds an API key and never builds the system prompt: it sends the conversation plus a
// few small context fields (language, care mode, voice tone) to /chat. The backend picks the model
// (Claude, any OpenAI-compatible API, or a local Ollama that run.bat installed and checked). There is no scripted
// responder: if the model does not answer, the request is retried and then an honest note is shown. (The crisis
// check in js/chat/safety.js is separate: it runs before anything is sent and does not depend on any model.)
// ==========================================

const chatHistory = [];          // [{ role: "user" | "assistant", content }]
let crisisTurnsLeft = 0;
const _CHAT_STORE_KEY = "mindsence_local_chat_v1";
const _SESSIONS_STORE_KEY = "mindsence_chat_sessions_v2";
const _MAX_SAVED_SESSIONS = 40;
let _activeSessionId = null;

function inCrisisMode() { return crisisTurnsLeft > 0; }

function _newSessionId() {
    return "s_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
}

function _sessionTitleFrom(history) {
    const first = (history || []).find(m => m && m.role === "user" && typeof m.content === "string" && m.content.trim());
    const clean = (first ? first.content : "New conversation").replace(/\s+/g, " ").trim();
    return clean.length > 44 ? clean.slice(0, 44).trim() + "…" : clean;
}

function _sanitizeHistory(arr) {
    if (!Array.isArray(arr)) return [];
    const maxLen = (typeof MINDSENCE !== "undefined" && MINDSENCE.maxHistoryMessages) ? MINDSENCE.maxHistoryMessages : 40;
    const valid = arr
        .filter(m => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
        .map(m => ({ role: m.role, content: m.content }));
    while (valid.length > maxLen) valid.shift();
    while (valid.length && valid[0].role !== "user") valid.shift();
    return valid;
}

function _readSessionsStore() {
    try {
        if (typeof localStorage === "undefined") return { activeId: null, sessions: [] };
        const raw = JSON.parse(localStorage.getItem(_SESSIONS_STORE_KEY) || "null");
        if (raw && Array.isArray(raw.sessions)) {
            return { activeId: raw.activeId || null, sessions: raw.sessions.filter(s => s && s.id && Array.isArray(s.history)) };
        }
        // Seamless one-time migration from v1 single-chat storage
        const legacy = JSON.parse(localStorage.getItem(_CHAT_STORE_KEY) || "null");
        if (legacy && Array.isArray(legacy.history) && legacy.history.length) {
            const hist = _sanitizeHistory(legacy.history);
            if (hist.length) {
                const id = _newSessionId();
                const migrated = {
                    activeId: id,
                    sessions: [{
                        id,
                        title: _sessionTitleFrom(hist),
                        createdAt: legacy.t || Date.now(),
                        updatedAt: legacy.t || Date.now(),
                        history: hist,
                        meta: legacy.meta || null
                    }]
                };
                localStorage.setItem(_SESSIONS_STORE_KEY, JSON.stringify(migrated));
                localStorage.removeItem(_CHAT_STORE_KEY);
                return migrated;
            }
        }
    } catch (e) { /* storage disabled or corrupt */ }
    return { activeId: null, sessions: [] };
}

function _writeSessionsStore(store) {
    try {
        if (typeof localStorage === "undefined") return;
        const trimmed = {
            activeId: store.activeId || null,
            sessions: (store.sessions || [])
                .filter(s => s && s.id && Array.isArray(s.history) && s.history.length)
                .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
                .slice(0, _MAX_SAVED_SESSIONS)
        };
        localStorage.setItem(_SESSIONS_STORE_KEY, JSON.stringify(trimmed));
    } catch (e) { /* storage full or disabled */ }
}

function _captureMeta() {
    if (typeof companion === "undefined") return null;
    return {
        name: companion.name || null,
        askedSongs: !!companion.askedSongs,
        askedColor: !!companion.askedColor,
        userMsgs: companion.userMsgs || 0
    };
}

function _applyMeta(meta) {
    if (typeof companion === "undefined") return;
    if (typeof companionReset === "function") companionReset();
    if (meta) {
        if (meta.name) companion.name = meta.name;
        if (meta.askedSongs) companion.askedSongs = true;
        if (meta.askedColor) companion.askedColor = true;
        if (meta.userMsgs) companion.userMsgs = meta.userMsgs;
        companion.greeted = true;
    }
}

function _saveLocalChat() {
    if (!chatHistory.length) return;
    const store = _readSessionsStore();
    if (!_activeSessionId) _activeSessionId = _newSessionId();
    const now = Date.now();
    const hist = _sanitizeHistory(chatHistory);
    if (!hist.length) return;
    const idx = store.sessions.findIndex(s => s.id === _activeSessionId);
    const entry = {
        id: _activeSessionId,
        title: _sessionTitleFrom(hist),
        createdAt: idx >= 0 ? (store.sessions[idx].createdAt || now) : now,
        updatedAt: now,
        history: hist,
        meta: _captureMeta()
    };
    if (idx >= 0) store.sessions[idx] = entry;
    else store.sessions.unshift(entry);
    store.activeId = _activeSessionId;
    _writeSessionsStore(store);
    if (typeof window !== "undefined" && typeof window.onChatHistoryChanged === "function") {
        window.onChatHistoryChanged();
    }
}

function loadLocalChat() {
    const store = _readSessionsStore();
    if (!store.sessions.length) return [];
    const target = (store.activeId && store.sessions.find(s => s.id === store.activeId)) || store.sessions[0];
    if (!target) return [];
    const valid = _sanitizeHistory(target.history);
    if (!valid.length) return [];
    _activeSessionId = target.id;
    chatHistory.length = 0;
    valid.forEach(m => chatHistory.push(m));
    trimHistory();
    _applyMeta(target.meta);
    return chatHistory.slice();
}

function listChatSessions() {
    const store = _readSessionsStore();
    return store.sessions.map(s => ({
        id: s.id,
        title: s.title || _sessionTitleFrom(s.history),
        updatedAt: s.updatedAt || s.createdAt || 0,
        count: Array.isArray(s.history) ? s.history.length : 0,
        active: s.id === _activeSessionId
    }));
}

function startNewChatSession() {
    if (chatHistory.length) _saveLocalChat();
    const store = _readSessionsStore();
    _activeSessionId = _newSessionId();
    store.activeId = _activeSessionId;
    _writeSessionsStore(store);
    chatHistory.length = 0;
    crisisTurnsLeft = 0;
    if (typeof resetSupport === "function") resetSupport();
    if (typeof window !== "undefined" && typeof window.onChatHistoryChanged === "function") {
        window.onChatHistoryChanged();
    }
    return _activeSessionId;
}

function switchChatSession(sessionId) {
    if (!sessionId) return [];
    if (chatHistory.length) _saveLocalChat();
    const store = _readSessionsStore();
    const target = store.sessions.find(s => s.id === sessionId);
    if (!target) return [];
    _activeSessionId = target.id;
    store.activeId = target.id;
    _writeSessionsStore(store);
    const valid = _sanitizeHistory(target.history);
    chatHistory.length = 0;
    crisisTurnsLeft = 0;
    valid.forEach(m => chatHistory.push(m));
    trimHistory();
    _applyMeta(target.meta);
    if (typeof window !== "undefined" && typeof window.onChatHistoryChanged === "function") {
        window.onChatHistoryChanged();
    }
    return chatHistory.slice();
}

function deleteChatSession(sessionId) {
    const store = _readSessionsStore();
    const wasActive = sessionId === _activeSessionId;
    store.sessions = store.sessions.filter(s => s.id !== sessionId);
    if (wasActive) {
        _activeSessionId = _newSessionId();
        store.activeId = _activeSessionId;
        chatHistory.length = 0;
        crisisTurnsLeft = 0;
        if (typeof resetSupport === "function") resetSupport();
    }
    _writeSessionsStore(store);
    if (typeof window !== "undefined" && typeof window.onChatHistoryChanged === "function") {
        window.onChatHistoryChanged();
    }
    return wasActive;
}

function clearAllChatSessions() {
    chatHistory.length = 0;
    crisisTurnsLeft = 0;
    _activeSessionId = null;
    try {
        if (typeof localStorage !== "undefined") {
            localStorage.removeItem(_SESSIONS_STORE_KEY);
            localStorage.removeItem(_CHAT_STORE_KEY);
        }
    } catch (e) { /* ignore */ }
    if (typeof resetSupport === "function") resetSupport();
    if (typeof window !== "undefined" && typeof window.onChatHistoryChanged === "function") {
        window.onChatHistoryChanged();
    }
}

function trimHistory() {
    while (chatHistory.length > MINDSENCE.maxHistoryMessages) chatHistory.shift();
    while (chatHistory.length && chatHistory[0].role !== "user") chatHistory.shift();
}
function rememberUser(text) { chatHistory.push({ role: "user", content: text }); trimHistory(); _saveLocalChat(); }
function rememberAssistant(text) { if (text && text.trim()) { chatHistory.push({ role: "assistant", content: text.trim() }); trimHistory(); _saveLocalChat(); } }
function resetConversation() {
    clearAllChatSessions();
}

// Small, whitelisted context for the server-built system prompt.
function buildChatContext(extra) {
    const ctx = { lang: (typeof convLang !== "undefined" ? convLang : "en"), crisis: inCrisisMode(), time: new Date().toLocaleString() };
    if (typeof isLiveModeActive !== "undefined" && isLiveModeActive) ctx.live = true;
    const emo = (typeof getFreshEmotion === "function") ? getFreshEmotion() : null;
    if (emo) ctx.emotion = { label: emo.label, confidence: emo.confidence };
    // How the voice sounded this turn compared with this person's own usual voice, plus laughter/sighs. Sent only for a
    // fresh spoken turn; the server only accepts a fixed list of plain phrases.
    const vc = (typeof getFreshVoiceCues === "function") ? getFreshVoiceCues() : null;
    if (vc) ctx.voice = { cues: vc.cues, events: vc.events };
    // Text sentiment (the words themselves) is a separate signal from voice tone above, and used to only ever
    // reach a cosmetic badge. It now also softly shapes the reply, same as voice tone, via its own labelled
    // field so the two are never confused with one another server-side.
    const sent = (typeof getFreshSentiment === "function") ? getFreshSentiment() : null;
    if (sent) ctx.sentiment = { label: sent.label, confidence: sent.confidence };
    if (typeof companion !== "undefined" && companion.name) ctx.name = companion.name;
    if (typeof window !== "undefined" && typeof window.getAppStateSnapshot === "function") {
        const snap = window.getAppStateSnapshot();
        if (snap) ctx.app = snap;
    }
    if (extra && extra.retry) ctx.retry = true;
    return ctx;
}

// Hide [vocal cues], *actions* and a half-streamed "[si" at the end of the text.
function displayText(raw) {
    return raw
        .replace(/\[[^\]]*\]/g, "")
        .replace(/\[[^\]]*$/, "")
        .replace(/\*[^*]*\*/g, "")
        .replace(/[ \t]{2,}/g, " ")
        .trim();
}

const _sleep = (ms) => new Promise(r => setTimeout(r, ms));

function _abortableSleep(ms, signal) {
    return new Promise((resolve, reject) => {
        const id = setTimeout(resolve, ms);
        if (signal) signal.addEventListener("abort", () => { clearTimeout(id); const e = new Error("Aborted"); e.name = "AbortError"; reject(e); }, { once: true });
    });
}

// One request to the server. Returns the full text, or null when the model streamed nothing at all (the caller retries).
async function _serverReply({ signal, onText, retry, webQuery, onSources }) {
    let response;
    try {
        response = await fetch(CHAT_API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify({ messages: webQuery ? chatHistory.slice(-1) : chatHistory, webQuery: webQuery || undefined, context: buildChatContext({ retry }), maxTokens: MINDSENCE.maxReplyTokens })
        });
    } catch (err) {
        if (err.name === "AbortError") throw err;
        const e = new Error("unreachable"); e.name = "LlmUnavailable"; throw e;
    }
    if (response.status === 401) {                              // signed out or session expired
        if (typeof onUnauthenticated === "function") onUnauthenticated();
        const e = new Error("Please sign in again."); e.name = "AuthError"; throw e;
    }
    if (!response.ok || !response.body) { const e = new Error("status " + response.status); e.name = "LlmUnavailable"; throw e; }

    if (webQuery && onSources) {
        try { onSources(JSON.parse(response.headers.get("X-Web-Sources") || "[]")); }
        catch { onSources([]); }
    }
    setStatus("model");
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");               // stream:true keeps multi-byte characters intact across chunks
    let full = "";
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const piece = decoder.decode(value, { stream: true });
        if (piece) { full += piece; onText(full); }
    }
    const tail = decoder.decode();
    if (tail) { full += tail; onText(full); }
    return full.trim() ? full : null;
}

// Streams a reply for the current chatHistory. Calls onText(rawSoFar) as text arrives.
// A failed or empty answer is retried (a local model can be loading, or just restarted by the server); if it still does not
// answer, an error is thrown and chat.js shows an honest note. Nothing is made up in the model's place.
async function requestChatReply({ signal, onText, retry = false, webQuery, onSources }) {
    // No server model? Use the on-device AI if it has finished loading (private, offline, no key).
    if (!webQuery && webllmReady() && !_serverHasModel()) return onDeviceReply({ signal, onText });

    const waits = MINDSENCE.llmRetryWaitsMs;
    for (let attempt = 0; attempt < waits.length; attempt++) {
        if (waits[attempt]) await _abortableSleep(waits[attempt], signal);
        try {
            const text = await _serverReply({ signal, onText, retry, webQuery, onSources });
            if (text !== null) return text;
            console.warn("The model streamed nothing for this turn; trying again.");
        } catch (err) {
            if (err.name !== "LlmUnavailable") throw err;       // aborted or signed out: not a reason to retry
        }
    }
    if (!webQuery && webllmReady()) return onDeviceReply({ signal, onText });
    if (typeof setStatus === "function") setStatus("error");
    if (typeof checkStatus === "function") setTimeout(checkStatus, 500);
    const e = new Error("The AI is not answering."); e.name = "LlmUnavailable"; throw e;
}

function friendlyLlmError(err) {
    if (typeof convLang === "string" && convLang === "hi") return err?.name === "AuthError" ?
        "कृपया फिर से साइन इन करें।" : "अभी जवाब नहीं मिल रहा है। कृपया थोड़ी देर बाद फिर कोशिश करें।";
    if (typeof convLang === "string" && convLang === "kn") return err?.name === "AuthError" ?
        "ದಯವಿಟ್ಟು ಮತ್ತೆ ಸೈನ್ ಇನ್ ಮಾಡಿ." : "ಈಗ ಉತ್ತರ ಸಿಗುತ್ತಿಲ್ಲ. ಸ್ವಲ್ಪ ಸಮಯದ ನಂತರ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.";
    if (err && err.name === "AuthError") return "Please sign in again.";
    if (err && err.name === "LlmUnavailable") return "My AI isn't answering right now. I'm reconnecting, so please send that again in a moment.";
    return "Something went wrong. Please try again.";
}

// ----- Status badge in the header -----
let healthInfo = null;

function setStatus(kind, detail) {
    const dot = document.getElementById("status-dot"), label = document.getElementById("status-label");
    if (!dot || !label) return;
    // Once the on-device AI is ready, a later "error" signal (e.g. one failed request) must not hide that.
    if (kind === "error" && typeof webllmReady === "function" && webllmReady()) kind = "ondevice";
    const bad = kind === "error";
    dot.style.background = bad ? "#fbbf24" : "";
    dot.style.boxShadow = bad ? "0 0 8px #fbbf24" : "";
    label.classList.remove("hidden", "sm:inline");
    label.classList.add("inline");
    label.textContent = bad ? "Reconnecting AI" : kind === "ondevice" ? "On-device AI" : (detail || "Online");
    label.title = bad ? "The AI model is not answering. Mindsence is reconnecting; run.bat repairs the setup if this stays."
        : kind === "ondevice" ? "Chat model on this device. Spoken replies use Fish Audio." : "";
}

// A local model (Ollama warming up, a key added after launch, on-device AI mid-download) can take a little
// while to become reachable. Earlier this gave up checking after 5 tries (50s): if a model was going to come
// up but just took longer than that, the badge was stuck on "Simple mode" for the rest of the session even
// after the model was actually ready, with no way to notice short of reloading the page. Now it keeps
// checking for as long as the tab is open -- quick at first (a cold start is usually quick), then settling
// into a slow, cheap background poll so a model that shows up late is still picked up automatically.
let _statusCheckCount = 0;
let _statusInFlight = null;
function _nextStatusDelay() { return _statusCheckCount < 4 ? 3000 : 20000; }
function checkStatus() {
    if (typeof document === "undefined") return Promise.resolve();     // page/tab is gone (a stray retry timer should not throw)
    if (_statusInFlight) return _statusInFlight;
    _statusInFlight = _runCheckStatus().finally(() => { _statusInFlight = null; });
    return _statusInFlight;
}
async function _runCheckStatus() {
    _statusCheckCount++;
    try {
        const res = await fetch(HEALTH_URL);
        if (typeof document === "undefined") return;
        if (!res.ok) throw new Error("health " + res.status);
        healthInfo = await res.json();
        if (typeof document === "undefined") return;
        if (typeof emotionAvailable !== "undefined") emotionAvailable = healthInfo.emotion_available !== false;
        if (typeof sentimentAvailable !== "undefined") sentimentAvailable = healthInfo.sentiment_available !== false;
        const llm = healthInfo.llm || {};
        if (typeof updateAiButton === "function") updateAiButton();
        if (llm.provider === "none") {
            setStatus(webllmReady() ? "ondevice" : "error"); offerOnDeviceAi();
            setTimeout(checkStatus, _nextStatusDelay());
        } else { setStatus("model", `Online · ${String(llm.label || llm.provider || "")}${llm.mode === "cloud" ? " ☁" : ""}`.trim()); }
    } catch (e) {
        if (typeof document === "undefined") return;
        if (typeof emotionAvailable !== "undefined") emotionAvailable = false;
        if (typeof sentimentAvailable !== "undefined") sentimentAvailable = false;
        setStatus(webllmReady() ? "ondevice" : "error");
        offerOnDeviceAi();
        setTimeout(checkStatus, _nextStatusDelay());
    }
}

if (typeof document !== "undefined") checkStatus();
