// ==========================================
// --- 3D BACKGROUND: GPU-driven multi-band audio-reactive particle field ---
// Static buffers (position, aTarget, aSphere, aSeed) are uploaded ONCE to the GPU.
// Every frame, a zero-allocation Web Audio FFT analyzer extracts 6 log-spaced frequency bands,
// spectral-flux beat onsets, spectral centroid, and RMS energy from live audio (local music,
// YouTube tab audio, Mindsence TTS voice, or live microphone) and feeds scalar uniforms to the
// vertex/fragment shaders for smooth 60-144 FPS audio-reactive motion.
// ==========================================
let scene, camera, renderer, particles_3d;
let pointUniforms = {
    uLive:     { value: 0 },
    uProg:     { value: 0 },
    uPulse:    { value: 0 },
    uSub:      { value: 0 },
    uBass:     { value: 0 },
    uLowMid:   { value: 0 },
    uMid:      { value: 0 },
    uHighMid:  { value: 0 },
    uTreble:   { value: 0 },
    uBeat:     { value: 0 },
    uCentroid: { value: 0.35 },
    uEnergy:   { value: 0 },
    uTime:     { value: 0 }
};
let shownPulse = 0, introT = 0, lastFrameT = null;
let perfAcc = 0, perfFrames = 0, quality = 1;

let count = window.innerWidth < 768 ? 10000 : 24000;
let sceneReady = false;

// ---- Zero-allocation real-time audio DSP state ----
const _FLUX_WIN = 45;
const _BAND_EDGES_HZ = [20, 65, 250, 750, 2200, 6000, 16000];
let _fftBuf = null;
let _prevSpec = null;
let _fluxHist = new Float32Array(_FLUX_WIN);
let _fluxIdx = 0, _fluxCount = 0, _lastBeatMs = 0;
let _bandPeaks = new Float32Array([0.35, 0.35, 0.3, 0.28, 0.24, 0.2]);
const _rawBands = new Float32Array(6);
const _smBands = new Float32Array(6);
let _smBeat = 0, _smCentroid = 0.35, _smEnergy = 0;
let _audioPhase = 0;
let _rotVelY = 0.001, _rotVelX = 0, _rotVelZ = 0;

function _ensureFftBuffers(binCount) {
    if (!_fftBuf || _fftBuf.length !== binCount) {
        _fftBuf = new Uint8Array(binCount);
        _prevSpec = new Float32Array(binCount);
        _fluxHist.fill(0);
        _fluxIdx = 0;
        _fluxCount = 0;
    }
}

function _smoothStep(cur, target, dt, atk, rel) {
    const rate = target > cur ? atk : rel;
    return cur + (target - cur) * (1 - Math.exp(-dt * rate));
}

