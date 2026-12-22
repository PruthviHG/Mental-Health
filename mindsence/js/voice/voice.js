// ==========================================
// --- LIVE VOICE: continuous, full-duplex conversation with Mindsence ---
//
// The microphone stays open (echo cancellation, noise suppression and auto gain are switched on in the browser) and is
// streamed to the server over a WebSocket (/live) as 16 kHz audio. The server hears continuously: it notices when you
// start talking over Mindsence, decides when your turn is over (pauses, "um...", unfinished sentences), writes down what
// you said, and reads the SOUND of your voice (emotion, laughter, pitch, pace). Nothing has to be pressed.
//
//   you start talking while Mindsence speaks -> "interrupt": its voice is paused at once. If the transcript turns out to be
//       its own voice coming back through the speakers, it carries on; if it is you, it stops, and only what you actually
//       heard stays in the conversation memory.
//   your turn ends -> "final": the transcript goes through the normal send path (crisis check, memory, model, streamed
//       speech) exactly like a typed message, together with how your voice sounded.
// ==========================================
let isLiveModeActive = false;
let recognitionRunning = false;   // true while the live connection is up; kept so older code that asks still works
let speechRecognition = null;     // the browser's own recognizer is no longer used (it was half-duplex and cloud-based)

const liveVoiceBtn = document.getElementById("liveVoiceBtn");
const messageInput = document.getElementById("messageInput");

// Latest emotion reading from the SOUND of the voice: { label, confidence (0-1), scores, ts }
let emotionAvailable = true;      // set from /health
let lastEmotion = null;
let lastVoiceCues = null;         // { cues: [..plain words..], events: ["Laughter", ...], ts }
let emotionBadgeTimer = null;

function getFreshEmotion() {
    if (!lastEmotion) return null;
    const fresh = Date.now() - lastEmotion.ts <= MINDSENCE.emotionMaxAgeMs;
    return fresh && lastEmotion.confidence >= MINDSENCE.emotionMinConfidence ? lastEmotion : null;
}

// What else the voice showed this turn (pitch / loudness / pace compared with this person's own usual voice, laughter, sighs).
function getFreshVoiceCues() {
    if (!lastVoiceCues || Date.now() - lastVoiceCues.ts > MINDSENCE.emotionMaxAgeMs) return null;
    return (lastVoiceCues.cues.length || lastVoiceCues.events.length) ? lastVoiceCues : null;
}

function setEmotionBadge(emotion) {
    const badge = document.getElementById('emotion-badge');
    if (!badge) return;
    clearTimeout(emotionBadgeTimer);
    if (!emotion) { badge.classList.add('hidden'); return; }
    badge.textContent = `VOICE: ${emotion.label.toUpperCase()} ${Math.round(emotion.confidence * 100)}%`;
    badge.classList.remove('hidden');
    emotionBadgeTimer = setTimeout(() => badge.classList.add('hidden'), MINDSENCE.emotionMaxAgeMs);
}

// Take the voice reading that came with a finished turn. "unknown" is the model saying it cannot tell: that is kept as
// "no reading", never turned into a guess.
function applyVoiceReading(m) {
    const e = m && m.emotion;
    if (e && e.label && e.label !== "unknown") {
        lastEmotion = { label: e.label, confidence: typeof e.confidence === "number" ? e.confidence : 0, scores: e.scores || {}, ts: Date.now() };
    } else { lastEmotion = null; }
    setEmotionBadge(getFreshEmotion());
    const p = (m && m.prosody) || {};
    lastVoiceCues = { cues: Array.isArray(p.cues) ? p.cues.slice(0, 4) : [], events: Array.isArray(m && m.events) ? m.events.slice(0, 3) : [], ts: Date.now() };
}

