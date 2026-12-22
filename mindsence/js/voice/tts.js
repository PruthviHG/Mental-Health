// ==========================================
// --- NEURAL TTS WITH SENTENCE STREAMING (low latency) ---
// Speech starts after the FIRST clause. While clip N plays, clip N+1 is already being synthesized and decoded.
// Clips are decoded in the browser, their silent edges trimmed, and scheduled back to back on one Web Audio
// timeline: no gap between sentences and no per-clip media start-up delay. If Web Audio is unavailable the
// old <audio> element path plays the same clips, so speech never breaks.
// ==========================================
const nexusVoicePlayer = new Audio();

const speech = {
    session: 0,          // bumped on every stop/start; stale loops and fetches bail out
    loopSession: -1,
    queue: [],           // [{ text, blob: Promise<Blob> }]
    log: [],             // clips on the playback timeline: [{ text, startAt, endAt }] (what has been heard, see heardSpeechText)
    consumed: 0,         // characters of the raw reply already turned into chunks
    acc: "",             // sentences waiting to reach the minimum chunk size
    chunkCount: 0,
    ended: false,        // no more text is coming for this reply
    wake: null,          // resolver for "new item or end arrived"
    stopWaiter: null,    // resolver for the clip that is currently playing
    muted: false,        // ambient music is ducked while we speak
    controllers: new Set(),
    sources: new Set(),  // Web Audio clips scheduled or playing
    nextStart: 0,        // AudioContext time at which the next clip should begin (gapless)
    active: false,       // true from the first queued clip until the reply has been spoken (or stopped)
    spoken: "",          // the text of the current reply, kept so the microphone can tell Mindsence's own voice from the person's
    endedAt: 0,          // when speech last ended or was stopped (the tail of the sound can still reach the microphone)
    drainResolve: null   // resolver for "everything scheduled has finished"
};

const SPEECH_FIRST_CHUNK_MIN = 14;   // start talking as soon as the first sentence is ready
const SPEECH_FIRST_CLAUSE_MIN = 24;  // ...or as soon as the first clause (up to a comma) is ready, if that is faster
const SPEECH_NEXT_CHUNK_MIN = 30;    // later chunks are merged a bit to avoid choppy speech

function _speechLang() { return (typeof convLang !== 'undefined') ? convLang : 'en'; }

// The voice must match the text it reads: a small model sometimes answers in English to a Hindi message, and an
// Indic voice reading English (or the reverse) sounds broken or stays silent.
function voiceLangFor(text) {
    if (/[\u0C80-\u0CFF]/.test(text)) return "kn";
    if (/[\u0900-\u0963]/.test(text)) return "hi";
    if (/[a-zA-Z]/.test(text)) return "en";
    return _speechLang();
}

function cleanForSpeech(text) {
    // English filler sounds only make sense in an English voice; other voices just skip the cues.
    const en = _speechLang() === 'en';
    if (!en) text = text.replace(/\[(sigh|hmm|ahh|oh|laugh)\]/gi, ' ');
    return text
        .replace(/\[sigh\]/gi, ' haah... ')
        .replace(/\[hmm\]/gi, ' Hmm... ')
        .replace(/\[ahh\]/gi, ' Ahh... ')
        .replace(/\[oh\]/gi, ' Oh... ')
        .replace(/\[laugh\]/gi, ' heh... ')
        .replace(/\[.*?\]|\*.*?\*/g, '')
        .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')   // emoji (incl. 🤍), keeps normal punctuation
        .replace(/\s+/g, ' ')
        .trim();
}

// The microphone is never closed while Mindsence talks (see js/voice/voice.js), so there is nothing to restart:
// this only tells the live connection that the voice has finished.
function resumeListening() {
    if (typeof liveAfterSpeech === 'function') liveAfterSpeech();
}