// Compute 6 log-spaced bands, spectral-flux beat onset, spectral centroid, and energy from an AnalyserNode.
function _analyzeNode(node, dt, nowMs) {
    const bins = node.frequencyBinCount;
    if (!bins) return false;
    _ensureFftBuffers(bins);
    node.getByteFrequencyData(_fftBuf);

    const sr = (node.context && node.context.sampleRate) ? node.context.sampleRate : 48000;
    const nyquist = sr * 0.5;
    const hzPerBin = nyquist / bins;

    // 1. Extract 6 log-spaced frequency bands with gentle adaptive auto-gain (AGC).
    let totalMag = 0, weightedFreq = 0, energySq = 0;
    for (let b = 0; b < 6; b++) {
        let i0 = Math.max(1, Math.floor(_BAND_EDGES_HZ[b] / hzPerBin));
        let i1 = Math.min(bins - 1, Math.max(i0 + 1, Math.ceil(_BAND_EDGES_HZ[b + 1] / hzPerBin)));
        let sum = 0, peak = 0;
        for (let i = i0; i < i1; i++) {
            const v = _fftBuf[i] / 255;
            sum += v;
            if (v > peak) peak = v;
        }
        const avg = sum / (i1 - i0);
        // Blend RMS-like average and band peak so punchy transients stay crisp.
        const raw = avg * 0.65 + peak * 0.35;
        // Slow-decaying adaptive peak with noise floor so quiet songs react and loud drops don't clip.
        const decay = Math.exp(-dt * 0.35);
        _bandPeaks[b] = Math.max(0.22, _bandPeaks[b] * decay, raw);
        const norm = Math.min(1.35, Math.max(0, (raw - 0.025) / (_bandPeaks[b] - 0.02)));
        _rawBands[b] = norm;
    }

    // 2. Half-wave rectified spectral flux (onset detection) + spectral centroid + RMS energy.
    let flux = 0;
    const fluxMaxBin = Math.min(bins - 1, Math.ceil(4500 / hzPerBin));
    for (let i = 1; i < bins; i++) {
        const v = _fftBuf[i] / 255;
        const pwr = v * v;
        energySq += pwr;
        if (v > 0.04) {
            totalMag += pwr;
            weightedFreq += pwr * (i * hzPerBin);
        }
        if (i <= fluxMaxBin) {
            const diff = v - _prevSpec[i];
            if (diff > 0) {
                // Weight kick/snare zone slightly higher for rhythmic accuracy.
                flux += i * hzPerBin < 350 ? diff * 1.45 : diff * 0.65;
            }
        }
        _prevSpec[i] = v;
    }

    const rms = Math.sqrt(energySq / bins);
    if (totalMag < 0.02) return false; // silent buffer

    const centroidHz = weightedFreq / totalMag;
    const centroidNorm = Math.min(1, Math.max(0, Math.log2(Math.max(80, centroidHz) / 80) / Math.log2(10000 / 80)));

    // Rolling mean & stddev of spectral flux over the last ~0.75s.
    _fluxHist[_fluxIdx] = flux;
    _fluxIdx = (_fluxIdx + 1) % _FLUX_WIN;
    if (_fluxCount < _FLUX_WIN) _fluxCount++;
    let mean = 0;
    for (let i = 0; i < _fluxCount; i++) mean += _fluxHist[i];
    mean /= _fluxCount;
    let variance = 0;
    for (let i = 0; i < _fluxCount; i++) {
        const d = _fluxHist[i] - mean;
        variance += d * d;
    }
    const std = Math.sqrt(variance / _fluxCount);
    const threshold = mean + 1.45 * std + 0.35;
    if (flux > threshold && (nowMs - _lastBeatMs) > 135) {
        const strength = Math.min(1.0, (flux - threshold) / (std * 2.2 + 1.2) + 0.45);
        _smBeat = Math.max(_smBeat, strength);
        _lastBeatMs = nowMs;
    } else {
        _smBeat *= Math.exp(-dt * 8.5);
    }

    // Asymmetric dt-compensated smoothing: snappy attack, silky release.
    for (let b = 0; b < 6; b++) {
        _smBands[b] = _smoothStep(_smBands[b], _rawBands[b], dt, 26, 7.5);
    }
    _smCentroid = _smoothStep(_smCentroid, centroidNorm, dt, 10, 5);
    _smEnergy = _smoothStep(_smEnergy, Math.min(1.2, rms * 2.4), dt, 18, 6);
    return true;
}

function _decayAudio(dt) {
    const k = Math.exp(-dt * 5.5);
    for (let b = 0; b < 6; b++) _smBands[b] *= k;
    _smBeat *= Math.exp(-dt * 8.0);
    _smEnergy *= k;
    _smCentroid = _smoothStep(_smCentroid, 0.35, dt, 3, 3);
}

