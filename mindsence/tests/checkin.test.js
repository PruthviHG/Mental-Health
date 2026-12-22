// The self-check scoring must match each published scale exactly. Loads the real browser file with a stub page.
const test = require("node:test"), assert = require("node:assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const root = path.join(__dirname, "..");
const data = JSON.parse(fs.readFileSync(path.join(root, "assets/data/checkin.json"), "utf8"));
const win = {};
vm.runInNewContext(fs.readFileSync(path.join(root, "js/features/checkin.js"), "utf8"), { document: { readyState: "complete", querySelector: () => null, addEventListener() {} }, window: win, localStorage: {} });
const S = win.CheckinScoring, A = id => data.areas.find(a => a.id === id);

test("every scale can reach exactly its published minimum and maximum", () => {
    for (const a of data.areas) {
        const top = a.values.length - 1, low = a.items.map(i => i.rev ? top : 0), high = a.items.map(i => i.rev ? 0 : top);
        const s1 = S.scoreArea(a, low), s2 = S.scoreArea(a, high);
        assert.strictEqual(Math.min(s1, s2), a.min, a.id + " min"); assert.strictEqual(Math.max(s1, s2), a.max, a.id + " max");
    }
});
test("PHQ-9 and GAD-7 bands follow the published cut-offs (10 or more)", () => {
    assert.strictEqual(S.levelOf(A("mood"), 9), 1); assert.strictEqual(S.levelOf(A("mood"), 10), 2); assert.strictEqual(S.levelOf(A("mood"), 4), 0);
    assert.strictEqual(S.levelOf(A("worry"), 9), 1); assert.strictEqual(S.levelOf(A("worry"), 10), 2);
});
test("Mini-SPIN cut-off is 6", () => { assert.strictEqual(S.levelOf(A("social"), 5), 1); assert.strictEqual(S.levelOf(A("social"), 6), 2); });
test("WHO-5 is the raw sum times 4, and 50 or lower is flagged", () => {
    const a = A("energy"); assert.strictEqual(S.scoreArea(a, [3, 3, 3, 3, 3]), 60); assert.strictEqual(S.levelOf(a, 50), 2); assert.strictEqual(S.levelOf(a, 52), 1);
});
test("BRS reverses items 2, 4, 6 and uses the mean; below 3.0 is low", () => {
    const a = A("bounce"); assert.strictEqual(S.scoreArea(a, [4, 0, 4, 0, 4, 0]), 5); assert.strictEqual(S.scoreArea(a, [0, 4, 0, 4, 0, 4]), 1);
    assert.strictEqual(S.levelOf(a, 2.99), 2); assert.strictEqual(S.levelOf(a, 3), 0);
});
test("match percent: symptom scales rise with score, wellbeing scales fall", () => {
    assert.strictEqual(S.attentionPct(A("mood"), 27), 100); assert.strictEqual(S.attentionPct(A("mood"), 0), 0);
    assert.strictEqual(S.attentionPct(A("energy"), 100), 0); assert.strictEqual(S.attentionPct(A("energy"), 0), 100);
});
test("balance is 100 minus the average match", () => {
    assert.strictEqual(S.balanceOf(data.areas, { mood: 0, worry: 0 }), 100); assert.strictEqual(S.balanceOf(data.areas, { mood: 27, worry: 21 }), 0);
});
test("only PHQ-9 item 9 is a safety item", () => {
    const flagged = data.areas.flatMap(a => a.items.filter(i => i.safety).map(() => a.id)); assert.deepStrictEqual(flagged, ["mood"]);
});
