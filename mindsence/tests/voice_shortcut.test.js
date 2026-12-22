// Regression tests for the microphone keyboard shortcut in js/voice/voice.js.
//
// There used to be a global, bare Space-bar shortcut ("Space, when not typing, or in an EMPTY message box")
// that turned the microphone on with no deliberate, hard-to-trigger-by-accident action -- clicking into the
// (commonly empty) message box and pressing Space as an ordinary first keystroke was enough. That is exactly
// what a user reported as "the app is listening on its own". Fix: only Alt+V (or clicking/focusing the
// button itself, which is native <button> behavior) turns the microphone on from the keyboard.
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
    // Minimal stand-ins for the microphone, audio worklet and WebSocket, just so voice.js's feature-detect takes the
    // "supported" branch and wires up the real keydown handler (with liveVoiceBtn visible). The microphone request
    // never answers, so nothing else happens.
    Object.defineProperty(w.navigator, 'mediaDevices', { value: { getUserMedia: () => new Promise(() => {}) } });
    w.AudioContext = function () {};
    w.AudioContext.prototype.audioWorklet = {};
    const ctx = dom.getInternalVMContext();
    for (const name of ['config', 'locales', 'i18n', 'voice']) {
        new vm.Script(fs.readFileSync(jsFile(name), 'utf8'), { filename: `${name}.js` }).runInContext(ctx);
    }
    w.eval('function unmuteAfterSpeech(){}');   // called when live mode is switched off; out of scope here
    return w;
}

function press(w, opts) {
    const ev = new w.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...opts });
    w.document.dispatchEvent(ev);
}

test('plain Space bar no longer turns the microphone on (the accidental-activation bug)', () => {
    const w = setup();
    const btn = w.document.getElementById('liveVoiceBtn');
    assert.notStrictEqual(btn.style.display, 'none', 'test setup: live-voice stubs should make the button active');

    // Space pressed with focus on the (empty) message box -- exactly the scenario that used to misfire.
    const input = w.document.getElementById('messageInput');
    input.value = '';
    press(w, { code: 'Space', target: input });
    assert.strictEqual(w.eval('isLiveModeActive'), false, 'Space in an empty message box must not start listening');

    // Space pressed with focus anywhere else on the page.
    press(w, { code: 'Space', target: w.document.body });
    assert.strictEqual(w.eval('isLiveModeActive'), false, 'bare Space anywhere must not start listening');
});

test('Alt+V still toggles live voice from anywhere (the intentional shortcut)', () => {
    const w = setup();
    press(w, { code: 'KeyV', altKey: true, target: w.document.body });
    assert.strictEqual(w.eval('isLiveModeActive'), true, 'Alt+V should start listening');
    press(w, { code: 'KeyV', altKey: true, target: w.document.body });
    assert.strictEqual(w.eval('isLiveModeActive'), false, 'Alt+V again should stop listening');
});

test("the button's own tooltip no longer advertises a Space shortcut that doesn't exist", () => {
    const w = setup();
    const btn = w.document.getElementById('liveVoiceBtn');
    assert.doesNotMatch(btn.title, /space/i);
});

// Regression test for a separate, related bug report ("the colour is so wrong"): #color-pop (the swatch
// picker popover built by js/chat/companion.js) lives inside #main-ui, which gets a hue-rotate() filter
// applied by style.css as soon as ANY theme other than the default is active. Each swatch sets its own TRUE
// colour via an inline hsl() background, but without the "keep-hue" class to counter-rotate it, the whole
// popover -- including every swatch's rendered colour -- gets visibly skewed by whatever theme happens to be
// active, so picking a colour makes every subsequent colour choice lie about what it actually looks like.
test('the colour-swatch popover is exempt from the current theme\'s hue-rotate filter', async () => {
    const fs = require('fs'), path = require('path'), vm = require('vm');
    const { JSDOM } = require('jsdom');
    const { jsFile } = require('./_paths');
    const ROOT = path.join(__dirname, '..');
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost:8000/' });
    const ctx = dom.getInternalVMContext();
    for (const name of ['config', 'locales', 'locales2', 'locales3', 'locales4', 'i18n', 'companion']) {
        new vm.Script(fs.readFileSync(jsFile(name), 'utf8'), { filename: `${name}.js` }).runInContext(ctx);
    }
    // index.html is still parsing (document.readyState === "loading") when these scripts run manually via vm,
    // same as a real browser executing an inline <script> before the rest of the body has arrived -- companion.js
    // itself handles this by deferring buildControls() to DOMContentLoaded, so the test waits for that too.
    if (dom.window.document.readyState === 'loading') {
        await new Promise(resolve => dom.window.document.addEventListener('DOMContentLoaded', resolve));
    }
    const pop = dom.window.document.getElementById('color-pop');
    assert.ok(pop, 'colour popover should have been built');
    assert.ok(pop.classList.contains('keep-hue'), '#color-pop must counter-rotate, or its swatches will show the wrong colour once a theme is active');
    // every swatch still sets its own real, undistorted colour (jsdom normalizes the inline hsl() to rgb())
    const swatches = [...pop.querySelectorAll('.swatch')];
    assert.ok(swatches.length >= 6);
    for (const sw of swatches) assert.match(sw.style.background, /^(hsl|rgb)\(/);
});