// Non-repetitive track-seeded fallback ONLY when YouTube plays without Tab Audio Sync.
function _updateYtFallback(dt, nowMs) {
    const vol = (typeof window !== 'undefined' && typeof window.ytVolumeFrac === 'number') ? window.ytVolumeFrac : 0.8;
    if (vol <= 0.01) { _decayAudio(dt); return; }
    const seed = (typeof window !== 'undefined' && typeof window.ytTrackSeed === 'number') ? window.ytTrackSeed : 1.73;
    let t = nowMs / 1000;
    if (typeof window !== 'undefined' && typeof window.ytCurrentTime === 'number') {
        t = window.ytCurrentTime + Math.max(0, (nowMs / 1000) - (window.ytCurrentTimeAt || 0));
    }
    // Derive unique per-track groove tempo (88-134 BPM) and phrasing from the track seed.
    const bpm = 88 + (seed % 46);
    const beatPos = (t * bpm) / 60;
    const barFrac = beatPos % 4;
    const phrase = 0.65 + 0.35 * Math.sin(t * 0.21 + seed);
    const ph = beatPos % 1;
    const kick = Math.exp(-ph * 5.2) * (barFrac < 1 || (barFrac >= 2 && barFrac < 3) ? 1.0 : 0.72);
    const snare = Math.exp(-(((beatPos + 0.5) % 1)) * 6.5) * 0.75;
    const swell = (0.5 + 0.5 * Math.sin(t * (1.3 + (seed % 1.1)) + seed * 2.1)) * phrase;
    const shimmer = 0.5 + 0.5 * Math.sin(t * (3.7 + (seed % 2.3)) + Math.cos(t * 1.9));

    _smBands[0] = _smoothStep(_smBands[0], kick * 0.78 * vol * phrase, dt, 20, 7);
    _smBands[1] = _smoothStep(_smBands[1], (kick * 0.65 + swell * 0.25) * vol, dt, 18, 7);
    _smBands[2] = _smoothStep(_smBands[2], (swell * 0.55 + snare * 0.3) * vol, dt, 14, 6);
    _smBands[3] = _smoothStep(_smBands[3], (snare * 0.5 + swell * 0.4) * vol, dt, 16, 6);
    _smBands[4] = _smoothStep(_smBands[4], (snare * 0.6 + shimmer * 0.25) * vol, dt, 18, 7);
    _smBands[5] = _smoothStep(_smBands[5], shimmer * 0.45 * vol * phrase, dt, 20, 8);
    _smBeat = _smoothStep(_smBeat, kick > 0.72 ? kick * vol * 0.85 : 0, dt, 28, 9);
    _smCentroid = _smoothStep(_smCentroid, 0.28 + shimmer * 0.42, dt, 8, 5);
    _smEnergy = _smoothStep(_smEnergy, (0.28 + kick * 0.4 + swell * 0.25) * vol, dt, 14, 6);
}

function _pickActiveAnalyser() {
    if (typeof window === 'undefined') return null;
    if (typeof window.getSpeechAnalyser === 'function') {
        const s = window.getSpeechAnalyser();
        if (s) return s;
    }
    if (typeof window.getMicAnalyser === 'function') {
        const m = window.getMicAnalyser();
        if (m) return m;
    }
    if (typeof window.getYtAnalyser === 'function') {
        const y = window.getYtAnalyser();
        if (y) return y;
    }
    if (typeof window.getMusicAnalyser === 'function') {
        const mu = window.getMusicAnalyser();
        if (mu) return mu;
    }
    if (typeof isAudioInitialized !== 'undefined' && isAudioInitialized && typeof isMusicPlaying !== 'undefined' && isMusicPlaying && !(typeof isTemporarilyMuted !== 'undefined' && isTemporarilyMuted) && typeof analyser !== 'undefined' && analyser) {
        return analyser;
    }
    return null;
}

// Use a shared direction for each point so the live voice sphere has a continuous surface.
function _sphereTargetPositions(n, radius) {
    const xyz = new Float32Array(n * 3);
    for (let i = 0; i < xyz.length; i += 3) {
        const z = Math.random() * 2 - 1, a = Math.random() * 2 * Math.PI;
        const r = Math.sqrt(1 - z * z) * radius;
        xyz[i] = r * Math.cos(a);
        xyz[i + 1] = r * Math.sin(a);
        xyz[i + 2] = z * radius;
    }
    return xyz;
}

