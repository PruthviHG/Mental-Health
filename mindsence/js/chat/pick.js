// ==========================================
// --- pick a line that was not used recently ---
// Used by the small, fixed phrases of the app itself (command confirmations, greetings, notices). It never produces a reply
// to what the person said: every conversational reply comes from the language model.
// ==========================================
const _usedPicks = {};
function _fresh(list, key) {
    const used = _usedPicks[key] || (_usedPicks[key] = []);
    let pool = list.filter(x => !used.includes(x));
    if (!pool.length) { const last = used[used.length - 1]; used.length = 0; pool = list.filter(x => x !== last); if (!pool.length) pool = list.slice(); }
    const pick = pool[Math.floor(Math.random() * pool.length)];
    used.push(pick);
    return pick;
}