// ---------------------------------------------------------------- capture (AudioWorklet)
// Resamples whatever rate the microphone runs at to 16 kHz and hands over 512-sample (32 ms) frames.
const LIVE_WORKLET = `
class MsCapture extends AudioWorkletProcessor {
  constructor() { super(); this.r = sampleRate / 16000; this.pos = 0; this.last = 0; this.lp = 0;
    this.hpPrevIn = 0; this.hpPrevOut = 0;
    this.hpA = 1 / (1 + 2 * Math.PI * 85 / sampleRate);
    this.a = Math.min(1, 2 * Math.PI * 7000 / sampleRate); this.buf = new Float32Array(512); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    const len = ch.length, x = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const hp = this.hpA * (this.hpPrevOut + ch[i] - this.hpPrevIn);
      this.hpPrevIn = ch[i]; this.hpPrevOut = hp;
      this.lp += this.a * (hp - this.lp);
      x[i] = this.r > 1 ? this.lp : hp;
    }
    let pos = this.pos;
    while (pos < len - 1) {
      const i = Math.floor(pos), f = pos - i;
      const v = (1 - f) * (i < 0 ? this.last : x[i]) + f * x[i + 1];
      this.buf[this.n++] = Math.max(-1, Math.min(1, v)) * 32767;
      if (this.n === 512) { this.port.postMessage(this.buf.buffer.slice(0)); this.n = 0; }
      pos += this.r;
    }
    this.pos = pos - len; this.last = x[len - 1];
    return true;
  }
}
registerProcessor('ms-capture', MsCapture);`;

const live = { generation: 0, peak: 0, noiseFloor: 0, gate: 1, lastSound: 0, muted: false, hearing: false, caption: "", ws: null, ctx: null, node: null, stream: null, src: null, sink: null, aiSent: null, poll: null,
               duck: false, duckTimer: null, retries: 0, retryTimer: null, lang: null, ready: false };

function liveSupported() {
    const AC = (typeof AudioContext !== "undefined" && AudioContext) || (typeof webkitAudioContext !== "undefined" && webkitAudioContext);
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && AC && AC.prototype && "audioWorklet" in AC.prototype
              && typeof WebSocket !== "undefined" && window.location.protocol !== "file:");
}

// The recognizer follows the picker, not the last thing that was heard: one wrong guess must not stick.
function pickedLang() { return typeof uiLang === "string" ? uiLang : "en"; }

function liveSocketUrl() {
    const u = new URL(MINDSENCE.backendUrl || window.location.origin);
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    u.pathname = "/live";
    u.search = "lang=" + encodeURIComponent(pickedLang());
    return u.toString();
}

function liveSend(obj) { if (live.ws && live.ws.readyState === 1) live.ws.send(JSON.stringify(obj)); }

// The server needs to know when Mindsence is talking (it listens harder for an interruption then), and which language to expect.
function liveSyncState() {
    renderLiveStatus();
    if (live.stream) showMicHint(!live.muted && Date.now() - live.lastSound > 5500 ? "quiet" : "");
    if (!live.ready) return;
    const speaking = typeof speech !== "undefined" ? (speech.sources.size > 0 || !nexusVoicePlayer.paused) : (typeof isSpeakingNow === "function" && isSpeakingNow());
    const lang = pickedLang();
    if (speaking !== live.aiSent || lang !== live.lang) {
        live.aiSent = speaking; live.lang = lang;
        liveSend({ type: "config", ai_speaking: speaking, lang });
    }
}
function liveAfterSpeech() { if (isLiveModeActive) liveSyncState(); }      // called by tts.js when Mindsence finishes speaking

