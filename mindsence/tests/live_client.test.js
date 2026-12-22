// The browser half of live voice (js/voice/voice.js): what happens with each message from /live.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');
const { jsFile } = require('./_paths');
const ROOT = path.join(__dirname, '..');

function setup() {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost:8000/' });
    const w = dom.window;
    Object.defineProperty(w.navigator, 'mediaDevices', { value: { getUserMedia: () => new Promise(() => {}) } });
    w.AudioContext = function () {}; w.AudioContext.prototype.audioWorklet = {};
    const ctx = dom.getInternalVMContext();
    for (const name of ['config', 'locales', 'i18n', 'voice']) new vm.Script(fs.readFileSync(jsFile(name), 'utf8'), { filename: `${name}.js` }).runInContext(ctx);
    w.eval(`
        var __log = [], __speaking = false, __own = false, receiving = false;
        function unmuteAfterSpeech(){}
        function isSpeakingNow(){ return __speaking; }
        function looksLikeOwnVoice(){ return __own; }
        function pauseSpeechOutput(){ __log.push('pause'); }
        function resumeSpeechOutput(){ __log.push('resume'); }
        function heardSpeechText(){ return 'That sounds heavy and...'; }
        function stopAI(){ __log.push('stopAI'); __speaking = false; }
        document.getElementById('sendButton').addEventListener('click', () => __log.push('send:' + document.getElementById('messageInput').value));
    `);
    return w;
}
const log = (w) => JSON.parse(w.eval('JSON.stringify(__log)'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const final = (over = {}) => ({ type: 'final', text: 'wait, can I say something', emotion: { label: 'sad', confidence: 0.8, scores: {} }, events: ['Breath'], prosody: { cues: ['quieter than usual'], numbers: {} }, ...over });

test('speaking over Mindsence pauses it at once; the confirmed interruption stops it, keeps only what was heard, and sends the turn', async () => {
    const w = setup();
    w.eval('__speaking = true');
    w.eval(`onLiveMessage({ type: 'interrupt' })`);
    assert.deepStrictEqual(log(w), ['pause']);                       // silence immediately, before any transcript exists
    w.eval(`onLiveMessage(${JSON.stringify(final())})`);
    await sleep(120);
    const entries = log(w);
    assert.deepStrictEqual(entries.slice(0, 3), ['pause', 'stopAI', 'resume']);
    assert.strictEqual(entries[3], 'send:wait, can I say something');
    assert.strictEqual(w.eval('window.__liveHeard'), 'That sounds heavy and...');   // chat.js stores this instead of the unplayed text
    assert.strictEqual(w.eval('getFreshEmotion().label'), 'sad');
    assert.deepStrictEqual(JSON.parse(w.eval('JSON.stringify(getFreshVoiceCues().cues)')), ['quieter than usual']);
});

test('an "interruption" that is only Mindsence\'s own voice coming back through the speakers is ignored and playback resumes', async () => {
    const w = setup();
    w.eval('__speaking = true; __own = true');
    w.eval(`onLiveMessage({ type: 'interrupt' })`);
    w.eval(`onLiveMessage(${JSON.stringify(final({ text: 'that sounds so heavy' }))})`);
    await sleep(80);
    assert.deepStrictEqual(log(w), ['pause', 'resume']);
    assert.strictEqual(w.eval('document.getElementById("messageInput").value'), '');
});

test('an interruption that turns out to be noise (no words) lets Mindsence carry on', () => {
    const w = setup();
    w.eval('__speaking = true');
    w.eval(`onLiveMessage({ type: 'interrupt' }); onLiveMessage({ type: 'interrupt_cancel' })`);
    assert.deepStrictEqual(log(w), ['pause', 'resume']);
});

test('"unknown" from the voice model is kept as no reading, never as a guess', () => {
    const w = setup();
    w.eval(`onLiveMessage(${JSON.stringify(final({ emotion: { label: 'unknown', confidence: 0.9, scores: {} }, events: [], prosody: { cues: [] } }))})`);
    assert.strictEqual(w.eval('getFreshEmotion()'), null);
    assert.strictEqual(w.eval('getFreshVoiceCues()'), null);
});

test('a low-confidence reading is not used', () => {
    const w = setup();
    w.eval(`onLiveMessage(${JSON.stringify(final({ emotion: { label: 'angry', confidence: 0.3, scores: {} } }))})`);
    assert.strictEqual(w.eval('getFreshEmotion()'), null);
});

test('live captions fill the message box and start the sentiment read early', () => {
    const w = setup();
    w.eval('var __pre = []; function prefetchTextSentiment(t){ __pre.push(t); }');
    w.eval(`onLiveMessage({ type: 'partial', text: 'I have been feeling tired' })`);
    assert.strictEqual(w.eval('document.getElementById("messageInput").value'), 'I have been feeling tired');
    assert.deepStrictEqual(JSON.parse(w.eval('JSON.stringify(__pre)')), ['I have been feeling tired']);
});

test('the stopped reply gets time to unwind before the new turn is sent', async () => {
    const w = setup();
    w.eval('__speaking = true; receiving = true; setTimeout(() => { receiving = false; }, 70)');
    w.eval(`onLiveMessage(${JSON.stringify(final())})`);
    await sleep(40);
    assert.ok(!log(w).some(x => x.startsWith('send')), 'must wait while the old reply is still finishing');
    await sleep(200);
    assert.ok(log(w).some(x => x.startsWith('send')));
});

test('"mm-hmm" / "yeah" over Mindsence is a nod, not an interruption: it carries on and nothing is sent', async () => {
    const w = setup();
    w.eval('__speaking = true; var chatHistory = [{ role: "assistant", content: "That sounds like a heavy week." }]');
    w.eval(`onLiveMessage({ type: 'interrupt' })`);
    w.eval(`onLiveMessage(${JSON.stringify(final({ text: 'Mm-hmm.', backchannel: true }))})`);
    await sleep(120);
    assert.deepStrictEqual(log(w), ['pause', 'resume']);                // no stopAI, no send
    assert.strictEqual(w.eval('document.getElementById("messageInput").value'), '');
});

test('"yeah" in answer to a question Mindsence just asked is the answer and is sent', async () => {
    const w = setup();
    w.eval('__speaking = true; var chatHistory = [{ role: "assistant", content: "Do you want to talk about it?" }]');
    w.eval(`onLiveMessage({ type: 'interrupt' })`);
    w.eval(`onLiveMessage(${JSON.stringify(final({ text: 'Yeah.', backchannel: true }))})`);
    await sleep(120);
    assert.ok(log(w).includes('send:Yeah.'));
});

test('"yeah, but wait" is a real interruption even though it starts like a nod', async () => {
    const w = setup();
    w.eval('__speaking = true; var chatHistory = []');
    w.eval(`onLiveMessage({ type: 'interrupt' })`);
    w.eval(`onLiveMessage(${JSON.stringify(final({ text: 'Yeah but wait', backchannel: false }))})`);
    await sleep(120);
    assert.ok(log(w).includes('stopAI') && log(w).includes('send:Yeah but wait'));
});

test('only "hmm" while Mindsence is quiet: the person is thinking, so the caption is cleared and nothing is sent', () => {
    const w = setup();
    w.eval(`onLiveMessage({ type: 'partial', text: 'hmm' })`);
    w.eval(`onLiveMessage({ type: 'dropped', text: 'hmm' })`);
    assert.strictEqual(w.eval('document.getElementById("messageInput").value'), '');
    assert.deepStrictEqual(log(w), []);
});

test('muting discards pending captions and never submits delayed finals', async () => {
    const w = setup();
    try {
        w.eval("isLiveModeActive = true; onLiveMessage({type:'ready'}); onLiveMessage({type:'partial', text:'not finished'})");
        w.document.getElementById('live-mute').click();
        w.eval("onLiveMessage({type:'final',text:'ignored'})");
        await sleep(80);
        assert.strictEqual(w.eval("messageInput.value"), "");
        assert.deepStrictEqual(log(w), []);
        assert.strictEqual(w.document.querySelector('#live-status').dataset.state, 'muted');
    } finally { w.close(); }
});

test('a late microphone grant is released after the user ends the session', async () => {
    const w = setup();
    try {
        w.eval("navigator.mediaDevices.getUserMedia = () => new Promise(r => window.grant = r); startLive(); stopLive();");
        w.eval("grant({getTracks: () => [{stop: () => __log.push('released')}]})");
        await sleep(40);
        assert.ok(log(w).includes("released"));
        assert.strictEqual(w.eval("live.stream"), null);
    } finally { w.close(); }
});

test('microphone permission and device failures stay visible until the next attempt', async () => {
    const w = setup();
    try {
        w.console.error = () => {};
        const hint = w.document.getElementById('mic-notice');
        for (const [name, expected] of [['NotAllowedError', /blocked/i], ['NotFoundError', /unavailable/i]]) {
            w.navigator.mediaDevices.getUserMedia = async () => { throw new w.DOMException('test', name); };
            await w.eval('startLive()');
            assert.ok(!hint.hidden && expected.test(hint.textContent));
            assert.ok(w.document.getElementById('live-status').hidden);
        }
        w.eval('stopLive()');
        assert.ok(hint.hidden);
    } finally { w.close(); }
});

test('quiet audio is boosted, loud peaks survive and mute sends nothing', () => {
    const w = setup();
    try {
        w.eval("live.ws = {readyState:1,bufferedAmount:0,send: b => {if(typeof b !== 'string') __log.push(new Int16Array(b)[0])}}; live.ready=true; live.stream={}; live.peak=0; live.lastSound=0; liveSyncState()");
        assert.match(w.document.getElementById('mic-notice').textContent, /No input/);
        w.eval("sendMicFrame(new Float32Array([80,0]).buffer); liveSyncState()");
        assert.ok(w.document.getElementById('mic-notice').hidden);
        w.eval("sendMicFrame(new Float32Array([-32768,15]).buffer); live.muted=true; sendMicFrame(new Float32Array([40]).buffer); liveSyncState()");
        assert.deepStrictEqual(log(w), [960, -32768]);
    } finally { w.close(); }
});


test('the microphone follows the picker, not an earlier transcript', () => {
    const w = setup();
    try {
        assert.match(w.eval("uiLang='en'; convLang='hi'; liveSocketUrl()"), /lang=en$/);
    } finally { w.close(); }
});