function init3D() {
    const holder = document.getElementById('canvas-container');
    if (!holder || typeof THREE === 'undefined') return;                 // no WebGL library: plain dark background
    try {
        scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1000); camera.position.z = 5;
        // antialias off: it does nothing useful for tiny points but costs fill-rate
        renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
        renderer.setSize(window.innerWidth, window.innerHeight);
        holder.appendChild(renderer.domElement);

        // The base scene is a cloud. Blend into a smaller sphere when live voice opens.
        const positions = new Float32Array(count * 3);
        const targets = new Float32Array(count * 3);
        const seeds = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            const j = i * 3;
            positions[j]     = (Math.random() - 0.5) * 10;
            positions[j + 1] = (Math.random() - 0.5) * 10;
            positions[j + 2] = (Math.random() - 0.5) * 10;
            targets[j]       = (Math.random() - 0.5) * 5;
            targets[j + 1]   = (Math.random() - 0.5) * 5;
            targets[j + 2]   = (Math.random() - 0.5) * 5;
            // aSeed: x = frequency band [0..1], y = unique phase [0..2PI], z = radial/shimmer weight [0..1]
            seeds[j]         = Math.random();
            seeds[j + 1]     = Math.random() * Math.PI * 2;
            seeds[j + 2]     = Math.random();
        }
        const geometry = new THREE.BufferGeometry();
        const posAttr = new THREE.BufferAttribute(positions, 3); posAttr.setUsage?.(THREE.StaticDrawUsage);
        const tgtAttr = new THREE.BufferAttribute(targets, 3);   tgtAttr.setUsage?.(THREE.StaticDrawUsage);
        const sphAttr = new THREE.BufferAttribute(_sphereTargetPositions(count, 1.35), 3); sphAttr.setUsage?.(THREE.StaticDrawUsage);
        const seedAttr = new THREE.BufferAttribute(seeds, 3);    seedAttr.setUsage?.(THREE.StaticDrawUsage);
        geometry.setAttribute('position', posAttr);
        geometry.setAttribute('aTarget', tgtAttr);
        geometry.setAttribute('aSphere', sphAttr);
        geometry.setAttribute('aSeed', seedAttr);

        const material = new THREE.PointsMaterial({ color: 0x45f3ff, size: 0.012, transparent: true, opacity: 0.42 });
        material.onBeforeCompile = (shader) => {
            for (const k in pointUniforms) shader.uniforms[k] = pointUniforms[k];
            shader.vertexShader = shader.vertexShader
                .replace(
                    '#include <common>',
                    `attribute vec3 aTarget;
attribute vec3 aSphere;
attribute vec3 aSeed;
uniform float uLive;
uniform float uProg;
uniform float uPulse;
uniform float uSub;
uniform float uBass;
uniform float uLowMid;
uniform float uMid;
uniform float uHighMid;
uniform float uTreble;
uniform float uBeat;
uniform float uCentroid;
uniform float uEnergy;
uniform float uTime;
varying float vBandAmp;
varying float vBandId;
#include <common>`
                )
                .replace(
                    '#include <begin_vertex>',
                    `vec3 basePos = mix(aTarget, aSphere, uLive);
float bIdx = aSeed.x * 5.0;
float bandVal = mix(uSub, uBass, clamp(bIdx, 0.0, 1.0));
bandVal = mix(bandVal, uLowMid, clamp(bIdx - 1.0, 0.0, 1.0));
bandVal = mix(bandVal, uMid, clamp(bIdx - 2.0, 0.0, 1.0));
bandVal = mix(bandVal, uHighMid, clamp(bIdx - 3.0, 0.0, 1.0));
bandVal = mix(bandVal, uTreble, clamp(bIdx - 4.0, 0.0, 1.0));

float dist = length(basePos);
vec3 dir = dist > 0.0001 ? (basePos / dist) : vec3(0.0, 1.0, 0.0);

// 1. Radial frequency expansion + outward traveling beat shockwave
float shock = uBeat * sin(dist * 3.4 - uTime * 7.5 + aSeed.y * 0.35) * (0.14 + 0.18 * aSeed.z);
float radialPush = (uSub * 0.16 + bandVal * 0.38 + uPulse * 0.18 + shock);

// 2. 3D harmonic wave flow driven by low-mid & mid frequencies (breaks uniform scaling)
float waveT = uTime * (1.2 + uCentroid * 1.4) + aSeed.y;
vec3 flow = vec3(
    sin(basePos.y * 1.65 + waveT) * uMid + cos(basePos.z * 1.3 - waveT * 0.7) * uLowMid,
    cos(basePos.x * 1.65 - waveT * 0.9) * uMid + sin(basePos.z * 1.4 + waveT) * uHighMid,
    sin(basePos.x * 1.45 + basePos.y * 1.2 + waveT * 0.8) * (uLowMid + uMid) * 0.5
) * (0.26 * (0.45 + 0.55 * aSeed.z));

// 3. High-frequency crystalline micro-sparkle for hi-hats, cymbals & vocal air
float sparkleMask = smoothstep(0.55, 1.0, aSeed.x);
vec3 sparkle = vec3(
    sin(uTime * 15.0 + aSeed.y * 7.0),
    cos(uTime * 13.5 + aSeed.y * 5.3),
    sin(uTime * 17.0 - aSeed.y * 6.1)
) * (uTreble * 0.12 + uHighMid * 0.06) * sparkleMask;

vec3 audioPos = basePos * (1.0 + uPulse * 0.22) + dir * radialPush + flow + sparkle;
vec3 transformed = mix(position, audioPos, uProg);
vBandAmp = clamp(bandVal + uBeat * 0.45, 0.0, 1.5);
vBandId = aSeed.x;`
                )
                .replace(
                    'gl_PointSize = size;',
                    'gl_PointSize = size * (1.0 + vBandAmp * 0.42 + uBeat * 0.28 + uTreble * 0.25 * smoothstep(0.65, 1.0, aSeed.x));'
                );

            shader.fragmentShader = shader.fragmentShader
                .replace(
                    '#include <common>',
                    `uniform float uCentroid;
uniform float uBeat;
uniform float uEnergy;
varying float vBandAmp;
varying float vBandId;
#include <common>`
                )
                .replace(
                    'vec4 diffuseColor = vec4( diffuse, opacity );',
                    `vec3 bassTint = vec3(0.18, 0.65, 1.0);
vec3 midTint  = diffuse;
vec3 highTint = vec3(0.75, 0.96, 1.0);
vec3 specCol  = mix(bassTint, midTint, smoothstep(0.0, 0.55, vBandId));
specCol       = mix(specCol, highTint, smoothstep(0.55, 1.0, vBandId) * clamp(uCentroid + 0.2, 0.0, 1.0));
vec3 finalCol = mix(diffuse, specCol, clamp(uEnergy * 0.75 + vBandAmp * 0.35, 0.0, 0.85));
finalCol     += vec3(0.18, 0.24, 0.30) * (uBeat * 0.35 + vBandAmp * 0.2);
float finalAlpha = clamp(opacity + vBandAmp * 0.16 + uBeat * 0.10, 0.0, 0.92);
vec4 diffuseColor = vec4( finalCol, finalAlpha );`
                );
        };

        particles_3d = new THREE.Points(geometry, material);
        particles_3d.frustumCulled = false;                               // positions are computed in the shader, so the CPU bounding sphere is wrong
        scene.add(particles_3d);
        sceneReady = true;
    } catch (e) { sceneReady = false; }                                   // WebGL unavailable: plain dark background
}