const liveWords = {
    en: { connecting: "Connecting…", preparing: "Preparing voice…", listening: "Listening", hearing: "I hear you", thinking: "Thinking…", speaking: "Speaking", muted: "Mic off", mute: "Mute", unmute: "Unmute", end: "End", blocked: "Allow microphone access to talk.", error: "Voice unavailable. Try again.", reconnect: "Reconnecting…" },
    hi: { connecting: "जुड़ रहा है…", preparing: "आवाज़ तैयार हो रही है…", listening: "सुन रहा हूँ", hearing: "बोलते रहिए", thinking: "सोच रहा हूँ…", speaking: "बोल रहा हूँ", muted: "माइक बंद", mute: "माइक बंद करें", unmute: "माइक चालू करें", end: "समाप्त", blocked: "बात करने के लिए माइक की अनुमति दें।", error: "आवाज़ उपलब्ध नहीं है। फिर कोशिश करें।", reconnect: "फिर जुड़ रहा है…" },
    kn: { connecting: "ಸಂಪರ್ಕಿಸುತ್ತಿದೆ…", preparing: "ಧ್ವನಿ ಸಿದ್ಧವಾಗುತ್ತಿದೆ…", listening: "ಕೇಳುತ್ತಿದ್ದೇನೆ", hearing: "ಮಾತು ಮುಂದುವರಿಸಿ", thinking: "ಯೋಚಿಸುತ್ತಿದ್ದೇನೆ…", speaking: "ಮಾತನಾಡುತ್ತಿದ್ದೇನೆ", muted: "ಮೈಕ್ ಆಫ್", mute: "ಮೈಕ್ ಆಫ್", unmute: "ಮೈಕ್ ಆನ್", end: "ಮುಗಿಸಿ", blocked: "ಮಾತನಾಡಲು ಮೈಕ್‌ಗೆ ಅನುಮತಿ ನೀಡಿ.", error: "ಧ್ವನಿ ಲಭ್ಯವಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.", reconnect: "ಮರುಸಂಪರ್ಕಿಸುತ್ತಿದೆ…" }
};
const micHints = {
    en: {
        permission: "Allow microphone access in Chrome to start talking.",
        blocked: "Microphone blocked. Open Chrome’s site controls beside the address, allow Microphone, then try again.",
        missing: "Microphone unavailable. Check the connection and Windows sound input, then try again.",
        quiet: "No input detected. Check your mute switch and the Windows sound input.",
        offline: "Voice server unavailable. Check that run.bat is running, then try again.",
    },
    hi: {
        permission: "बात करने के लिए Chrome में माइक की अनुमति दें।",
        blocked: "Chrome में पते के पास साइट सेटिंग खोलें, माइक की अनुमति दें और फिर कोशिश करें।",
        missing: "माइक उपलब्ध नहीं है। कनेक्शन और Windows में साउंड इनपुट जाँचें।",
        quiet: "आवाज़ नहीं आ रही है। माइक का म्यूट बटन और Windows में साउंड इनपुट जाँचें।",
        offline: "वॉइस सर्वर नहीं मिला। जाँचें कि run.bat चल रहा है।",
    },
    kn: {
        permission: "ಮಾತನಾಡಲು Chrome ನಲ್ಲಿ ಮೈಕ್‌ಗೆ ಅನುಮತಿ ನೀಡಿ.",
        blocked: "Chrome ವಿಳಾಸದ ಪಕ್ಕದ ಸೈಟ್ ಸೆಟ್ಟಿಂಗ್‌ನಲ್ಲಿ ಮೈಕ್‌ಗೆ ಅನುಮತಿ ನೀಡಿ, ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.",
        missing: "ಮೈಕ್ ಲಭ್ಯವಿಲ್ಲ. ಸಂಪರ್ಕ ಮತ್ತು Windows ಧ್ವನಿ ಇನ್‌ಪುಟ್ ಪರಿಶೀಲಿಸಿ.",
        quiet: "ಧ್ವನಿ ಬರುತ್ತಿಲ್ಲ. ಮೈಕ್ ಮ್ಯೂಟ್ ಆಗಿದೆಯೇ ಮತ್ತು Windows ಧ್ವನಿ ಇನ್‌ಪುಟ್ ನೋಡಿ.",
        offline: "ಧ್ವನಿ ಸರ್ವರ್ ಲಭ್ಯವಿಲ್ಲ. run.bat ಚಾಲನೆಯಲ್ಲಿದೆಯೇ ನೋಡಿ.",
    }
};
const micNotice = document.getElementById("mic-notice");
function micWords() { return micHints[typeof uiLang === "string" ? uiLang : "en"] || micHints.en; }
function showMicHint(key) {
    if (!micNotice) return;
    const text = key ? micWords()[key] || voiceWords().error : "";
    if (micNotice.textContent !== text) micNotice.textContent = text;
    micNotice.hidden = !text;
}
function micFailure(key) {
    stopLive();
    showMicHint(key);
}
// Measure the raw 16 kHz signal, track the ambient noise floor, attenuate idle room noise,
// and apply bounded gain with strict Int16 clamping so loud first syllables never wrap or clip.
function sendMicFrame(buffer) {
    if (live.muted) return;
    const samples = new Float32Array(buffer);
    let peak = 0, sumSq = 0;
    for (let i = 0; i < samples.length; i++) {
        const a = Math.abs(samples[i]);
        if (a > peak) peak = a;
        sumSq += samples[i] * samples[i];
    }
    const rms = Math.sqrt(sumSq / samples.length);
    if (!live.noiseFloor) {
        live.noiseFloor = Math.max(20, Math.min(1200, rms));
    } else if (rms < live.noiseFloor) {
        live.noiseFloor = live.noiseFloor * 0.90 + rms * 0.10;
    } else if (rms < live.noiseFloor * 1.75) {
        live.noiseFloor = live.noiseFloor * 0.992 + rms * 0.008;
    }
    live.noiseFloor = Math.max(15, Math.min(1800, live.noiseFloor));
    const snr = rms / Math.max(live.noiseFloor, 15);
    const gateTarget = snr >= 1.35 ? 1.0 : 0.25;
    live.gate += (gateTarget - live.gate) * (gateTarget > live.gate ? 0.55 : 0.12);

    live.peak = Math.max(peak, live.peak * 0.93);
    if (peak > 12) live.lastSound = Date.now();
    if (!live.ready || live.ws?.readyState !== 1 || live.ws.bufferedAmount >= 32000) return;

    // Never boost background noise: anchor AGC above the noise floor and cap at 4.5x.
    const refLevel = Math.max(live.peak, live.noiseFloor * 3.0, 450);
    const gain = Math.max(1, Math.min(4.5, 3200 / refLevel)) * live.gate;
    const pcm = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
        const scaled = samples[i] * gain;
        pcm[i] = scaled > 32767 ? 32767 : (scaled < -32767 ? -32767 : Math.round(scaled));
    }
    live.ws.send(pcm.buffer);
}

