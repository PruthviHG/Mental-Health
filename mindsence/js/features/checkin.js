// ==========================================
// --- SELF-CHECK: an optional, gentle check-in built on published screening scales ---
// The questions, scoring rules, tips and citations live in assets/data/checkin.json (the PDF report reads the same file).
// Scales: PHQ-9, GAD-7, Mini-SPIN, RRS-Brooding, WHO-5, Three-Item Loneliness Scale, Brief Resilience Scale.
// It is NOT a diagnosis. Percentages mean "how strongly the answers match an area", never "chance of having a disorder".
// Results stay on this device (localStorage) unless the person downloads the PDF report.
// ==========================================
(function () {
    if (typeof document === "undefined") return;
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const LS = "mindsence_checkins_v1:";
    let data = null, modal = null, body = null, corner = null, closeBtn = null;
    let chosen = new Set(), queue = [], pos = 0, answers = {}, habitAns = {}, safetyFlag = false, lastEntry = null;

    // ---------- pure scoring (also used by the tests) ----------
    function scoreArea(area, idxs) {
        const lo = area.values[0], hi = area.values[area.values.length - 1];
        const vals = idxs.map((ix, i) => { const v = area.values[ix]; return area.items[i].rev ? (lo + hi) - v : v; });
        const sum = vals.reduce((a, b) => a + b, 0);
        if (area.mean) return Math.round((sum / vals.length) * 100) / 100;
        return sum * (area.mult || 1);
    }
    function levelOf(area, score) { for (const b of area.bands) if (score <= b.max) return b.level; return area.bands[area.bands.length - 1].level; }
    function attentionPct(area, score) {
        let p = (score - area.min) / (area.max - area.min); p = Math.max(0, Math.min(1, p));
        if (area.polarity === "wellbeing") p = 1 - p;
        return Math.round(p * 100);
    }
    function balanceOf(areas, scores) {
        const ids = Object.keys(scores); if (!ids.length) return 0;
        const pcts = ids.map(id => attentionPct(areas.find(a => a.id === id), scores[id]));
        return Math.round(100 - pcts.reduce((a, b) => a + b, 0) / pcts.length);
    }
    if (typeof window !== "undefined") window.CheckinScoring = { scoreArea, levelOf, attentionPct, balanceOf };

    // ---------- storage (this device only) ----------
    function key() { try { const u = (typeof authState !== "undefined" && authState.user && authState.user.email) || "guest"; return LS + u; } catch (e) { return LS + "guest"; } }
    function loadHistory() { try { const h = JSON.parse(localStorage.getItem(key()) || "[]"); return Array.isArray(h) ? h : []; } catch (e) { return []; } }
    function saveHistory(h) { try { localStorage.setItem(key(), JSON.stringify(h.slice(-200))); } catch (e) { /* storage blocked or full: the result still shows */ } }
    function average(h) { return h.length ? Math.round(h.reduce((a, e) => a + e.balance, 0) / h.length) : null; }
    function averageScores(h) {
        const out = {};
        data.areas.forEach(a => { const v = h.filter(e => e.scores && typeof e.scores[a.id] === "number").map(e => e.scores[a.id]); if (v.length) out[a.id] = Math.round((v.reduce((x, y) => x + y, 0) / v.length) * 100) / 100; });
        return out;
    }
    function updateCorner() {
        if (!corner) return;
        const h = loadHistory(), avg = average(h);
        corner.textContent = avg === null ? "No checks yet" : `Average balance ${avg} · ${h.length} ${h.length === 1 ? "check" : "checks"}`;
        corner.title = "The average Balance score of all your saved check-ins on this device. Higher is calmer.";
    }

    // ---------- shell ----------
    function build() {
        modal = el("div", "ck-modal hidden"); modal.id = "checkin-modal";
        modal.setAttribute("role", "dialog"); modal.setAttribute("aria-modal", "true"); modal.setAttribute("aria-labelledby", "ck-title");
        const card = el("div", "ck-card");
        const head = el("div", "ck-head");
        const h = el("h2", "ck-title", "SELF-CHECK"); h.id = "ck-title";
        corner = el("span", "ck-corner"); corner.setAttribute("role", "status");
        closeBtn = el("button", "ck-close", "×"); closeBtn.type = "button"; closeBtn.setAttribute("aria-label", "Close self-check"); closeBtn.onclick = closeCheckin;
        head.append(h, corner, closeBtn);
        body = el("div", "ck-body");
        card.append(head, body); modal.appendChild(card);
        modal.addEventListener("pointerdown", (e) => { if (e.target === modal) closeCheckin(); });
        document.addEventListener("keydown", onKey);
        document.body.appendChild(modal);
    }
    function onKey(e) {
        if (!modal || modal.classList.contains("hidden")) return;
        if (e.key === "Escape") { closeCheckin(); return; }
        if (queue.length && pos < queue.length && /^[1-9]$/.test(e.key) && !(e.target && /INPUT|TEXTAREA/.test(e.target.tagName))) {
            const btns = body.querySelectorAll(".ck-ans"); const b = btns[Number(e.key) - 1]; if (b) b.click();
        }
    }
    async function openCheckin() {
        if (!modal) build();
        modal.classList.remove("hidden"); updateCorner();
        body.textContent = "Loading…";
        try {
            if (!data) { const r = await fetch("assets/data/checkin.json", { cache: "no-cache" }); if (!r.ok) throw new Error("HTTP " + r.status); data = await r.json(); }
            updateCorner(); showIntro();
        } catch (e) { body.textContent = ""; body.append(el("p", "ck-p", "I could not load the questions. Please check your connection and try again.")); }
        closeBtn.focus();
    }
    function closeCheckin() { if (modal) modal.classList.add("hidden"); }
    window.openCheckin = openCheckin; window.closeCheckin = closeCheckin;

    // ---------- intro ----------
    function showIntro() {
        body.textContent = "";
        body.append(el("p", "ck-lead", "A short, friendly check-in. Pick what you would like to look at. Take it as often as you like."));
        const grid = el("div", "ck-chips");
        data.areas.forEach(a => {
            const b = el("button", "ck-chip on"); b.type = "button"; b.setAttribute("aria-pressed", "true");
            b.append(el("span", "ck-emoji", a.emoji), el("span", "", a.name), el("span", "ck-n", a.items.length + " q"));
            chosen.add(a.id);
            b.onclick = () => { const on = !chosen.has(a.id); if (on) chosen.add(a.id); else chosen.delete(a.id); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); start.disabled = chosen.size === 0; };
            grid.appendChild(b);
        });
        body.appendChild(grid);
        const note = el("div", "ck-note");
        note.append(el("strong", "", "Before you start. "), document.createTextNode("This is not a medical test or a diagnosis. Your answers stay on this device. There are no wrong answers. If a question feels too much, you can stop at any time."));
        body.appendChild(note);
        const start = el("button", "ck-primary", "START"); start.type = "button";
        start.onclick = () => begin();
        const row = el("div", "ck-row"); row.appendChild(start); body.appendChild(row);
        const h = loadHistory();
        if (h.length) { const last = h[h.length - 1]; body.appendChild(el("p", "ck-small", `Last check: ${new Date(last.ts).toLocaleDateString()} · Balance ${last.balance}`)); }
        start.focus();
    }

    // ---------- questions ----------
    function begin() {
        queue = []; answers = {}; habitAns = {}; safetyFlag = false; pos = 0;
        data.areas.filter(a => chosen.has(a.id)).forEach(a => a.items.forEach((it, i) => queue.push({ kind: "area", area: a, i })));
        data.habits.forEach(h => queue.push({ kind: "habit", habit: h }));
        showQuestion();
    }
    function showQuestion() {
        if (pos >= queue.length) { finish(); return; }
        const q = queue[pos]; body.textContent = "";
        const total = queue.length;
        const prog = el("div", "ck-prog"); const fill = el("div", "ck-prog-fill"); fill.style.width = Math.round((pos / total) * 100) + "%"; prog.appendChild(fill);
        prog.setAttribute("role", "progressbar"); prog.setAttribute("aria-valuemin", "0"); prog.setAttribute("aria-valuemax", String(total)); prog.setAttribute("aria-valuenow", String(pos));
        const label = q.kind === "area" ? `${q.area.emoji} ${q.area.name}` : `${q.habit.emoji} Your habits (a few quick ones)`;
        const meta = el("div", "ck-meta"); meta.append(el("span", "", label), el("span", "", `${pos + 1} / ${total}`));
        body.append(meta, prog);
        const half = Math.floor(total / 2);
        if (pos === half && total > 8) body.appendChild(el("p", "ck-cheer", "Halfway there. You are doing really well 🌿"));
        if (q.kind === "area") {
            body.appendChild(el("p", "ck-intro", q.area.intro));
            body.appendChild(el("h3", "ck-q", q.area.items[q.i].t));
            const opts = el("div", "ck-opts");
            q.area.labels.forEach((lab, ix) => {
                const b = el("button", "ck-ans"); b.type = "button"; b.append(el("kbd", "", String(ix + 1)), document.createTextNode(lab));
                b.onclick = () => {
                    (answers[q.area.id] = answers[q.area.id] || [])[q.i] = ix;
                    if (q.area.items[q.i].safety && q.area.values[ix] > 0) { safetyFlag = true; showSafetyNote(); return; }
                    next();
                };
                if ((answers[q.area.id] || [])[q.i] === ix) b.classList.add("picked");
                opts.appendChild(b);
            });
            body.appendChild(opts);
        } else {
            body.appendChild(el("p", "ck-intro", "No right answer. This only helps tailor the tips."));
            body.appendChild(el("h3", "ck-q", q.habit.q));
            const opts = el("div", "ck-opts");
            q.habit.options.forEach((lab, ix) => {
                const b = el("button", "ck-ans"); b.type = "button"; b.append(el("kbd", "", String(ix + 1)), document.createTextNode(lab));
                b.onclick = () => { habitAns[q.habit.id] = ix; next(); };
                opts.appendChild(b);
            });
            body.appendChild(opts);
        }
        const nav = el("div", "ck-row");
        const back = el("button", "ck-ghost", "← Back"); back.type = "button"; back.disabled = pos === 0; back.onclick = () => { pos = Math.max(0, pos - 1); showQuestion(); };
        const stop = el("button", "ck-ghost", "Stop for now"); stop.type = "button"; stop.onclick = () => showIntro();
        nav.append(back, stop); body.appendChild(nav);
    }
    function next() { pos++; showQuestion(); }
    // A thought of self-harm gets care straight away, before anything else.
    function showSafetyNote() {
        const note = el("div", "ck-safety"); note.setAttribute("role", "alert");
        note.append(el("p", "", "Thank you for being honest. Those thoughts matter, and you do not have to carry them alone. Please reach out to someone now. Support is free and available."));
        const help = el("button", "ck-primary", "GET HELP NOW"); help.type = "button"; help.onclick = () => { if (typeof openHelpModal === "function") openHelpModal(); };
        const cont = el("button", "ck-ghost", "Continue the check-in"); cont.type = "button"; cont.onclick = () => next();
        const row = el("div", "ck-row"); row.append(help, cont); note.appendChild(row);
        body.querySelectorAll(".ck-opts").forEach(n => n.remove());
        body.insertBefore(note, body.querySelector(".ck-row"));
        help.focus();
    }

    // ---------- results ----------
    function finish() {
        const scores = {};
        data.areas.filter(a => chosen.has(a.id)).forEach(a => { scores[a.id] = scoreArea(a, answers[a.id] || []); });
        const entry = { ts: Date.now(), scores, habits: { ...habitAns }, balance: balanceOf(data.areas, scores), safety: safetyFlag };
        const h = loadHistory(); h.push(entry); saveHistory(h); lastEntry = entry; updateCorner();
        showResults(entry, h);
    }
    function showResults(entry, h) {
        body.textContent = "";
        const avg = average(h);
        const top = el("div", "ck-top");
        const ring = el("div", "ck-ring keep-hue"); ring.style.setProperty("--p", entry.balance + "%");
        ring.append(el("b", "", String(entry.balance)), el("span", "", "BALANCE"));
        const side = el("div", "ck-top-text");
        side.append(el("p", "ck-lead", entry.balance >= 75 ? "You are in a steady place right now." : entry.balance >= 50 ? "A few areas could use some care." : "This is a heavy stretch. Be gentle with yourself."));
        side.append(el("p", "ck-small", `Balance is 0 to 100. Higher is calmer.${avg !== null && h.length > 1 ? ` Your average over ${h.length} checks is ${avg}.` : ""}`));
        top.append(ring, side); body.appendChild(top);

        if (entry.safety) {
            const s = el("div", "ck-safety"); s.setAttribute("role", "alert");
            s.append(el("p", "", "You shared thoughts of being better off dead or hurting yourself. Please talk to someone today: a crisis line, a doctor or a person you trust."));
            const b = el("button", "ck-primary", "GET HELP NOW"); b.type = "button"; b.onclick = () => { if (typeof openHelpModal === "function") openHelpModal(); };
            s.appendChild(b); body.appendChild(s);
        }

        const list = el("div", "ck-areas");
        const rows = data.areas.filter(a => entry.scores[a.id] !== undefined).map(a => ({ a, score: entry.scores[a.id], pct: attentionPct(a, entry.scores[a.id]), level: levelOf(a, entry.scores[a.id]) })).sort((x, y) => y.pct - x.pct);
        rows.forEach(({ a, score, pct, level }) => {
            const c = el("div", "ck-area lv" + level);
            const t = el("div", "ck-area-head"); t.append(el("span", "ck-emoji", a.emoji), el("strong", "", a.title), el("span", "ck-pill keep-hue", data.levels[level]));
            const bar = el("div", "ck-bar keep-hue"); const f = el("div", "ck-bar-fill"); f.style.width = Math.max(3, pct) + "%"; bar.appendChild(f);
            const cap = el("p", "ck-small", `${a.explain} Match: ${pct}%. ${a.instrument.split(" (")[0]} score: ${score} (range ${a.min} to ${a.max}).`);
            c.append(t, bar, cap);
            const tips = (a.tips[String(level)] || []);
            if (level > 0 && tips.length) { const ul = el("ul", "ck-tips"); tips.forEach(x => ul.appendChild(el("li", "", x))); c.appendChild(ul); }
            list.appendChild(c);
        });
        body.appendChild(list);

        const flagged = data.habits.filter(hb => entry.habits[hb.id] !== undefined && hb.flag.includes(entry.habits[hb.id]));
        if (flagged.length) {
            const hb = el("div", "ck-area"); hb.appendChild(el("div", "ck-area-head", "")).append(el("span", "ck-emoji", "✨"), el("strong", "", "Small things to try this week"));
            const ul = el("ul", "ck-tips"); flagged.forEach(x => { const li = el("li"); li.append(el("span", "", x.emoji + " "), document.createTextNode(x.tip)); ul.appendChild(li); });
            hb.appendChild(ul); body.appendChild(hb);
        }

        if (h.length > 1) {
            const sp = el("div", "ck-spark"); sp.setAttribute("aria-label", "Your last balance scores");
            h.slice(-12).forEach(e => { const b = el("i", "keep-hue"); b.style.height = Math.max(6, e.balance) + "%"; b.title = `${new Date(e.ts).toLocaleDateString()} · ${e.balance}`; sp.appendChild(b); });
            body.append(el("p", "ck-small", "Your recent check-ins"), sp);
        }

        const dis = el("p", "ck-disc", data.disclaimers[0] + " " + data.disclaimers[1]);
        body.appendChild(dis);
        const row = el("div", "ck-row wrap");
        const dl = el("button", "ck-primary", "DOWNLOAD REPORT (PDF)"); dl.type = "button";
        const status = el("p", "ck-small", ""); status.setAttribute("role", "status");
        dl.onclick = () => downloadReport(entry, h, dl, status);
        const again = el("button", "ck-ghost", "Take it again"); again.type = "button"; again.onclick = () => showIntro();
        const clear = el("button", "ck-ghost", "Clear my saved results"); clear.type = "button";
        clear.onclick = () => { try { localStorage.removeItem(key()); } catch (e) { /* ignore */ } updateCorner(); showIntro(); };
        row.append(dl, again, clear); body.append(row, status);
    }

    async function downloadReport(entry, h, btn, status) {
        btn.disabled = true; status.textContent = "Preparing your report…";
        try {
            const payload = { scores: entry.scores, habits: entry.habits, safety: !!entry.safety, ts: entry.ts, history: h.map(e => ({ ts: e.ts, balance: e.balance })), avgScores: averageScores(h) };
            const res = await fetch("/checkin/report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
            if (res.status === 401) { status.textContent = "Please sign in to download the report."; return; }
            if (res.status === 503) { status.textContent = "The report maker is not installed yet. Close Mindsence and run run.bat again."; return; }
            if (!res.ok) throw new Error("HTTP " + res.status);
            const blob = await res.blob(), url = URL.createObjectURL(blob), a = document.createElement("a");
            a.href = url; a.download = `mindsence-self-check-${new Date(entry.ts).toISOString().slice(0, 10)}.pdf`;
            document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
            status.textContent = "Done. Your report was downloaded.";
        } catch (e) { status.textContent = "Sorry, the report could not be made. Please try again."; }
        finally { btn.disabled = false; }
    }

    // Header button: added next to ABOUT so it is always visible (no hidden menu).
    function addButton() {
        const about = document.querySelector('button[onclick="openAbout()"]');
        if (!about || document.getElementById("checkin-btn")) return;
        const b = about.cloneNode(false); b.id = "checkin-btn"; b.setAttribute("onclick", "openCheckin()"); b.removeAttribute("data-i18n"); b.title = "A short, optional self-check"; b.textContent = "SELF-CHECK";
        const label = () => {
            const lang = document.documentElement.lang;
            b.textContent = lang === "kn" ? "ಸ್ವಯಂ ಪರಿಶೀಲನೆ" : lang === "hi" ? "स्वयं जाँच" : "SELF-CHECK";
            b.title = b.textContent;
        };
        label();
        document.addEventListener("ms-lang", label);
        about.parentNode.insertBefore(b, about);
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addButton); else addButton();
})();
