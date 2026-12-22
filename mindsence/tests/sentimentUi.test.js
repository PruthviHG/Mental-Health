// Text sentiment used to only ever reach a cosmetic badge (js/chat/sentimentUi.js) -- it was never kept around
// long enough, or exposed in any way, for the actual reply to be shaped by it. getFreshSentiment() is the new
// piece that makes a recent, confident reading available to js/chat/llm.js's buildChatContext(), the same way
// js/voice/voice.js's getFreshEmotion() already does for voice tone. This tests its decay and confidence-floor
// behaviour directly, in a small sandbox (no DOM/fetch needed for these particular paths).
const test = require('node:test');
const assert = require('node:assert');
const { jsFile } = require('./_paths');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function setup() {
    const window = { location: { protocol: 'http:', origin: 'http://localhost' } };
    const badge = { classList: { add() {}, remove() {} }, textContent: '', title: '' };
    const document = { getElementById: (id) => (id === 'sentiment-badge' ? badge : null) };
    // Real timers aren't needed here (these tests only exercise getFreshSentiment's own age check, not the
    // badge's auto-hide), and a real 30s setTimeout would needlessly keep the test process alive.
    const sandbox = { window, document, console, setTimeout: () => 0, clearTimeout: () => {}, Date };
    const ctx = vm.createContext(sandbox);
    for (const n of ['config', 'sentimentUi']) {
        vm.runInContext(fs.readFileSync(jsFile(n), 'utf8'), ctx, { filename: `${n}.js` });
    }
    return ctx;
}

test('a fresh, confident sentiment reading is returned', () => {
    const ctx = setup();
    vm.runInContext('setSentimentBadge({ status: "ok", label: "sad", confidence: 0.82 })', ctx);
    // Objects built inside the vm sandbox belong to a different realm (a different Object.prototype), so
    // assert.deepStrictEqual on the object itself fails even when every field matches -- compare fields instead.
    const got = vm.runInContext('getFreshSentiment()', ctx);
    assert.strictEqual(got.label, 'sad');
    assert.strictEqual(got.confidence, 0.82);
    assert.ok(typeof got.ts === 'number');
});

test('a low-confidence reading does not reach the reply', () => {
    const ctx = setup();
    vm.runInContext('setSentimentBadge({ status: "ok", label: "sad", confidence: 0.2 })', ctx);
    assert.strictEqual(vm.runInContext('getFreshSentiment()', ctx), null);
});

test('"uncertain" or a failed call clears any previous reading, never carries a stale guess forward', () => {
    const ctx = setup();
    vm.runInContext('setSentimentBadge({ status: "ok", label: "happy", confidence: 0.9 })', ctx);
    assert.ok(vm.runInContext('getFreshSentiment()', ctx));
    vm.runInContext('setSentimentBadge({ status: "ok", label: "uncertain", confidence: 0.9 })', ctx);
    assert.strictEqual(vm.runInContext('getFreshSentiment()', ctx), null);
    vm.runInContext('setSentimentBadge({ status: "ok", label: "sad", confidence: 0.9 })', ctx);
    assert.ok(vm.runInContext('getFreshSentiment()', ctx));
    vm.runInContext('setSentimentBadge(null)', ctx);
    assert.strictEqual(vm.runInContext('getFreshSentiment()', ctx), null);
});

test('an old reading expires, just like voice tone does', () => {
    const ctx = setup();
    vm.runInContext('setSentimentBadge({ status: "ok", label: "sad", confidence: 0.9 })', ctx);
    assert.ok(vm.runInContext('getFreshSentiment()', ctx));
    // Simulate time passing well past MINDSENCE.emotionMaxAgeMs without waiting for real time.
    vm.runInContext('lastSentiment.ts -= (MINDSENCE.emotionMaxAgeMs + 1000)', ctx);
    assert.strictEqual(vm.runInContext('getFreshSentiment()', ctx), null);
});