function voiceWords() { return liveWords[typeof uiLang === "string" ? uiLang : "en"] || liveWords.en; }
const liveStatus = document.getElementById("live-status");
const liveMute = document.getElementById("live-mute");
const liveEnd = document.getElementById("live-end");
function renderLiveStatus() {
    if (!liveStatus || !isLiveModeActive) return;
    const words = voiceWords();
    const talking = typeof speech !== "undefined" && (speech.sources.size || !nexusVoicePlayer.paused);
    const state = !live.ready ? (live.preparing ? "preparing" : (live.retries ? "reconnect" : "connecting")) : live.muted ? "muted" :
        live.hearing ? "hearing" : talking ? "speaking" :
        ((typeof receiving !== "undefined" && receiving) || (typeof speech !== "undefined" && speech.active)) ? "thinking" : "listening";
    if (liveStatus.dataset.state === state && liveStatus.dataset.lang === document.documentElement.lang && liveStatus.dataset.mute === String(live.muted)) return;
    liveStatus.dataset.state = state;
    liveStatus.dataset.lang = document.documentElement.lang;
    liveStatus.dataset.mute = String(live.muted);
    document.getElementById("live-label").textContent = words[state];
    liveMute.textContent = live.muted ? words.unmute : words.mute;
    liveMute.setAttribute("aria-pressed", String(live.muted));
    liveEnd.textContent = words.end;
    liveVoiceBtn.setAttribute("aria-label", words.end);
    messageInput.placeholder = state === "listening" ? t("listen") : words[state];
}
function clearCaption() {
    if (live.caption && messageInput.value === live.caption) messageInput.value = "";
    live.caption = "";
}
if (typeof window !== "undefined") {
    window.getMicAnalyser = () => (isLiveModeActive && !live.muted && live.analyser) ? live.analyser : null;
}

