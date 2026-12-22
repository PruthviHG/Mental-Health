// Unit tests for js/ui/vibeFx.js (the mood-matching decoration: cherry blossoms, embers, ...).
// This file is driven by canvas 2D drawing and requestAnimationFrame, neither of which jsdom implements, so
// rather than jsdom this builds a small hand-written fake document/canvas/rAF -- enough to exercise the real
// spawn/physics/cull logic in js/ui/vibeFx.js, not a reimplementation of it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function makeCtx() {
    const calls = [];
    return {
        calls,
        save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {}, moveTo() {}, bezierCurveTo() {}, closePath() {},
        ellipse() { calls.push('shape'); }, arc() { calls.push('shape'); }, fill() { calls.push('fill'); },
        createRadialGradient() { return { addColorStop() {} }; },
        clearRect() { calls.push('clear'); },
        fillStyle: '#000', globalAlpha: 1
    };
}

// Returns an object (not a plain destructured snapshot: call env.fxCtx() each time, it's live) wrapping a fresh
// vibeFx.js module instance with a minimal fake document/canvas/rAF.
function setup({ reducedMotion = false, noCanvas = false, no2d = false } = {}) {
    let clock = 0;
    let rafQueue = [];
    const fakeCanvas = noCanvas ? null : {
        id: '', width: 800, height: 600, style: {},
        _ctx: null,
        setAttribute() {},
        getContext() { if (no2d) return null; if (!this._ctx) this._ctx = makeCtx(); return this._ctx; }
    };
    const holder = { nextSibling: null, parentNode: { insertBefore() {} } };
    const document = {
        hidden: false,
        getElementById(id) { if (id === 'canvas-container') return holder; return null; },  // "vibe-fx-canvas" not pre-existing: module creates it
        createElement(tag) { return tag === 'canvas' ? fakeCanvas : {}; },
        body: holder
    };
    const window = {
        document, innerWidth: 800, innerHeight: 600,
        addEventListener() {},
        matchMedia: () => ({ matches: reducedMotion }),
    };
    const sandbox = {
        window, document,
        performance: { now: () => clock },
        requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
        Math, console
    };
    const ctx = vm.createContext(sandbox);
    const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'ui', 'vibeFx.js'), 'utf8');
    new vm.Script(code, { filename: 'vibeFx.js' }).runInContext(ctx);
    function tick(ms, times = 1) { for (let i = 0; i < times; i++) { clock += ms; const fns = rafQueue; rafQueue = []; fns.forEach(fn => fn()); } }
    return { ctx, tick, fxCtx: () => fakeCanvas && fakeCanvas._ctx };
}

test('every vibe name the colour-matcher (commands.js VIBES) can produce has a matching decoration', () => {
    const { ctx } = setup();
    // These are exactly the "name" values VIBES in commands.js can hand to setVibeFx(), except the unmatched
    // "a new shade" fallback, which intentionally gets no extra decoration -- see the test below.
    for (const name of ['blue', 'indigo', 'pink', 'magenta', 'golden', 'orange', 'red', 'green']) {
        const cfg = ctx.window.VIBE_FX[name];
        assert.ok(cfg, `expected a decoration for vibe "${name}"`);
        assert.ok(['fall', 'rise', 'drift', 'sparkle'].includes(cfg.kind));
        assert.ok(Array.isArray(cfg.shapes) && cfg.shapes.length);
        assert.ok(Array.isArray(cfg.colors) && cfg.colors.length);
        assert.ok(cfg.count > 0);
    }
});

test('an unmatched vibe ("a new shade") gets no decoration, only the colour already set elsewhere', () => {
    const { ctx, tick, fxCtx } = setup();
    ctx.setVibeFx('a new shade');
    tick(16, 60);
    assert.ok(fxCtx(), 'the canvas can still exist (harmless, just empty)');
    assert.strictEqual(fxCtx().calls.length, 0, 'but nothing should ever have been spawned or drawn on it');
});

test('reduced motion: never touches the canvas at all', () => {
    const { ctx, tick, fxCtx } = setup({ reducedMotion: true });
    ctx.setVibeFx('pink');
    tick(16, 60);
    assert.strictEqual(fxCtx(), null, 'setVibeFx should return before ever creating/looking up the canvas');
});

test('no 2D canvas context available (old/unusual browser): no decoration, never throws', () => {
    const { ctx, tick, fxCtx } = setup({ no2d: true });
    assert.doesNotThrow(() => ctx.setVibeFx('pink'));
    tick(16, 30);
    assert.strictEqual(fxCtx(), null, 'getContext("2d") returned null, so there is nothing to draw with');
    assert.doesNotThrow(() => ctx.stopVibeFx());
});

test("can't even create a canvas element: defensive, never throws", () => {
    const { ctx } = setup({ noCanvas: true });
    assert.doesNotThrow(() => ctx.setVibeFx('pink'));
    assert.doesNotThrow(() => ctx.stopVibeFx());
});

test('a romantic song: petals spawn, drift into view, and are actually drawn', () => {
    const { ctx, tick, fxCtx } = setup();
    ctx.setVibeFx('pink');
    tick(16, 90);                                    // ~1.5s of frames: long enough to spawn, fade in, and draw
    assert.ok(fxCtx(), 'canvas context should have been created');
    assert.ok(fxCtx().calls.includes('clear'), 'each frame clears the previous one');
    assert.ok(fxCtx().calls.includes('fill'), 'at least one petal should actually have been painted');
});

test('stopping winds the effect down instead of cutting it off dead: existing petals finish, nothing new spawns', () => {
    const { ctx, tick, fxCtx } = setup();
    ctx.setVibeFx('pink');
    tick(16, 90);
    const paintedWhileActive = fxCtx().calls.filter(c => c === 'fill').length;
    assert.ok(paintedWhileActive > 0);

    ctx.stopVibeFx();
    fxCtx().calls.length = 0;
    tick(16, 5);                                     // just after stopping, the petals already on screen are still there
    const paintedRightAfterStop = fxCtx().calls.filter(c => c === 'fill').length;
    assert.ok(paintedRightAfterStop > 0, 'existing petals should still be drawn for a bit, not vanish instantly');

    tick(16, 700);                                     // let everything already in flight finish falling (well under the 14s max-life safety net)
    fxCtx().calls.length = 0;                           // now check a short fresh window, not calls accumulated over the whole wait
    tick(16, 20);
    const paintedLongAfterStop = fxCtx().calls.filter(c => c === 'fill').length;
    assert.strictEqual(paintedLongAfterStop, 0, 'eventually everything should have finished falling/fading and nothing new should have spawned');
});

test('rising particles (e.g. a motivation/anger vibe) are not culled before they ever reach the screen', () => {
    const { ctx, tick, fxCtx } = setup();
    ctx.setVibeFx('red');                              // "rise": embers start just below the bottom edge, heading up
    tick(16, 20);                                      // a handful of frames: particles should already be visible, not discarded on frame 1
    assert.ok(fxCtx().calls.includes('fill'), 'embers should be drawn shortly after starting, not culled as "offscreen" immediately');
});
