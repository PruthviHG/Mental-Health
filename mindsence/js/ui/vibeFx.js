// ==========================================
// --- VIBE EFFECT: a short-lived decoration matching the mood of whatever is playing ---
// Cherry blossom petals drift down for a romantic song, embers rise for an angry one, fireflies glow for a
// happy one -- one small moment for every mood the colour-matching system (commands.js's VIBES) already
// recognises, not just a colour change. Starts the moment a song's vibe is applied (same place the theme
// colour is set) and winds down -- existing particles finish their fall/rise, nothing new spawns -- the moment
// the music actually stops. Pure decoration: never intercepts a click, never shifts layout, and steps aside
// for anyone who has asked their system for reduced motion, or turned the background particles off.
// ==========================================
const VIBE_FX = {
    // kind "fall": drifts down with a gentle side-to-side sway, like something falling through still air.
    pink:    { kind: "fall",  shapes: ["petal"], colors: ["#ffb3c6", "#ffd6e0", "#ff8fab"], count: 24, speed: 1.00, label: "romantic: cherry blossom" },
    indigo:  { kind: "fall",  shapes: ["drop"],  colors: ["#7f9cff", "#aab8ff"],            count: 12, speed: 0.55, label: "sad: soft rain" },
    green:   { kind: "fall",  shapes: ["leaf"],  colors: ["#8fd98f", "#6fbf6f", "#a8e6a3"], count: 16, speed: 0.75, label: "nature: drifting leaves" },
    // kind "rise": drifts up, like heat or sparks off a fire -- the harder/warmer the vibe, the faster and more flicker.
    orange:  { kind: "rise",  shapes: ["spark"], colors: ["#ffb347", "#ffd166", "#fff3bf"], count: 20, speed: 1.00, label: "motivation: rising sparks" },
    red:     { kind: "rise",  shapes: ["ember"], colors: ["#ff5a36", "#ff8a3d", "#ffcf4d"], count: 26, speed: 1.35, label: "intense: embers" },
    // kind "drift": slow, ambient, no strong direction -- a calm backdrop rather than an event.
    golden:  { kind: "drift", shapes: ["glow"],  colors: ["#ffe9a8", "#fff6d9", "#ffd57a"], count: 16, speed: 0.45, label: "happy: fireflies" },
    blue:    { kind: "drift", shapes: ["glow"],  colors: ["#a8d8ff", "#cfeaff"],            count: 12, speed: 0.35, label: "calm: soft mist" },
    // kind "sparkle": quick, short-lived flashes -- a club-light flicker, not a slow drift.
    magenta: { kind: "sparkle", shapes: ["flash"], colors: ["#ff4fd8", "#c04fff", "#4fd8ff", "#4fffe0"], count: 22, speed: 1.0, label: "party: light flashes" }
};

let _vfxCanvas = null, _vfxCtx = null, _vfxParticles = [], _vfxCfg = null, _vfxActive = false, _vfxLastT = null, _vfxRunning = false;
const _VFX_MAX_LIFE = 14;    // seconds a single particle is allowed to live, so a stopped effect always finishes cleanly