// ---- microphone vs. Mindsence's own voice ----
// While Mindsence talks, the mic may hear the speakers. Whatever it hears that matches what is being said is ignored;
// anything else is the person talking over it, and that always wins (see bargeIn in voice.js).
function isSpeakingNow() { return speech.active || !!llmAbortController || (speech.spoken && Date.now() - speech.endedAt < 1200); }
function _speechTokens(text) {
    const s = String(text || "").normalize("NFKC").toLowerCase().replace(/[\p{P}\p{S}]+/gu, " ").trim();
    if (!s) return [];
    if (/[぀-ヿ一-鿿]/.test(s)) {                    // Chinese / Japanese have no spaces: compare pairs of characters
        const c = [...s.replace(/\s/g, "")], out = [];
        for (let i = 0; i < c.length - 1; i++) out.push(c[i] + c[i + 1]);
        return out.length ? out : c;
    }
    return s.split(/\s+/);
}
function _oneEdit(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { i++; j++; continue; }
        if (++edits > 1) return false;
        if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
}
// True when `heard` is (most likely) Mindsence's own voice coming back through the microphone.
function looksLikeOwnVoice(heard) {
    if (!isSpeakingNow()) return false;
    const toks = _speechTokens(heard);
    if (!toks.length) return true;
    if (toks.length === 1 && (toks[0].length <= 4 || /^(नहीं|रुको|रुकिए|बस|ನಿಲ್ಲಿ|ನಿಲ್ಲಿಸಿ|ಬೇಡ|ಸಾಕು|ಇಲ್ಲ)$/.test(toks[0]))) return false;      // "stop", "wait", "no": short words are the person
    const audible = _speechCtx && speech.log.length
        ? speech.log.filter(x => x.startAt <= _speechCtx.currentTime && x.endAt > _speechCtx.currentTime - 6).map(x => x.text).join(" ")
        : speech.spoken;
    const spoken = new Set(_speechTokens(audible)), list = [...spoken];
    let hit = 0;
    for (const t of toks) if (spoken.has(t) || (t.length >= 5 && list.some(w => _oneEdit(w, t)))) hit++;
    return hit / toks.length >= 0.6;
}

// How much faster than normal to ask the voice engine to speak: more when sentences are piling up behind the one playing.
function speechExtraRate() {
    const behind = speech.queue.length + (speech.sources.size ? 1 : 0);
    if (typeof isLiveModeActive !== "undefined" && isLiveModeActive) {
        const cues = typeof getFreshVoiceCues === "function" && getFreshVoiceCues();
        return cues && cues.cues.some(c => /slower|quieter/.test(c)) ? -9 : -4;
    }
    return Math.min(18, behind * 6);
}

// How the voice leans toward the person's mood (a little slower and softer for a sad or tense voice, lighter for a happy one).
// Uses the voice reading if there is a fresh one, otherwise the mood of their words. Never invented: no reading, no change.
function speechEmotion() {
    const e = (typeof getFreshEmotion === 'function') ? getFreshEmotion() : null;
    if (e && e.label !== "neutral") return e.label;
    const s = (typeof getFreshSentiment === 'function') ? getFreshSentiment() : null;
    return s ? (s.label === 'negative' ? 'sad' : s.label === 'positive' ? 'happy' : null) : null;
}