function setLiveUi(on) {
    liveVoiceBtn.classList.toggle("live-active", on);
    liveVoiceBtn.setAttribute("aria-pressed", String(on));
    liveVoiceBtn.setAttribute("aria-label", on ? voiceWords().end : t("micTip"));
    liveVoiceBtn.innerHTML = on ? '<span class="live-stop-icon" aria-hidden="true"></span>' : '<i class="fas fa-microphone"></i>';
    messageInput.placeholder = on ? t("listen") : t("ph");
    if (liveStatus) { liveStatus.hidden = !on; liveStatus.dataset.state = ""; }
    if (on) renderLiveStatus();
}
liveMute?.addEventListener("click", () => {
    live.muted = !live.muted;
    live.lastSound = Date.now();
    live.peak = 0;
    live.noiseFloor = 0;
    live.gate = 1;
    live.stream?.getAudioTracks().forEach(track => { track.enabled = !live.muted; });
    if (live.muted) {
        liveSend({ type: "discard" });
        live.hearing = false;
        clearCaption();
        if (live.duck) resumeAfterDuck();
    }
    renderLiveStatus();
});
liveEnd?.addEventListener("click", stopLive);
document.addEventListener("ms-lang", () => {
    if (isLiveModeActive) {
        live.hearing = false;
        clearCaption();
        liveSyncState();
    } else liveVoiceBtn.setAttribute("aria-label", t("micTip"));
});
window.addEventListener("pagehide", () => { if (isLiveModeActive) stopLive(); });

async function startLive() {
    const generation = ++live.generation;
    if (typeof companion !== "undefined") companion.awaiting = null;
    live.muted = live.hearing = false;
    isLiveModeActive = true;
    setLiveUi(true);
    showMicHint("permission");
    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
        if (generation !== live.generation) { stream.getTracks().forEach(tr => tr.stop()); return; }
        live.stream = stream;
        showMicHint("");
        live.peak = 0;
        live.noiseFloor = 0;
        live.gate = 1;
        live.lastSound = Date.now();
        stream.getAudioTracks().forEach(track => {
            track.enabled = !live.muted;
            track.onended = () => { if (generation === live.generation) micFailure("missing"); };
        });
        const AC = window.AudioContext || window.webkitAudioContext;
        live.ctx = new AC({ latencyHint: "interactive" });
        live.startTimer = setTimeout(() => { if (generation === live.generation) micFailure("error"); }, 10000);
        await live.ctx.resume();
        if (generation !== live.generation) return;
        const url = URL.createObjectURL(new Blob([LIVE_WORKLET], { type: "text/javascript" }));
        try { await live.ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
        if (generation !== live.generation) return;
        live.src = live.ctx.createMediaStreamSource(live.stream);
        if (typeof live.ctx.createAnalyser === "function") {
            live.analyser = live.ctx.createAnalyser();
            live.analyser.fftSize = 512;
            live.analyser.smoothingTimeConstant = 0.6;
            live.analyser.minDecibels = -85;
            live.analyser.maxDecibels = -18;
            live.src.connect(live.analyser);
        }
        live.node = new AudioWorkletNode(live.ctx, "ms-capture");
        live.sink = live.ctx.createGain(); live.sink.gain.value = 0;            // keeps the graph running without playing the mic back
        live.src.connect(live.node); live.node.connect(live.sink); live.sink.connect(live.ctx.destination);
        clearTimeout(live.startTimer);
        live.node.onprocessorerror = () => { if (generation === live.generation) micFailure("error"); };
        live.node.port.onmessage = e => { if (generation === live.generation) sendMicFrame(e.data); };
        connectLive();
        live.poll = setInterval(liveSyncState, 100);
    } catch (err) {
        if (generation !== live.generation) return;
        console.error("Live voice could not start:", err);
        micFailure(err?.name === "NotAllowedError" ? "blocked" :
            ["NotFoundError", "NotReadableError", "OverconstrainedError"].includes(err?.name) ? "missing" : "error");
    }
}

function connectLive() {
    if (!isLiveModeActive) return;
    const ws = new WebSocket(liveSocketUrl());
    ws.binaryType = "arraybuffer";
    live.startTimer = setTimeout(() => { if (live.ws === ws && !live.ready) ws.close(); }, 45000);
    live.ws = ws; live.ready = false; live.aiSent = null;
    ws.onmessage = (ev) => { if (live.ws === ws && typeof ev.data === "string") { try { onLiveMessage(JSON.parse(ev.data)); } catch (e) { console.warn("bad live message", e); } } };
    ws.onclose = () => {
        if (!isLiveModeActive || live.ws !== ws) return;
        clearTimeout(live.startTimer);
        recognitionRunning = live.ready = live.hearing = false;
        clearCaption();
        if (live.duck) resumeAfterDuck();
        if (live.retries >= 5) { micFailure("offline"); return; }
        // Automatic recovery: reconnect with a short, growing delay. The person only sees the placeholder change.
        messageInput.placeholder = voiceWords().reconnect;
        const delay = Math.min(4000, 400 * Math.pow(2, live.retries++));
        live.retryTimer = setTimeout(connectLive, delay);
    };
    ws.onerror = () => { /* onclose follows */ };
}

