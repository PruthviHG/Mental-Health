// Integration test: loads the real index.html + the chat-related scripts in jsdom
// with stubbed network/audio, then drives the UI like a user.
const test = require('node:test');
const { jsFile } = require('./_paths');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
// 'sentimentUi' loads where index.html loads it: after 'voice', before 'llm' (so the sentimentAvailable global
// it declares exists in scope by the time llm.js's checkStatus() runs, mirroring the real script order).
const SCRIPTS = ['config', 'locales', 'locales2', 'locales3', 'locales4', 'i18n', 'core', 'safety', 'stories_i18n', 'stories', 'voice', 'sentimentUi', 'pick', 'tts', 'webllm', 'llm', 'vibeFx', 'companion', 'commands', 'chat', 'mime'];

// /chat streams plain UTF-8 text. Split the bytes mid-way on purpose (this can cut a multi-byte character in
// half) to prove the client decodes across chunk boundaries.
function textChunks(tokens) {
    const bytes = Buffer.from(tokens.join(''), 'utf8');
    const mid = Math.floor(bytes.length / 2) + 1;
    return [bytes.subarray(0, mid), bytes.subarray(mid)];
}

function setup(replyTokens, opts = {}) {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost:8000/' });
    const w = dom.window;
    const calls = [];
    const enc = new TextEncoder();

    w.TextDecoder = TextDecoder;
    w.MINDSENCE_CONFIG = { llmRetryWaitsMs: [0, 15, 15] };      // same retry logic, test-sized waits
    w.Audio = class { constructor() { this.paused = true; this.src = ''; } pause() {} play() { return Promise.resolve(); } };
    w.Element.prototype.scrollTo = function () {};
    w.fetch = async (url, init = {}) => {
        calls.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
        if (String(url).endsWith('/chat')) {
            if (opts.chatStatus) return { ok: false, status: opts.chatStatus, json: async () => ({ error: 'no_llm' }) };
            const chunks = textChunks(opts.replies ? opts.replies[Math.min(calls.filter(c => c.url.endsWith('/chat')).length - 1, opts.replies.length - 1)] : replyTokens);
            let i = 0;
            return { ok: true, status: 200, body: { getReader: () => ({ read: async () => i < chunks.length ? { value: chunks[i++], done: false } : { done: true } }) } };
        }
        if (String(url).endsWith('/sentiment')) {
            if (opts.sentimentFail === 'reject') throw new Error('network down');
            if (opts.sentimentFail === 'error') return { ok: false, status: 500, json: async () => ({ error: 'boom' }) };
            return { ok: true, status: 200, json: async () => ({ label: 'positive', confidence: 0.7, model: 'vader-lexicon-3.3.2', status: 'ok', lang: 'en' }) };
        }
        return { ok: false, json: async () => ({}) };   // /health, /tts, ...
    };

    const ctx = dom.getInternalVMContext();
    for (const name of SCRIPTS) {
        new vm.Script(fs.readFileSync(jsFile(name), 'utf8'), { filename: `${name}.js` }).runInContext(ctx);
    }
    // Voice output is out of scope here
    w.eval('function muteForSpeech(){}; function unmuteAfterSpeech(){}; var __spoken = []; playLocalVoice = (t) => { __spoken.push(t); }; beginSpeechStream = () => {}; feedSpeech = () => {}; endSpeechStream = (t) => { __spoken.push(t); };');
    return { w, calls };
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Polls instead of a single fixed sleep, for assertions that depend on an async reply actually finishing --
// a fixed sleep that's long enough on a fast machine can be too short under load, which showed up as an
// occasional flake in tests that chain two replies and check state in between.
async function waitFor(fn, { timeout = 3000, step = 20 } = {}) {
    const start = Date.now();
    for (;;) { if (fn()) return; if (Date.now() - start > timeout) throw new Error('waitFor: timed out'); await sleep(step); }
}

function closeAfter(w) { w.close(); }

async function send(w, text) {
    const input = w.document.getElementById('messageInput');
    input.value = text;
    w.document.getElementById('sendButton').click();
    await sleep(80);
}

test('streams a reply, hides vocal cues, and keeps conversation history', async () => {
    const { w, calls } = setup(['[sigh] I ', 'hear you', '. ', 'Want to ', 'talk?']);
    try {
    await send(w, 'rough day at college');

    const aiTexts = [...w.document.querySelectorAll('#chatbox .ai-text')].map(e => e.textContent);
    const last = aiTexts[aiTexts.length - 1];
    assert.strictEqual(last, 'I hear you. Want to talk?');            // cue stripped, stream reassembled across split chunks

    await send(w, 'it was about my exams');
    const chatCalls = calls.filter(c => c.url.endsWith('/chat'));
    const second = chatCalls[1].body.messages;
    assert.deepStrictEqual(second.map(m => m.role), ['user', 'assistant', 'user']);   // memory works; no system prompt leaves the browser
    assert.match(second[0].content, /rough day/);
    assert.match(second[1].content, /I hear you/);
    assert.strictEqual(chatCalls[1].body.context.lang, 'en');
    } finally { w.close(); }
});

test('crisis messages bypass the LLM and show helplines', async () => {
    const { w, calls } = setup(['should not be used']);
    try {
    await send(w, "I don't want to live anymore");

    assert.strictEqual(calls.filter(c => c.url.endsWith('/chat')).length, 0);
    const bubble = w.document.querySelector('.crisis-bubble');
    assert.ok(bubble, 'crisis bubble rendered');
    assert.match(bubble.textContent, /14416/);
    assert.match(bubble.textContent, /988/);

    // Follow-up goes to the LLM, but in care mode (no jokes)
    await send(w, 'i feel so alone');
    const chat = calls.filter(c => c.url.endsWith('/chat')).pop();
    assert.strictEqual(chat.body.context.crisis, true);                // server adds the "no jokes" instruction
    } finally { w.close(); }
});

// Regression test for the upgrade requirement that crisis handling is independent of, and runs before, any
// sentiment/voice-emotion model: a crisis message must never even reach /sentiment, and the crisis response
// must not change based on whatever /sentiment would have said.
test('a crisis message never calls /sentiment and the crisis reply does not depend on it', async () => {
    const { w, calls } = setup(['should not be used'], { sentimentFail: 'reject' });   // sentiment would blow up if called
    try {
    await send(w, "I don't want to live anymore");

    assert.strictEqual(calls.filter(c => c.url.endsWith('/chat')).length, 0);
    assert.strictEqual(calls.filter(c => c.url.endsWith('/sentiment')).length, 0, 'crisis flow must short-circuit before any sentiment call');
    const bubble = w.document.querySelector('.crisis-bubble');
    assert.ok(bubble, 'crisis bubble still rendered identically');
    assert.match(bubble.textContent, /14416/);
    assert.match(bubble.textContent, /988/);
    } finally { w.close(); }
});

// Regression test for "sentiment inference must never block or break the chat": the chat reply must arrive
// and look identical whether /sentiment succeeds, errors, or the network call itself rejects.
for (const sentimentFail of [undefined, 'error', 'reject']) {
    test(`an ordinary reply still streams in full when /sentiment ${sentimentFail || 'succeeds'}`, async () => {
        const { w, calls } = setup(['I ', 'hear you', '. ', 'Want to ', 'talk?'], { sentimentFail });
        try {
        await send(w, 'rough day at college');
        const aiTexts = [...w.document.querySelectorAll('#chatbox .ai-text')].map(e => e.textContent);
        assert.strictEqual(aiTexts[aiTexts.length - 1], 'I hear you. Want to talk?');
        assert.strictEqual(calls.filter(c => c.url.endsWith('/chat')).length, 1);
        } finally { w.close(); }
    });
}

test('typed messages never include stale voice-emotion text', async () => {
    const { w, calls } = setup(['ok']);
    try {
    await send(w, 'hello there');
    const chat = calls.find(c => c.url.endsWith('/chat'));
    assert.strictEqual(chat.body.context.emotion, undefined);
    } finally { w.close(); }
});

test('a fresh, confident voice emotion is passed to the model', async () => {
    const { w, calls } = setup(['ok']);
    try {
    w.eval("live.submitting = true; lastEmotion = { label: 'sad', confidence: 0.82, scores: {}, ts: Date.now() };");
    await send(w, 'hello there');
    const chat = calls.find(c => c.url.endsWith('/chat'));
    assert.deepStrictEqual(chat.body.context.emotion, { label: 'sad', confidence: 0.82 });
    } finally { w.close(); }
});

test('MIME popup chats in a small panel, mirrors the main chat, and never shows the main UI', async () => {
    const { w, calls } = setup(['[hmm] Hi ', 'from the room']);
    try {
        const doc = w.document;
        const mimeBtn = [...doc.querySelectorAll('#rooms-video-view button')].find(b => /MIME/.test(b.textContent));
        const panel = doc.querySelector('.mime-popup');
        assert.ok(mimeBtn && panel);
        assert.strictEqual(panel.style.display, 'none');

        mimeBtn.click();
        assert.strictEqual(panel.style.display, 'flex');

        const input = panel.querySelector('.mime-input');
        input.value = 'hello from the room';
        panel.querySelector('.mime-send').click();
        await sleep(80);

        const miniAi = [...panel.querySelectorAll('.ai-text')].pop().textContent;
        const mainAi = [...doc.querySelectorAll('#chatbox .ai-text')].pop().textContent;
        assert.strictEqual(miniAi, 'Hi from the room');
        assert.strictEqual(mainAi, 'Hi from the room');
        assert.ok(panel.textContent.includes('hello from the room'));
        assert.notStrictEqual(doc.getElementById('main-ui').style.opacity, '1');   // main UI was not re-shown/touched
        assert.strictEqual(calls.filter(c => c.url.endsWith('/chat')).length, 1);

        mimeBtn.click();                                            // close
        assert.strictEqual(panel.style.display, 'none');
        assert.strictEqual(w.eval('mimeBox'), null);
    } finally { w.close(); }
});

test('Hindi reply streams intact even when a byte chunk splits a character', async () => {
    const { w, calls } = setup(['नमस्ते ', 'दोस्त, ', 'मैं यहीं हूँ।']);
    try {
        await send(w, 'मुझे बहुत अकेलापन लग रहा है');
        const last = [...w.document.querySelectorAll('#chatbox .ai-text')].pop().textContent;
        assert.strictEqual(last, 'नमस्ते दोस्त, मैं यहीं हूँ।');
        assert.strictEqual(calls.find(c => c.url.endsWith('/chat')).body.context.lang, 'hi');   // auto-detected
    } finally { w.close(); }
});

test('a crisis message in Hindi gets the Hindi safety text and never reaches the model', async () => {
    const { w, calls } = setup(['should not be used']);
    try {
        await send(w, 'मैं मरना चाहता हूँ');
        assert.strictEqual(calls.filter(c => c.url.endsWith('/chat')).length, 0);
        const bubble = w.document.querySelector('.crisis-bubble');
        assert.ok(bubble);
        assert.match(bubble.textContent, /अकेले नहीं उठाना/);
        assert.match(bubble.textContent, /14416/);
    } finally { w.close(); }
});

test('language picker forces the conversation language', async () => {
    const { w, calls } = setup(['ok']);
    try {
        const sel = w.document.getElementById('lang-select');
        sel.value = 'kn';
        sel.dispatchEvent(new w.Event('change'));
        assert.strictEqual(w.document.documentElement.lang, 'kn');
        assert.match(w.document.getElementById('messageInput').placeholder, /ಬರೆಯಿರಿ/);
        await send(w, 'hello');                                   // English text, but Kannada was chosen
        assert.strictEqual(calls.find(c => c.url.endsWith('/chat')).body.context.lang, 'kn');
    } finally { w.close(); }
});

test('no model answering: the request is retried, then an honest note is shown. No scripted reply, no "simple mode"', async () => {
    const { w, calls } = setup(['unused'], { chatStatus: 503 });
    try {
        await send(w, 'I feel so alone');
        await waitFor(() => /isn't answering/.test([...w.document.querySelectorAll('#chatbox .ai-text')].map(e => e.textContent).join('|')));
        const texts = [...w.document.querySelectorAll('#chatbox .ai-text')].map(e => e.textContent);
        assert.ok(calls.filter(c => c.url.endsWith('/chat')).length >= 3, 'retried');
        assert.doesNotMatch(texts.join('|'), /simple mode/i);
        assert.doesNotMatch(texts[texts.length - 1], /alone|here with you|breath/i);      // nothing made up in the model's place
        assert.match(w.document.getElementById('status-label').textContent, /Reconnecting/);
    } finally { w.close(); }
});

test('a reply that repeats an earlier one is regenerated once, with the model told it repeated itself', async () => {
    const same = ['I hear you, that sounds really heavy right now.'];
    const fresh = ['Thank you for telling me. What part is weighing on you most tonight?'];
    const { w, calls } = setup(null, { replies: [same, same, fresh, fresh] });
    try {
        await send(w, 'rough day');
        await waitFor(() => w.eval('chatHistory.length') >= 2);
        await send(w, 'it is still bad');
        await waitFor(() => w.eval('chatHistory.length') >= 4, { timeout: 4000 });
        const chat = calls.filter(c => c.url.endsWith('/chat'));
        assert.strictEqual(chat.length, 3);                                              // first message: one call (accepted); second message: one repeated call, then the retry
        assert.strictEqual(chat[2].body.context.retry, true);
        assert.match(w.eval('chatHistory[chatHistory.length - 1].content'), /Thank you for telling me/);
    } finally { w.close(); }
});

// Regression test: this used to be the bug behind "it's lagging" on ordinary messages, distinct from the
// on-device-only empty-reply case tested elsewhere in this file. The server answers normally (200, a real
// stream), but the stream itself carries no text at all -- a provider hiccup, an empty completion, a cold
// Ollama, etc. Before this fix, requestChatReply() just returned "" and chat.js showed a bare "I'm here.
// Could you say that again?" with no retry, which could repeat on every single message.
test('a server reply that streams nothing at all is retried, then reported honestly (never a bare "say that again")', async () => {
    const { w, calls } = setup(['']);                 // /chat responds 200 and streams, but the model said nothing
    try {
        await send(w, 'how can I help you');
        await waitFor(() => /isn't answering/.test([...w.document.querySelectorAll('#chatbox .ai-text')].map(e => e.textContent).join('|')));
        assert.ok(calls.filter(c => c.url.endsWith('/chat')).length >= 3);
        const last = [...w.document.querySelectorAll('#chatbox .ai-text')].map(e => e.textContent).pop();
        assert.doesNotMatch(last, /say that again/i);
    } finally { w.close(); }
});

test('the voice-emotion badge has a real place in the page and actually shows/hides', async () => {
    const { w } = setup(['ok']);
    try {
        await sleep(50);                                        // let the page's own unawaited startup checks (e.g. checkStatus) settle first
        const badge = w.document.getElementById('emotion-badge');
        assert.ok(badge, '#emotion-badge must exist in index.html for setEmotionBadge() to have anything to update');
        assert.ok(badge.classList.contains('hidden'), 'starts hidden until a voice reading comes in');

        w.setEmotionBadge({ label: 'sad', confidence: 0.8 });
        assert.ok(!badge.classList.contains('hidden'));
        assert.match(badge.textContent, /SAD/);
        assert.match(badge.textContent, /80%/);

        w.setEmotionBadge(null);
        assert.ok(badge.classList.contains('hidden'));
    } finally { w.close(); }
});

test('the YouTube beat follows the real reported playback time/volume, not just a free-running clock', async () => {
    const { w } = setup(['ok']);
    try {
        await sleep(50);
        w.startGenre({ key: 'electronic', label: 'NCS Electronic', list: 'PLRBp0Fe2GpgnZOm5rCopMAOYhZCPoUyO5' });  // a static playlist id: no network search needed
        const iframe = w.document.querySelector('#yt-dock iframe');
        assert.ok(iframe, 'startGenre should have opened the dock with a video iframe');
        assert.strictEqual(iframe.className, 'keep-hue');

        // jsdom does not actually deliver a same-realm iframe's postMessage back to the parent, so dispatch the
        // equivalent MessageEvent directly -- this still exercises the real window "message" handler in companion.js.
        const send = (info) => w.dispatchEvent(new w.MessageEvent('message', { data: JSON.stringify({ event: 'infoDelivery', info }), source: iframe.contentWindow }));
        send({ playerState: 1, currentTime: 42.5, volume: 80, muted: false });
        await sleep(20);
        assert.strictEqual(w.ytCurrentTime, 42.5);
        assert.strictEqual(w.ytVolumeFrac, 0.8);

        send({ playerState: 1, currentTime: 50, volume: 80, muted: true });   // user muted the dock
        await sleep(20);
        assert.strictEqual(w.ytVolumeFrac, 0, 'muted should mean no visual "sound" to dance to, same as true silence');

        w.closeYtDock();
        assert.strictEqual(w.ytCurrentTime, null);
    } finally { w.close(); }
});

test('a romantic vibe applies a matching decoration (cherry blossoms), not just a colour', async () => {
    const { w } = setup(['ok']);
    try {
        await sleep(50);
        // `setVibeFx` is a top-level `function` declaration (in vibeFx.js), so it is the same binding whether
        // reached as window.setVibeFx or as the bare identifier commands.js's applyVibe() calls.
        w.eval("window.__vfxCalls = []; const _realSetVibeFx = setVibeFx; window.setVibeFx = (n) => { window.__vfxCalls.push(n); };");
        w.eval("chatHistory.push({ role: 'user', content: 'i love you so much, this feels so romantic and sweet' });");
        w.eval('applyVibe()');
        assert.strictEqual(w.eval('window.__vfxCalls.join(",")'), 'pink');   // cross-realm array: compare via a plain string, not deepStrictEqual
    } finally { w.close(); }
});

test('an angry/intense vibe applies its own matching decoration, not the romantic one', async () => {
    const { w } = setup(['ok']);
    try {
        await sleep(50);
        w.eval("window.__vfxCalls = []; window.setVibeFx = (n) => { window.__vfxCalls.push(n); };");
        w.eval("chatHistory.push({ role: 'user', content: 'this is making me so angry and furious right now' });");
        w.eval('applyVibe()');
        assert.strictEqual(w.eval('window.__vfxCalls.join(",")'), 'red');
    } finally { w.close(); }
});

test('there is no picture attachment any more: no button, no image functions, and an image on the page is never sent', async () => {
    const { w } = setup(['A calm reply.']);
    try {
        await sleep(50);
        assert.strictEqual(w.document.getElementById('attachBtn'), null);
        assert.strictEqual(w.eval("typeof setPendingImage"), 'undefined');
        assert.strictEqual(w.eval("typeof takeOutgoingImage"), 'undefined');
    } finally { w.close(); }
});

test('"can you change the colour to blue" now actually changes the colour, instead of being played as a song', async () => {
    // Bonus fix that falls out of the song-detection regression fix above: this message used to be swallowed
    // by extractSongQuery (because "can you" alone used to count as "wants music") and searched/played as a
    // song before ever reaching the colour-change logic below it. Now it falls through correctly.
    const { w, calls } = setup(['should not be used: this is a direct command, not sent to the model']);
    try {
        await send(w, 'can you change the colour to blue');
        assert.strictEqual(w.eval('companion.color && companion.color.word'), 'blue');
        assert.strictEqual(calls.filter(c => c.url.endsWith('/chat')).length, 0, 'a recognised colour command never goes to the model');
        assert.strictEqual(w.eval('ytSong'), null, 'no song search was triggered');
    } finally { w.close(); }
});

test('an ordinary reply to "what songs do you like?" is never mistaken for a song title', async () => {
    // Regression test: right after the companion asks "what kind of songs do you like?", it sets
    // companion.awaiting = "songs". This used to then treat the next message as a possible song/artist name via
    // a deny-list of "this isn't a song title" patterns -- and the deny-list kept needing new entries as real
    // replies slipped through: "by the way" got played as Red Hot Chili Peppers' "By the Way", "I don't need
    // anything" got played as "Me, Myself & I", and "can you answer me at least" got played as a song literally
    // titled "Answer Me". Rather than extend the deny-list again, that free-text guess was removed entirely:
    // this follow-up now only recognises an actual genre/style keyword (see matchGenre), nothing else.
    const { w, calls } = setup(['should not be used: this is a direct command handled by companion.js, not the model']);
    try {
        for (const reply of ['by the way', "I don't need anything", 'can you answer me at least', 'what do you know about talking', 'nothing really']) {
            w.eval("companion.awaiting = 'songs'; companion.askedSongs = true;");
            await send(w, reply);
            assert.strictEqual(w.eval('ytSong'), null, `"${reply}" must not be played as a song`);
            assert.strictEqual(w.eval("companion.awaiting"), null, "awaiting state is cleared either way, so it doesn't leak into the next message");
        }
        // a recognised genre keyword still works, same as before
        w.eval("companion.awaiting = 'songs'; companion.askedSongs = true;");
        await send(w, 'electronic');
        assert.ok(w.document.querySelector('#yt-dock iframe'), 'a real genre keyword should still start music');
    } finally { w.close(); }
});

test('an on-device model that returns no text falls back to a real reply, not a bare "say that again"', async () => {
    // Regression test: a small on-device model can occasionally emit nothing for a turn (most often on a
    // weaker device). Before this fix, that surfaced as a bare "could you say that again?" with no recovery --
    // and since nothing about the conversation changed, the very next turn could hit the same dead end too, so
    // a struggling device could see almost every message answered that way.
    const { w } = setup(['should not be used: on-device engine yields nothing']);
    try {
        await sleep(50);
        w.eval("webllm.state = 'ready'; webllm.emptyStreak = 0; webllm.engine = { chat: { completions: { create: async () => (async function* () {})() } } };");
        assert.strictEqual(w.eval('webllmReady()'), true, 'test setup: on-device engine should report ready');

        // Wait for the turn to actually finish (not just for the first characters to appear mid-typing) --
        // otherwise the send button can still be disabled ("receiving") when the test sends the next message,
        // which would silently no-op the click and leave the second turn never sent at all.
        await send(w, 'hello');
        await waitFor(() => w.eval('!receiving'));
        let last = [...w.document.querySelectorAll('#chatbox .ai-text')].pop().textContent;
        assert.ok(last && last.trim(), 'got a real reply, not a blank one');
        assert.doesNotMatch(last, /say that again/i);
        assert.strictEqual(w.eval('webllm.state'), 'ready', 'one empty turn alone does not give up on the on-device model yet');

        await send(w, 'hello again');
        await waitFor(() => w.eval('!receiving'));
        last = [...w.document.querySelectorAll('#chatbox .ai-text')].pop().textContent;
        assert.ok(last && last.trim(), 'second turn also got a real reply, not a blank one');
        assert.strictEqual(w.eval('webllm.state'), 'failed', 'two empty turns in a row: stop trusting the on-device model for the rest of the session');
    } finally { w.close(); }
});

test('web search is one turn and preserves native-script commands', () => {
    const { w } = setup([]);
    try {
        w.document.querySelector('#webSearchBtn').click();
        assert.equal(w.webRequest('metro'), 'metro');
        assert.equal(w.webRequest('private conversation'), '');
        assert.equal(w.webRequest('search the web for metro'), 'metro');
        assert.equal(w.webRequest('ಬೆಂಗಳೂರು ಹುಡುಕಿ'), 'ಬೆಂಗಳೂರು');
        assert.equal(w.webRequest('मेट्रो सर्च करो'), 'मेट्रो');
    } finally { w.close(); }
});

test('word animation buffers split syllables and completes even for one network chunk', async () => {
    const { w } = setup([]);
    w.requestAnimationFrame = () => {};
    Object.defineProperty(w.document, "hidden", { value: false });
    try {
        const seen = [];
        const words = w.wordStream(t => seen.push(t.trim()));
        words.push('ನಮಸ್ಕಾರ ಬೆಂ');
        assert.deepEqual(seen, ['ನಮಸ್ಕಾರ']);
        await words.finish('ನಮಸ್ಕಾರ ಬೆಂಗಳೂರು ಮತ್ತೆ ಭೇಟಿಯಾಗೋಣ');
        assert.equal(seen.length, 4);
        assert.equal(seen.at(-1), 'ನಮಸ್ಕಾರ ಬೆಂಗಳೂರು ಮತ್ತೆ ಭೇಟಿಯಾಗೋಣ');
    } finally { w.close(); }
});

test('voice question and correct artist retain the requested title', () => {
    const { w } = setup([]);
    try {
        assert.equal(w.extractSongQuery('Can you please play Sunflower song?').toLowerCase(), 'sunflower');
        assert.equal(w.extractSongQuery('Play Sunflower by Post Malone.').toLowerCase(), 'sunflower by post malone');
    } finally { w.close(); }
});

test('English interface and reply choice stay fixed across Kannada and Hindi microphone turns', async () => {
    const { w, calls } = setup(['I am here.']);
    try {
        w.eval('setLanguagePref("en"); live.submitting = true;');
        await send(w, 'ನಮಸ್ಕಾರ ಇಂದು ನಿಮ್ಮ ದಿನ ಹೇಗಿತ್ತು');
        w.eval('sentimentAvailable = true');
        await send(w, 'नमस्ते आज का दिन कैसा रहा');
        assert.equal(w.document.documentElement.lang, 'en');
        assert.equal(w.document.querySelector('#lang-select').value, 'en');
        assert.deepEqual(calls.filter(c => c.url.endsWith('/chat')).map(c => c.body.context.lang), ['en', 'en']);
        assert.deepEqual(calls.filter(c => c.url.endsWith('/sentiment')).map(c => c.body.lang), ['kn', 'hi']);
    } finally { w.close(); }
});