let mouseX = 0, mouseY = 0;
window.addEventListener('mousemove', (e) => { if (isArcadeActive || isRoomsActive) return; mouseX = (e.clientX / window.innerWidth - 0.5); mouseY = (e.clientY / window.innerHeight - 0.5); }, { passive: true });

let frameSkip = 0;
function animate3D() {
    requestAnimationFrame(animate3D);
    if (!sceneReady || document.hidden || isArcadeActive || isRoomsActive) { lastFrameT = null; return; }
    if (window.fxParticles === false) { if (renderer.domElement.style.visibility !== 'hidden') renderer.domElement.style.visibility = 'hidden'; lastFrameT = null; return; }
    if (renderer.domElement.style.visibility === 'hidden') renderer.domElement.style.visibility = '';
    // While the AI is writing (and not speaking), draw at half rate so the model gets the processor.
    const isSpeakingNow = typeof window.getSpeechAnalyser === 'function' && !!window.getSpeechAnalyser();
    const isReceiving = (typeof receiving !== 'undefined' && receiving);
    if (isReceiving && !isSpeakingNow && (frameSkip++ & 1)) return;

    // Real elapsed time, so speed is identical on 60Hz, 120Hz, and 144Hz screens.
    const nowMs = performance.now();
    const dt = lastFrameT === null ? (1 / 60) : Math.min((nowMs - lastFrameT) / 1000, 0.1);
    lastFrameT = nowMs;
    const f60 = dt * 60;

    // Adaptive quality: if the device can't hold ~40fps, draw fewer points (setDrawRange is free).
    if (!isReceiving && nowMs > 3000) {
        perfAcc += dt; perfFrames++;
        if (perfAcc >= 1) {
            const fps = perfFrames / perfAcc;
            if (fps < 40 && quality > 0.1) {
                quality = Math.max(0.1, quality * 0.65);
                particles_3d.geometry.setDrawRange(0, Math.floor(count * quality));
                if (quality < 0.4 && renderer.getPixelRatio() > 1) { renderer.setPixelRatio(1); renderer.setSize(window.innerWidth, window.innerHeight); }
            }
            perfAcc = 0; perfFrames = 0;
        }
    }

    // ---- Real-time audio analysis ----
    const activeNode = _pickActiveAnalyser();
    const muted = (typeof isTemporarilyMuted !== 'undefined' && isTemporarilyMuted);
    let hasAudio = false;
    if (activeNode) {
        hasAudio = _analyzeNode(activeNode, dt, nowMs);
        if (!hasAudio) _decayAudio(dt);
    } else if (typeof ytPlaying !== 'undefined' && ytPlaying && !muted) {
        _updateYtFallback(dt, nowMs);
        hasAudio = true;
    } else {
        _decayAudio(dt);
    }

    // Keep global currentBassPulse updated for any other UI listeners (e.g. vibeFx).
    const bassEnergy = _smBands[0] * 0.55 + _smBands[1] * 0.45;
    currentBassPulse = hasAudio ? Math.min(2.0, bassEnergy * 1.35 + _smBeat * 0.45) : Math.max(0, currentBassPulse - 0.05 * f60);

    // Intro glide: smooth 10%-per-frame-equivalent ease-out curve.
    if (introT < 1) { introT = Math.min(1, introT + dt / 2.5); }
    pointUniforms.uProg.value = introT >= 1 ? 1 : 1 - Math.pow(0.9, introT * 2.5 * 60);

    shownPulse += (currentBassPulse - shownPulse) * (1 - Math.pow(0.88, f60));
    const inCall = typeof isLiveModeActive !== "undefined" && isLiveModeActive;
    pointUniforms.uLive.value += ((inCall ? 1 : 0) - pointUniforms.uLive.value) * (1 - Math.pow(0.92, f60));
    pointUniforms.uPulse.value = shownPulse;

    // Advance shader time faster when music/voice is energetic, gently when calm.
    _audioPhase += dt * (0.65 + _smEnergy * 1.35 + _smBeat * 0.9);
    pointUniforms.uSub.value      = _smBands[0];
    pointUniforms.uBass.value     = _smBands[1];
    pointUniforms.uLowMid.value   = _smBands[2];
    pointUniforms.uMid.value      = _smBands[3];
    pointUniforms.uHighMid.value  = _smBands[4];
    pointUniforms.uTreble.value   = _smBands[5];
    pointUniforms.uBeat.value     = _smBeat;
    pointUniforms.uCentroid.value = _smCentroid;
    pointUniforms.uEnergy.value   = _smEnergy;
    pointUniforms.uTime.value     = _audioPhase;

    // Audio-driven organic rotation: responds to energy, beat surges, and spectral balance instead of a fixed loop.
    const sp = window.fxSpeed || 1;
    const targetRotY = (0.0008 + _smEnergy * 0.0032 + _smBeat * 0.0045 + (_smCentroid - 0.35) * 0.0022) * sp;
    const targetRotX = ((_smBands[2] - _smBands[4]) * 0.0022) * sp;
    const targetRotZ = ((_smBands[1] - _smBands[3]) * 0.0018) * sp;
    _rotVelY = _smoothStep(_rotVelY, targetRotY, dt, 10, 4);
    _rotVelX = _smoothStep(_rotVelX, targetRotX, dt, 8, 4);
    _rotVelZ = _smoothStep(_rotVelZ, targetRotZ, dt, 8, 4);

    particles_3d.rotation.y += _rotVelY * f60;
    particles_3d.rotation.x += (_rotVelX + mouseY * 0.02) * f60;
    particles_3d.rotation.z += (_rotVelZ + mouseX * 0.02) * f60;

    renderer.render(scene, camera);
}
if (typeof document !== 'undefined' && document.readyState) {
    const start3D = () => { init3D(); animate3D(); };
    if (typeof requestAnimationFrame === 'function' && typeof setTimeout === 'function') {
        requestAnimationFrame(() => setTimeout(start3D, 0));
    } else {
        start3D();
    }
} else {
    init3D(); animate3D();
}
window.addEventListener('resize', () => {
    if (!sceneReady) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}, { passive: true });