function stopLive() {
    ++live.generation;
    clearTimeout(live.startTimer);
    showMicHint("");
    clearCaption();
    if (isLiveModeActive && typeof stopAI === "function") {
        stopAI();
        applyVoiceReading(null);
    }
    live.hearing = live.muted = live.preparing = false;
    isLiveModeActive = false; recognitionRunning = false; live.ready = false;
    clearInterval(live.poll); clearTimeout(live.retryTimer); clearTimeout(live.duckTimer);
    if (live.duck) resumeAfterDuck();
    const ws = live.ws; live.ws = null;
    if (ws) { try { ws.close(); } catch (e) { /* closed */ } }
    try { live.node && (live.node.port.onmessage = null); live.src && live.src.disconnect(); live.node && live.node.disconnect(); live.analyser && live.analyser.disconnect(); } catch (e) { /* ignore */ }
    if (live.stream) live.stream.getTracks().forEach(tr => tr.stop());
    if (live.ctx) { try { live.ctx.close(); } catch (e) { /* ignore */ } }
    live.stream = live.ctx = live.node = live.src = live.sink = live.analyser = null; live.retries = 0;
    setLiveUi(false);
    if (typeof unmuteAfterSpeech === "function") unmuteAfterSpeech();
}

// ---------------------------------------------------------------- what the server tells us
function duckAI() {                      // instant silence; nothing is thrown away until we know it was really the person
    if (live.duck) return;
    live.duck = true;
    if (typeof pauseSpeechOutput === "function") pauseSpeechOutput();
    clearTimeout(live.duckTimer);
    live.duckTimer = setTimeout(() => { if (live.duck && !live.hearing) resumeAfterDuck(); }, 6000);   // never stay silent if nothing follows
}
function resumeAfterDuck() {
    live.duck = false; clearTimeout(live.duckTimer);
    if (typeof resumeSpeechOutput === "function") resumeSpeechOutput();
}

function onLiveMessage(m) {
    if (live.muted && !["ready", "error"].includes(m.type)) return;
    switch (m.type) {
        case "status":
            if (m.state === "preparing" && !live.ready) {
                live.preparing = true;
                clearTimeout(live.startTimer);
                live.startTimer = setTimeout(() => { if (live.ws && !live.ready) live.ws.close(); }, 120000);
                renderLiveStatus();
            }
            break;
        case "ready":
            clearTimeout(live.startTimer);
            live.preparing = false;
            live.ready = true; live.retries = 0; recognitionRunning = true;
            messageInput.placeholder = t("listen");
            liveSyncState();
            break;
        case "vad":
            live.hearing = !!m.speaking;
            if (live.hearing && typeof isSpeakingNow === "function" && isSpeakingNow()) duckAI();
            if (!live.hearing) {
                clearCaption();
                if (live.duck) resumeAfterDuck();
            }
            renderLiveStatus();
            break;
        case "interrupt":
            if (typeof isSpeakingNow === "function" && isSpeakingNow()) duckAI();
            break;
        case "interrupt_cancel":
            if (live.duck) resumeAfterDuck();
            break;
        case "partial":
            if (!m.text || !/[\p{L}\p{N}]/u.test(m.text) || m.backchannel) break;
            if (typeof isSpeakingNow === "function" && isSpeakingNow() && typeof looksLikeOwnVoice === "function" && looksLikeOwnVoice(m.text)) break;
            if (!messageInput.value || messageInput.value === live.caption) messageInput.value = live.caption = m.text;
            if (typeof prefetchTextSentiment === "function" && !(typeof detectCrisis === "function" && detectCrisis(m.text))) prefetchTextSentiment(m.text);   // ready by the time the turn ends
            break;
        case "dropped":                                        // only "hmm" / "um": they are thinking, nothing to send
            clearCaption();
            if (live.duck) resumeAfterDuck();
            break;
        case "final":
            onLiveFinal(m);
            break;
        case "error":
            console.warn("Live voice:", m.message);
            if (/^(voice engine not ready|listening failed)/.test(String(m.message))) {
                micFailure("error");
            }
            if (m.message === "unauthenticated" && typeof onUnauthenticated === "function") { stopLive(); onUnauthenticated(); }
            break;
        default: break;
    }
}

