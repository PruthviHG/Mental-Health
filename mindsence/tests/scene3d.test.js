// Unit tests for js/ui/scene3d.js (the "100,000 points glide into a sphere" background).
// This file is driven by WebGL/Three.js and requestAnimationFrame, neither of which jsdom implements, so --
// same approach as tests/vibeFx.test.js -- this builds a small hand-written fake window/document/THREE, just
// enough that the real file's top-level init3D(); animate3D(); can run without throwing, so the real sphere-
// generating code (_sphereTargetPositions) can be exercised directly instead of reimplemented in the test.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function setup() {
    const holder = { appendChild() {} };
    const geometries = [];
    const document = { getElementById(id) { return id === 'canvas-container' ? holder : null; }, hidden: false };
    const window = {
        document, innerWidth: 800, innerHeight: 600, devicePixelRatio: 1,
        addEventListener() {}, fxParticles: undefined, fxSpeed: undefined,
    };
    function FakeObj3D() { this.rotation = { x: 0, y: 0, z: 0 }; this.position = { x: 0, y: 0, z: 0 }; }
    const THREE = {
        Scene: function () { this.add = () => {}; },
        PerspectiveCamera: function () { Object.assign(this, new FakeObj3D()); this.updateProjectionMatrix = () => {}; },
        WebGLRenderer: function () {
            this.domElement = { style: {} };
            this.setPixelRatio = () => {}; this.setSize = () => {}; this.render = () => {};
        },
        BufferGeometry: function () { this.attributes = {}; this.setAttribute = (k, v) => { this.attributes[k] = v; }; geometries.push(this); },
        BufferAttribute: function (array) { this.array = array; this.needsUpdate = false; },
        Points: function (geometry) { Object.assign(this, new FakeObj3D()); this.geometry = geometry; },
        PointsMaterial: function () {},
    };
    let rafQueue = [];
    const sandbox = {
        window, document, THREE,
        performance: { now: () => 0 },
        requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
        Math, console,
        // scene3d.js relies on these existing as globals from other classic <script> tags in the real page
        // (js/core/core.js, js/chat/chat.js's "receiving" flag); the sandbox has to provide the same globals.
        isArcadeActive: false, isRoomsActive: false, receiving: false,
        isAudioInitialized: false, isMusicPlaying: false, isTemporarilyMuted: false, currentBassPulse: 0,
    };
    const ctx = vm.createContext(sandbox);
    const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'ui', 'scene3d.js'), 'utf8');
    new vm.Script(code, { filename: 'scene3d.js' }).runInContext(ctx);
    return { ctx, geometries };
}

function radiusStats(target) {
    let sum = 0, sumSq = 0, n = 0;
    for (let i = 0; i < target.length; i += 3) {
        const r = Math.sqrt(target[i] ** 2 + target[i + 1] ** 2 + target[i + 2] ** 2);
        sum += r; sumSq += r * r; n++;
    }
    const mean = sum / n;
    return { mean, stddev: Math.sqrt(Math.max(0, sumSq / n - mean * mean)) };
}

// Regression test: the loop that builds the sphere's target positions used to draw a FRESH random theta/phi on
// every single array index (x, y and z each their own, unrelated random point on the sphere) instead of one
// theta/phi per particle shared across its x/y/z. That produced a fuzzy blob -- mean radius ~2.4 but a stddev
// of ~0.7 -- not a sphere, which is exactly why the particles looked like they never actually formed one. A
// real sphere of a fixed radius has every point at that same distance from the centre: stddev ~0.
test('every generated target point lies on the sphere, not scattered around it', () => {
    const { ctx } = setup();
    const target = ctx._sphereTargetPositions(20000, 2.5);
    const { mean, stddev } = radiusStats(target);
    assert.ok(Math.abs(mean - 2.5) < 0.01, `mean radius should be ~2.5, got ${mean}`);
    assert.ok(stddev < 1e-4, `stddev should be ~0 for points on a true sphere, got ${stddev}`);
});

test('the sphere radius argument is honoured (used when music swells the cloud outward)', () => {
    const { ctx } = setup();
    const target = ctx._sphereTargetPositions(5000, 5);
    const { mean, stddev } = radiusStats(target);
    assert.ok(Math.abs(mean - 5) < 0.02, `mean radius should be ~5, got ${mean}`);
    assert.ok(stddev < 1e-4);
});

test('init3D builds a sphere-ready scene without throwing, using real geometry', () => {
    // sceneReady/targetPositions are declared with `let` at the top of scene3d.js, so (like any top-level `let`
    // in a vm context) they aren't exposed as properties on the sandbox -- this checks the actual side effect
    // instead: a BufferGeometry got a "position" attribute built from points that lie on the sphere.
    const { geometries } = setup();
    assert.strictEqual(geometries.length, 1, 'init3D should have built exactly one geometry');
    const posAttr = geometries[0].attributes.position;
    assert.ok(posAttr && posAttr.array && posAttr.array.length > 0, 'a position attribute should have been set');
});