function fetchSpeech(text, ctrl, streaming) {
    speech.controllers.add(ctrl);
    ttsAbortController = ctrl;          // kept for stopAI() compatibility
    return fetch(`${LOCAL_BACKEND_URL}/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({ text: text.slice(0, 900), lang: voiceLangFor(text), rate: speechExtraRate(), emotion: speechEmotion(), live: streaming })
    }).then(res => {
        if (res.status === 401 && typeof onUnauthenticated === "function") onUnauthenticated();
        if (!res.ok) throw new Error("TTS request failed");
        return streaming ? res : res.blob();
    });
}

// ----- Web Audio engine -----
let _speechCtx = null;
function speechAudioContext() {
    if (_speechCtx) return _speechCtx;
    const AC = (typeof AudioContext !== 'undefined' && AudioContext) || (typeof webkitAudioContext !== 'undefined' && webkitAudioContext);
    if (!AC) return null;
    try { _speechCtx = new AC({ latencyHint: 'interactive' }); } catch (e) { try { _speechCtx = new AC(); } catch (e2) { _speechCtx = null; } }
    return _speechCtx;
}
// Browsers only let audio start after a click or key press. Do the unlock on the first one, so the first reply is not silent.
function unlockSpeechAudio() {
    const ctx = speechAudioContext();
    if (!outputPaused && ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
}
if (typeof document !== 'undefined') {
    ['pointerdown', 'keydown', 'touchend'].forEach(ev => document.addEventListener(ev, unlockSpeechAudio, { passive: true }));
}

// Synthesized clips carry a little silence at both ends; played one after another that is an audible pause.
// Returns [startIndex, endIndex) of the audible part (keeps a short pad so soft starts and endings are not cut).
function audibleRange(samples, sampleRate) {
    const thr = 0.012, n = samples.length;
    let a = 0, b = n;
    while (a < n && Math.abs(samples[a]) < thr) a++;
    if (a === n) return [0, n];                                   // all quiet: leave it alone
    while (b > a && Math.abs(samples[b - 1]) < thr) b--;
    const padStart = Math.round(sampleRate * 0.012), padEnd = Math.round(sampleRate * 0.035), maxTrimStart = Math.round(sampleRate * 0.4);
    a = Math.min(Math.max(0, a - padStart), maxTrimStart);       // never trim more than 0.4 s from the start
    b = Math.min(n, b + padEnd);
    return [a, Math.max(b, a + 1)];
}

async function decodeSpeech(blob) {
    const ctx = speechAudioContext();
    if (!ctx || typeof ctx.decodeAudioData !== 'function') throw new Error('no web audio');
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const [a, b] = audibleRange(buf.getChannelData(0), buf.sampleRate);
    if (a === 0 && b >= buf.length) return buf;
    const out = ctx.createBuffer(buf.numberOfChannels, b - a, buf.sampleRate);
    for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(a, b), c);
    return out;
}

function _drainDone() {
    if (speech.sources.size === 0 && speech.drainResolve) { const r = speech.drainResolve; speech.drainResolve = null; r(); }
}
// Resolves when every scheduled clip has finished playing (or immediately if nothing is scheduled or speech was stopped).
function drainScheduled() {
    if (speech.sources.size === 0) return Promise.resolve();
    return new Promise(resolve => { speech.drainResolve = resolve; });
}

// The reply text streams in far faster than anyone can speak it. The voice engine speaks faster (up to ~+18%) when
// sentences are waiting, so voice and text finish closer together without changing the pitch.
function speechPace() { return 1; }     // speed is set by the voice engine (see speechExtraRate): playbackRate would change the pitch

let _speechAnalyser = null, _speechAnalyserCtx = null;
function _getOrCreateSpeechAnalyser(ctx) {
    if (!ctx || typeof ctx.createAnalyser !== "function") return null;
    if (_speechAnalyser && _speechAnalyserCtx === ctx) return _speechAnalyser;
    try {
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        an.smoothingTimeConstant = 0.62;
        an.minDecibels = -85;
        an.maxDecibels = -15;
        an.connect(ctx.destination);
        _speechAnalyser = an;
        _speechAnalyserCtx = ctx;
        return an;
    } catch (e) { return null; }
}
if (typeof window !== "undefined") {
    window.getSpeechAnalyser = () => (speech.sources.size > 0 && _speechAnalyser) ? _speechAnalyser : null;
}

// Put a decoded clip on the timeline right after the previous one. Returns false if the context cannot play right now.
async function scheduleBuffer(buf, text, session = speech.session, clip = null) {
    const ctx = speechAudioContext();
    if (!ctx) return false;
    if (!outputPaused && ctx.state !== 'running') {
        try { await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 250))]); } catch (e) { /* ignore */ }
        if (ctx.state !== 'running') return false;                 // still locked: caller uses the <audio> path
    }
    if (outputPaused) await waitForOutput();
    if (session !== speech.session || outputPaused) return false;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const pace = speechPace();
    src.playbackRate.value = pace;
    const speechAn = _getOrCreateSpeechAnalyser(ctx);
    src.connect(speechAn || ctx.destination);
    const previous = speech.log.at(-1)?.text || "";
    const pause = /[.!?।॥…]$/.test(previous) ? 0.145 : /[,;:]$/.test(previous) ? 0.055 : 0;
    const startAt = Math.max(ctx.currentTime + (clip && !clip.entry ? 0.065 : 0.015),
        speech.nextStart + (previous && !clip?.entry ? pause : 0));
    speech.nextStart = startAt + buf.duration / pace;
    if (clip?.entry) clip.entry.endAt = speech.nextStart;
    else {
        const entry = { text, startAt, endAt: speech.nextStart, streaming: !!clip };
        speech.log.push(entry);
        if (clip) clip.entry = entry;
    }
    speech.sources.add(src);
    src.onended = () => { speech.sources.delete(src); try { src.disconnect(); } catch (e) { /* ignore */ } _drainDone(); };
    src.start(startAt);
    if (typeof liveSyncState === "function" && isLiveModeActive) liveSyncState();
    return true;
}

// A fetch may split a 16-bit sample between reads. Schedule ~85 ms buffers on a single timeline.
async function playPcm(response, item, session) {
    const rate = Number(response.headers.get("X-PCM-Rate"));
    if (rate !== 24000 || !response.body) throw new Error("Unexpected voice format");
    const reader = response.body.getReader();
    const ctx = speechAudioContext();
    const packet = new Uint8Array(4096);
    let used = 0;
    async function flush() {
        const audio = ctx.createBuffer(1, used / 2, rate);
        const samples = audio.getChannelData(0);
        const data = new DataView(packet.buffer);
        for (let i = 0; i < samples.length; ++i) samples[i] = data.getInt16(2 * i, true) / 32768;
        used = 0;
        await waitForOutput();
        if (session !== speech.session) return;
        if (!await scheduleBuffer(audio, item.text, session, item)) throw new Error("Audio output unavailable");
    }
    try {
        while (session === speech.session) {
            const { value, done } = await reader.read();
            if (done) break;
            for (let pos = 0; pos < value.length && session === speech.session;) {
                const count = Math.min(packet.length - used, value.length - pos);
                packet.set(value.subarray(pos, pos + count), used);
                pos += count;
                used += count;
                if (used === packet.length) await flush();
            }
        }
        if (session !== speech.session) return;
        if (used % 2) throw new Error("Truncated voice stream");
        if (used) await flush();
        if (item.entry) item.entry.streaming = false;
    } finally {
        reader.releaseLock();
    }
}

function enqueueSpeech(text) {
    const clean = cleanForSpeech(text);
    if (!clean) return;
    const streaming = typeof isLiveModeActive !== "undefined" && isLiveModeActive && !!speechAudioContext()?.createBuffer;
    const ctrl = new AbortController();
    const item = { text: clean, streaming, ctrl, response: fetchSpeech(clean, ctrl, streaming) };
    item.response.catch(() => {}); // handled when the item reaches the front
    if (!streaming) {
        item.buffer = item.response.then(decodeSpeech);
        item.buffer.catch(() => {}); // Web Audio decode failure falls back to the same MP3 via <audio>.
    }
    speech.queue.push(item);
    speech.chunkCount++;
    speech.spoken = speech.chunkCount === 1 ? clean : speech.spoken + " " + clean;
    speech.active = true;
    if (speech.chunkCount === 1) { muteForSpeech(); speech.muted = true; }
    startSpeechLoop();
    if (speech.wake) speech.wake();
}

function playBlob(blob) {
    return new Promise(resolve => {
        const url = URL.createObjectURL(blob);
        const done = () => {
            nexusVoicePlayer.onended = null; nexusVoicePlayer.onerror = null;
            speech.stopWaiter = null;
            URL.revokeObjectURL(url);
            resolve();
        };
        speech.stopWaiter = done;
        nexusVoicePlayer.onended = done;
        nexusVoicePlayer.onerror = done;
        nexusVoicePlayer.src = url;
        nexusVoicePlayer.playbackRate = speechPace();       // keeps pitch (preservesPitch is the default)
        const p = nexusVoicePlayer.play();
        if (p && p.catch) p.catch(done);
    });
}

// A newly decoded clip must not wake the speaker while the microphone is resolving an interruption.
let outputPaused = false;
let releaseOutput = null;
function waitForOutput() {
    return outputPaused ? new Promise(resolve => { releaseOutput = resolve; }) : Promise.resolve();
}

function startSpeechLoop() {
    if (speech.loopSession === speech.session) return;
    speech.loopSession = speech.session;
    const session = speech.session;
    (async () => {
        let failed = false;
        while (session === speech.session) {
            const item = speech.queue.shift();
            if (!item) {
                if (speech.ended) break;
                await new Promise(r => { speech.wake = r; });
                speech.wake = null;
                continue;
            }
            try {
                const blob = await item.response;
                if (item.streaming) {
                    await playPcm(blob, item, session);
                    continue;
                }
                if (session !== speech.session) return;
                let buf = null;
                try { buf = await item.buffer; } catch (e) { buf = null; }
                if (session !== speech.session) return;
                await waitForOutput();
                if (session !== speech.session) return;
                if (!(buf && await scheduleBuffer(buf, item.text, session))) {         // Web Audio not available/unlocked: classic <audio> playback
                    await drainScheduled();
                    if (session !== speech.session) return;
                    await waitForOutput();
                    if (session !== speech.session) return;
                    await playBlob(blob);
                }
            } catch (err) {
                if (err.name === 'AbortError') return;
                if (session !== speech.session) return;
                if (!failed && typeof toast === "function" && typeof voiceWords === "function") toast(voiceWords().error);
                item.ctrl.abort();
                failed = true;
            } finally {
                speech.controllers.delete(item.ctrl);
            }
        }
        if (session === speech.session) { await drainScheduled(); }
        if (session === speech.session) finishSpeech(failed);
    })();
}

function finishSpeech() {
    speech.active = false; speech.endedAt = Date.now();
    speech.muted = false;
    unmuteAfterSpeech();
    resumeListening();
}

// What the person has actually HEARD so far (whole sentences that started playing; "..." marks one cut off mid-way).
// Used when they interrupt, so the conversation memory holds what was said to them, not what was merely generated.
function heardSpeechText() {
    const ctx = _speechCtx;
    if (!ctx || !speech.log.length) return '';
    const now = ctx.currentTime;
    const heard = speech.log.filter(x => x.startAt <= now);
    if (!heard.length) return '';
    const last = heard[heard.length - 1];
    if (!last.streaming && now >= last.endAt - 0.05) return heard.map(x => x.text).join(" ").trim();
    const words = last.text.split(/\s+/);
    const count = last.streaming ? Math.min(words.length, Math.floor((now - last.startAt) * 2.4))
        : Math.floor(words.length * (now - last.startAt) / (last.endAt - last.startAt));
    const prefix = [...heard.slice(0, -1).map(x => x.text), ...words.slice(0, count)].join(" ").trim();
    return prefix ? prefix + "…" : "";
}
// Instant, reversible silence (used while we find out whether an interruption was really the person).
let _pausedPlayer = false;
function pauseSpeechOutput() {
    outputPaused = true;
    if (_speechCtx && _speechCtx.state === 'running') _speechCtx.suspend().catch(() => {});
    if (nexusVoicePlayer && !nexusVoicePlayer.paused) { nexusVoicePlayer.pause(); _pausedPlayer = true; }
}
function resumeSpeechOutput() {
    outputPaused = false;
    if (releaseOutput) { releaseOutput(); releaseOutput = null; }
    if (_speechCtx && _speechCtx.state === 'suspended') _speechCtx.resume().catch(() => {});
    if (_pausedPlayer) { _pausedPlayer = false; nexusVoicePlayer.play().catch(() => {}); }
}
// The reply history entry for an interrupted reply: only what was heard (set by voice.js just before stopAI()).
function takeHeardText(fallback) {
    if (typeof window === 'undefined' || window.__liveHeard === undefined) return fallback;
    const h = window.__liveHeard; window.__liveHeard = undefined;
    return h;
}

// Cancel everything: pending fetches, queued clips, the clip that is playing.
function stopSpeech() {
    speech.session++;
    speech.historyEntry = null;
    _pausedPlayer = false;
    if (releaseOutput) { releaseOutput(); releaseOutput = null; }
    speech.queue = [];
    speech.acc = ""; speech.consumed = 0; speech.chunkCount = 0;
    speech.ended = true; speech.active = false; speech.endedAt = Date.now();
    speech.controllers.forEach(c => c.abort());
    speech.controllers.clear();
    if (speech.wake) speech.wake();
    if (speech.stopWaiter) speech.stopWaiter();
    speech.sources.forEach(src => { src.onended = null; try { src.stop(); } catch (e) { /* not started */ } try { src.disconnect(); } catch (e) { /* ignore */ } });
    speech.sources.clear(); speech.nextStart = 0; speech.log = [];
    if (speech.drainResolve) { const r = speech.drainResolve; speech.drainResolve = null; r(); }
    if (!nexusVoicePlayer.paused) { nexusVoicePlayer.pause(); nexusVoicePlayer.currentTime = 0; }
    if (speech.muted) { speech.muted = false; unmuteAfterSpeech(); }   // never leave the music ducked
}

let voiceOff = false;      // the person said "stop talking" / "mute your voice"; set by chat commands

function beginSpeechStream() {
    stopSpeech();
    speech.ended = false;
    speech.spoken = "";
}

// Call with the raw reply-so-far every time a token arrives.
// Sentence ends in every supported script: Latin . ! ? … | Devanagari/Bengali danda । ॥ | Arabic ؟ ۔ | CJK 。！？
// (CJK has no space after the mark, so it needs no lookahead). A long run with no mark at all is cut at a comma or
// space so speech still starts early instead of waiting for the whole reply.
const SPEECH_BOUNDARY = /[.!?\u2026\u0964\u0965\u061F\u06D4]+["')\]\u201D]*(?=\s)|[\u3002\uFF01\uFF1F\uFF1B]+[\u300D\u201D)]*|\n/g;
const SPEECH_RUNON_MAX = 90;
const SPEECH_CLAUSE = /[,;:\u3001\uFF0C\u060C\u061B]+["')\]\u201D]*(?=\s)|[\u3001\uFF0C]+|\s[\u2014\u2013-]\s/g;
function findSpeechCut(pending, first) {
    SPEECH_BOUNDARY.lastIndex = 0;
    let cut = 0, m;
    while ((m = SPEECH_BOUNDARY.exec(pending)) !== null) cut = m.index + m[0].length;
    if (!cut && first) {                                         // the very first chunk may stop at the first comma: speech starts sooner
        SPEECH_CLAUSE.lastIndex = 0;
        while ((m = SPEECH_CLAUSE.exec(pending)) !== null) {
            const end = m.index + m[0].length;
            if (cleanForSpeech(pending.slice(0, end)).length >= SPEECH_FIRST_CLAUSE_MIN) { cut = end; break; }
        }
    }
    if (!cut && pending.length > SPEECH_RUNON_MAX) {
        const soft = Math.max(pending.lastIndexOf(", "), pending.lastIndexOf("\u3001"), pending.lastIndexOf("\uFF0C"), pending.lastIndexOf("\u060C"), pending.lastIndexOf(" "));
        if (soft > 30) cut = soft + 1;
    }
    return cut;
}

function feedSpeech(raw) {
    if (speech.ended || voiceOff) return;
    const pending = raw.slice(speech.consumed);
    const cut = findSpeechCut(pending, speech.chunkCount === 0 && !speech.acc);
    if (!cut) return;

    speech.acc += pending.slice(0, cut);
    speech.consumed += cut;
    const liveTurn = typeof isLiveModeActive !== "undefined" && isLiveModeActive;
    const min = speech.chunkCount === 0 ? (liveTurn ? 8 : SPEECH_FIRST_CHUNK_MIN) : SPEECH_NEXT_CHUNK_MIN;
    if (cleanForSpeech(speech.acc).length >= min) {
        enqueueSpeech(speech.acc);
        speech.acc = "";
    }
}

// Call once the reply is complete: speaks whatever is left.
function endSpeechStream(raw) {
    if (speech.ended) return;
    if (voiceOff) { speech.ended = true; return; }
    speech.acc += raw.slice(speech.consumed);
    speech.consumed = raw.length;
    const rest = speech.acc; speech.acc = "";
    enqueueSpeech(rest);
    speech.ended = true;
    if (speech.chunkCount === 0) { finishSpeech(); return; }   // nothing speakable
    if (speech.wake) speech.wake();
}

// Resolves once nothing is being spoken (or after maxMs): lets a follow-up line wait its turn instead of cutting the reply off.
function whenSpeechIdle(maxMs = 25000) {
    return new Promise(resolve => {
        const t0 = Date.now();
        const tick = () => { if (!speech.active || Date.now() - t0 > maxMs) resolve(); else setTimeout(tick, 150); };
        tick();
    });
}

// Speak a complete message (idle check-ins, crisis message, ...)
function playLocalVoice(text) {
    beginSpeechStream();
    feedSpeech(text + " ");
    endSpeechStream(text);
}