function _vfxReducedMotion() {
    try { return typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
    catch (e) { return false; }
}

function _vfxEnsureCanvas() {
    if (_vfxCanvas || typeof document === "undefined") return _vfxCanvas;
    const existing = document.getElementById("vibe-fx-canvas");
    const holder = document.getElementById("canvas-container");
    const made = existing || document.createElement("canvas");
    if (!made) return null;                              // defensive: a browser/environment that can't even create the element
    _vfxCanvas = made;
    if (!existing) {
        _vfxCanvas.id = "vibe-fx-canvas";
        _vfxCanvas.setAttribute("aria-hidden", "true");
        (holder && holder.parentNode ? holder.parentNode : document.body).insertBefore(_vfxCanvas, holder ? holder.nextSibling : null);
    }
    try { _vfxCtx = _vfxCanvas.getContext("2d"); } catch (e) { _vfxCtx = null; }
    _vfxResize();
    window.addEventListener("resize", _vfxResize, { passive: true });
    return _vfxCanvas;
}
function _vfxResize() {
    if (!_vfxCanvas) return;
    _vfxCanvas.width = window.innerWidth;
    _vfxCanvas.height = window.innerHeight;
}

function _vfxSpawn(cfg) {
    const shape = cfg.shapes[(Math.random() * cfg.shapes.length) | 0];
    const color = cfg.colors[(Math.random() * cfg.colors.length) | 0];
    const w = _vfxCanvas.width, h = _vfxCanvas.height;
    const size = 5 + Math.random() * 9;
    const base = {
        kind: cfg.kind, shape, color, size,                 // kind is copied onto the particle itself: cfg can be cleared (song stopped) while this particle still has to finish falling/rising correctly
        rot: Math.random() * Math.PI * 2, rotSpeed: (Math.random() - 0.5) * 1.2,
        swayPhase: Math.random() * Math.PI * 2, swayAmp: 18 + Math.random() * 26,
        born: 0, flashT: Math.random() * 0.6
    };
    // "fall"/"rise" particles start just off the edge they're heading away from, close enough that they always
    // cross into view rather than being culled as "offscreen" before they ever arrive.
    // Speeds are in real pixels per second (this file is dt-driven throughout, see _vfxFrame): tuned so a petal
    // takes a few real seconds to cross a typical screen, not tens of seconds.
    if (cfg.kind === "fall") return { ...base, x: Math.random() * w, y: -20 - Math.random() * 40, vy: (110 + Math.random() * 70) * cfg.speed };
    if (cfg.kind === "rise") return { ...base, x: Math.random() * w, y: h + 20 + Math.random() * 40, vy: -(110 + Math.random() * 90) * cfg.speed };
    if (cfg.kind === "sparkle") return { ...base, x: Math.random() * w, y: Math.random() * h, vy: 0 };
    return { ...base, x: Math.random() * w, y: Math.random() * h, vy: -(18 + Math.random() * 24) * cfg.speed };   // drift
}

function _vfxDraw(ctx, p) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.globalAlpha = p.alpha;
    ctx.fillStyle = p.color;
    const s = p.size;
    if (p.shape === "petal") {
        ctx.beginPath();
        ctx.moveTo(0, -s); ctx.bezierCurveTo(s * 0.9, -s * 0.5, s * 0.9, s * 0.5, 0, s); ctx.bezierCurveTo(-s * 0.9, s * 0.5, -s * 0.9, -s * 0.5, 0, -s);
        ctx.fill();
    } else if (p.shape === "leaf") {
        ctx.beginPath();
        ctx.ellipse(0, 0, s, s * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
    } else if (p.shape === "drop") {
        ctx.beginPath();
        ctx.ellipse(0, 0, s * 0.45, s * 0.8, 0, 0, Math.PI * 2);
        ctx.fill();
    } else {                                                        // spark / ember / glow / flash: a soft glowing dot
        const flicker = p.shape === "flash" ? (0.4 + 0.6 * Math.abs(Math.sin((p.born + p.flashT) * 7))) : 1;
        ctx.globalAlpha = p.alpha * flicker;
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, s);
        grad.addColorStop(0, p.color); grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.arc(0, 0, s, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
}

function _vfxFrame() {
    if (!_vfxRunning) return;
    requestAnimationFrame(_vfxFrame);
    if (!_vfxCanvas || typeof document === "undefined" || document.hidden) { _vfxLastT = null; return; }
    if (window.fxParticles === false) { if (_vfxCanvas.style.visibility !== "hidden") _vfxCanvas.style.visibility = "hidden"; return; }
    if (_vfxCanvas.style.visibility === "hidden") _vfxCanvas.style.visibility = "";

    const now = performance.now();
    const dt = _vfxLastT === null ? (1 / 60) : Math.min((now - _vfxLastT) / 1000, 0.1);
    _vfxLastT = now;
    const w = _vfxCanvas.width, h = _vfxCanvas.height;
    _vfxCtx.clearRect(0, 0, w, h);

    if (_vfxActive && _vfxCfg) {
        const need = _vfxCfg.count - _vfxParticles.length;
        for (let i = 0; i < need; i++) if (Math.random() < 0.6) _vfxParticles.push(_vfxSpawn(_vfxCfg));
    }

    _vfxParticles = _vfxParticles.filter(p => {
        p.born += dt;
        p.rot += p.rotSpeed * dt;
        if (p.kind === "fall" || p.kind === "drift") p.x += Math.sin(p.swayPhase + p.born * 1.1) * p.swayAmp * dt * 0.6;
        p.y += p.vy * dt;
        const fadeIn = Math.min(1, p.born / 0.5);
        // Each particle is only "offscreen" once it has passed all the way through, on the side it was heading
        // towards -- a "fall" particle starting just above the top must never be culled for being above the
        // top, or it would vanish before ever falling into view; same the other way around for "rise".
        const offscreen = p.kind === "rise" ? p.y < -40 : p.kind === "fall" ? p.y > h + 40 : (p.y < -40 || p.y > h + 40);
        const expired = p.born > _VFX_MAX_LIFE;
        p.alpha = fadeIn * (expired ? Math.max(0, 1 - (p.born - _VFX_MAX_LIFE) * 2) : 1) * 0.85;
        if (offscreen || expired) return false;
        _vfxDraw(_vfxCtx, p);
        return true;
    });

    if (!_vfxActive && _vfxParticles.length === 0) _vfxRunning = false;   // nothing left to animate: stop drawing until the next vibe
}

// Called from the same place the theme colour is set, with the same mood name (commands.js's VIBES "name" field).
function setVibeFx(name) {
    if (typeof window !== "undefined" && (window.vibeAuto === false)) { /* still allow: colour-match being off doesn't have to mean fx off */ }
    if (_vfxReducedMotion() || typeof requestAnimationFrame === "undefined") return;
    if (!_vfxEnsureCanvas() || !_vfxCtx) return;
    const cfg = VIBE_FX[name];
    _vfxCfg = cfg || null;                                // an unmatched/"a new shade" title: colour still changes, no extra decoration
    _vfxActive = !!cfg;
    if (_vfxActive && !_vfxRunning) { _vfxRunning = true; _vfxLastT = null; requestAnimationFrame(_vfxFrame); }
}

// Called wherever music/video actually stops (paused, closed, ended). Existing particles finish naturally; nothing new spawns.
function stopVibeFx() {
    _vfxActive = false;
    _vfxCfg = null;
}

if (typeof window !== "undefined") { window.setVibeFx = setVibeFx; window.stopVibeFx = stopVibeFx; window.VIBE_FX = VIBE_FX; }
