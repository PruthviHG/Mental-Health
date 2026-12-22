// Language detection, loaded the way the browser loads them (plain scripts sharing one global scope).
const test = require('node:test');
const { jsFile } = require('./_paths');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
function load(...names) {
    const ctx = vm.createContext({ console, navigator: { languages: ['en-US'] }, localStorage: { getItem() { return null; }, setItem() {} } });
    vm.runInContext('var window = undefined;', ctx);
    for (const n of names) vm.runInContext(fs.readFileSync(jsFile(n), 'utf8'), ctx, { filename: `${n}.js` });
    return ctx;
}
const ctx = load('config', 'locales', 'locales2', 'i18n');
const run = (code) => vm.runInContext(code, ctx);

test('detects the script of the message', () => {
    const cases = {
        "I feel really down today": "en", "मुझे बहुत अकेलापन लग रहा है": "hi", "ನನಗೆ ತುಂಬಾ ಬೇಜಾರಾಗಿದೆ": "kn",
        "mujhe achha nahi lag raha": "hi", "nanage tumba besara agide": "kn"
    };
    for (const [text, lang] of Object.entries(cases)) assert.strictEqual(run(`detectLang(${JSON.stringify(text)})`), lang, text);
    assert.strictEqual(run('detectLang("")'), null);
    assert.strictEqual(run('detectLang("ok")'), null);
});

test('auto mode follows the person; a chosen language is fixed', () => {
    run('langPref = "auto"; convLang = "en";');
    assert.strictEqual(run('noteUserText("मुझे बहुत अकेलापन लग रहा है")'), 'hi');
    assert.strictEqual(run('noteUserText("ok")'), 'hi');                        // too little to detect: keep current language
    assert.strictEqual(run('noteUserText("ನನಗೆ ತುಂಬಾ ಬೇಜಾರಾಗಿದೆ")'), 'kn' );
    run('langPref = "kn";');
    assert.strictEqual(run('noteUserText("hello there my friend")'), 'kn');
    run('langPref = "auto"; convLang = "en";');
});

test('each language maps to a speech-recognition locale', () => {
    assert.strictEqual(run('speechLocale("kn")'), 'kn-IN');
    assert.strictEqual(run('speechLocale("hi")'), 'hi-IN');
    assert.strictEqual(run('LANGS.map(l => l.code).join(",")'), "en,hi,kn");
    run('setLanguagePref("es")');
    assert.strictEqual(run('langPref'), 'auto');
    assert.strictEqual(run('LANGS.every(l => LOCALES[l.code] && /^[a-z]{2}-[A-Z]{2}$/.test(l.speech))'), true);
});


test('sign-in screen text exists in every language', () => {
    const c = load('config', 'locales', 'locales2', 'locales3', 'i18n');
    const keys = JSON.parse(JSON.stringify(vm.runInContext('Object.keys(LOCALES.en).filter(k => /^a[A-Z]/.test(k))', c)));
    assert.ok(keys.length >= 16);
    for (const code of vm.runInContext('LANGS.map(l => l.code)', c)) {
        for (const k of keys) assert.ok(vm.runInContext(`typeof LOCALES.${code}.${k} === "string" && LOCALES.${code}.${k}.length > 0`, c), `${code}.${k}`);
    }
});

// Regression test: the mic button's keyboard shortcut used to be "Space (or Alt+V)", advertised both in an
// always-visible page hint (talkHint) and the button's own tooltip (micTip). The bare Space-bar trigger was
// removed (js/voice/voice.js) because it turned the microphone on with no deliberate action -- so no language's
// hint text may still tell people to press Space for this, in any script.
test('no language still tells people to press "Space" to talk (that shortcut was removed)', () => {
    const c = load('config', 'locales', 'locales2', 'locales3', 'locales4', 'i18n');
    const SPACE_WORDS = /\b(space|leertaste|espacio|espace|espaço)\b|स्पेस|ಸ್ಪೇಸ್|ஸ்பேஸ்|స్పేస్|স্পেস|스페이스|空格|スペース|المسافة/i;
    for (const code of vm.runInContext('LANGS.map(l => l.code)', c)) {
        for (const key of ['talkHint', 'micTip']) {
            const v = vm.runInContext(`LOCALES.${code}.${key}`, c);
            assert.ok(v, `${code}.${key} missing`);
            assert.doesNotMatch(v, SPACE_WORDS, `${code}.${key} = ${JSON.stringify(v)}`);
            assert.match(v, /alt\+v/i, `${code}.${key} should mention the real shortcut`);
        }
    }
});