// "yeah" can also be the answer to a question Mindsence just asked; then it must be sent, not treated as a nod.
function lastReplyAskedSomething() {
    try {
        const last = [...chatHistory].reverse().find(x => x.role === "assistant");
        return !!last && /[?？]\s*[\p{Extended_Pictographic}\s"')\]]*$/u.test(String(last.content || "").trim());
    } catch (e) { return false; }
}

function onLiveFinal(m) {
    const text = String(m.text || "").trim();
    const speaking = typeof isSpeakingNow === "function" && isSpeakingNow();
    if (!text || !/[\p{L}\p{N}]/u.test(text) || (speaking && typeof looksLikeOwnVoice === "function" && looksLikeOwnVoice(text))) {
        // Mindsence heard itself (or nothing): let it carry on and keep listening.
        clearCaption();
        if (live.duck) resumeAfterDuck();
        return;
    }
    if (m.backchannel && speaking && !lastReplyAskedSomething()) {
        // "mm-hmm", "yeah", "I see" over Mindsence's voice means "go on": it is not an interruption. Mindsence carries on from
        // exactly where it was paused, and the acknowledgment is not sent as a message.
        clearCaption();
        if (live.duck) resumeAfterDuck();
        return;
    }
    clearCaption();
    applyVoiceReading(m);
    if (speaking || (typeof receiving !== "undefined" && receiving)) {
        // The person is talking over Mindsence: it stops; only what they actually heard stays in its memory.
        if (typeof heardSpeechText === "function") {
            const heard = heardSpeechText();
            if (typeof receiving === "undefined" || receiving || typeof speech === "undefined") window.__liveHeard = heard;
            else if (speech.active && typeof chatHistory !== "undefined" && chatHistory.at(-1)?.role === "assistant" && speech.historyEntry === chatHistory.at(-1)) {
                if (heard) chatHistory.at(-1).content = heard;
                else chatHistory.pop();
            }
        }
        if (typeof stopAI === "function") stopAI();
    }
    if (live.duck) resumeAfterDuck();
    const generation = live.generation;
    // Let the stopped reply finish unwinding first (its history entry must land BEFORE the new message), then send.
    let tries = 0;
    const send = () => {
        if (generation !== live.generation || live.muted) return;
        if (typeof receiving !== "undefined" && receiving && tries++ < 40) return setTimeout(send, 25);
        const draft = messageInput.value;
        messageInput.value = text;
        live.submitting = true;
        try { document.getElementById("sendButton").click(); } finally { live.submitting = false; }
        if (draft) { messageInput.value = draft; messageInput.dispatchEvent(new Event("input")); }
    };
    setTimeout(send, 30);
}

// ---------------------------------------------------------------- button and keyboard
// Alt+V anywhere starts/stops live voice. A focused button can still be activated with Space/Enter like any button.
// There is deliberately NO bare-Space shortcut: the microphone only turns on from an unambiguous action.
document.addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || liveVoiceBtn.style.display === "none") return;
    if (typeof authLocked === "function" && authLocked()) return;
    if (typeof isArcadeActive !== "undefined" && (isArcadeActive || isRoomsActive)) return;
    if (document.querySelector("#help-modal:not(.hidden), #about-modal:not(.hidden)")) return;
    if (!(e.altKey && e.code === "KeyV")) return;
    e.preventDefault();
    liveVoiceBtn.click();
});

if (!liveSupported()) {
    liveVoiceBtn.style.display = "none";
} else {
    liveVoiceBtn.addEventListener("click", () => {
        if (isLiveModeActive) { stopLive(); return; }
        if (typeof stopAI === "function") stopAI();      // pressing the mic is an interruption
        startLive();
    });
}
