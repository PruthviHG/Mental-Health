// ==========================================
// --- LANGUAGE: selection, auto-detection, UI text ---
// uiLang   = language of the app chrome (header, greeting, placeholders): the picker, else the browser language.
// convLang = language of the conversation: forced by the picker, or in "auto" mode detected from what the
//            person writes. It drives the crisis message, the voice and the speech recognizer.
// The AI model itself simply answers in whatever language the person writes (see the server prompt).
// ==========================================
const LANGS = [
    { code: "en", native: "English",    speech: "en-US" },
    { code: "hi", native: "हिन्दी",      speech: "hi-IN" },
    { code: "kn", native: "ಕನ್ನಡ",       speech: "kn-IN" },
];

// Before a language is explicitly chosen, follow the script or a clear romanized phrase.
function detectLang(text) {
    const s = String(text || "").toLowerCase();
    if (/[\u0C80-\u0CFF]/.test(s)) return "kn";
    if (/[\u0900-\u0963]/.test(s)) return "hi";
    const words = s.match(/[a-z']+/g) || [];
    const count = re => words.filter(w => re.test(w)).length;
    if (count(/^(nanage|nange|naanu|nanu|nanna|tumba|thumba|ide|illa|agide|aagide|beku|hegiddira|neevu|idini|besara|kannada)$/) >= 2) return "kn";
    if (count(/^(mujhe|mujhko|mera|meri|aaj|bahut|kaise|kyun|kya|nahi|nahin|hai|hoon|raha|rahi|lag|udaas|hindi)$/) >= 2) return "hi";
    return count(/^(hello|i|i'm|im|the|and|is|my|to|feel|have|not|you|it|that|of|a|so|me|am|just)$/) ? "en" : null;
}

function validLang(code) { return LANGS.some(l => l.code === code); }

function localeFor(code) { return LOCALES[code] || LOCALES.en; }
function langInfo(code) { return LANGS.find(l => l.code === code) || LANGS[0]; }
function speechLocale(code) { return langInfo(code).speech; }

function browserLang() {
    const prefs = (typeof navigator !== "undefined" && (navigator.languages || [navigator.language])) || [];
    for (const p of prefs) {
        const base = String(p || "").toLowerCase().split("-")[0];
        if (LANGS.some(l => l.code === base)) return base;
    }
    return "en";
}

function _loadPref() {
    try { const v = localStorage.getItem("mindsence_lang"); if (validLang(v)) return v; } catch (e) { /* storage unavailable */ }
    return validLang(MINDSENCE.language) ? MINDSENCE.language : "auto";
}

let langPref = _loadPref();                      // "auto" or a code
let uiLang = "en", convLang = "en";

function _resolveLangs() {
    uiLang = langPref !== "auto" && LANGS.some(l => l.code === langPref) ? langPref : browserLang();
    if (langPref !== "auto" && LANGS.some(l => l.code === langPref)) convLang = langPref;
    else if (!convLang || convLang === "en") convLang = uiLang;
}

// UI text in the app language / conversation language
function t(key) { const v = localeFor(uiLang)[key]; return v !== undefined ? v : LOCALES.en[key]; }
function tc(key) { const v = localeFor(convLang)[key]; return v !== undefined ? v : LOCALES.en[key]; }
function pick(list) { return list[Math.floor(Math.random() * list.length)]; }

// Call with each message the person sends: in auto mode the conversation language follows them.
function noteUserText(text) {
    if (langPref !== "auto") { convLang = langPref; return convLang; }
    const d = detectLang(text);
    if (d && d !== convLang) {
        convLang = uiLang = d;
        applyLanguage();
    }
    return convLang;
}

function applyLanguage() {
    if (typeof document === "undefined") return;
    const info = langInfo(uiLang);
    document.querySelectorAll("#lang-select, #auth-lang").forEach(el => { el.value = uiLang; });
    document.documentElement.lang = uiLang;
    document.documentElement.dir = info.rtl ? "rtl" : "ltr";
    document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll("[data-i18n-ph]").forEach(el => { el.placeholder = t(el.dataset.i18nPh); });
    document.querySelectorAll("[data-i18n-aria]").forEach(el => { el.setAttribute("aria-label", t(el.dataset.i18nAria)); });
    if (typeof renderHelpModal === "function") renderHelpModal();
    const mic = document.getElementById("liveVoiceBtn"); if (mic) mic.title = t("micTip");
    const labels = {
        en: ["Message", "Send message", "Language", "Get help now"],
        hi: ["संदेश", "संदेश भेजें", "भाषा", "अभी सहायता लें"],
        kn: ["ಸಂದೇಶ", "ಸಂದೇಶ ಕಳುಹಿಸಿ", "ಭಾಷೆ", "ಈಗಲೇ ಸಹಾಯ ಪಡೆಯಿರಿ"]
    }[uiLang];
    ["#messageInput", "#sendButton", "#lang-select", "button[onclick='openHelpModal()']"].forEach((selector, i) => {
        document.querySelector(selector)?.setAttribute("aria-label", labels[i]);
    });
    try { document.dispatchEvent(new Event("ms-lang")); } catch (e) { /* ignore */ }
    if (typeof speechRecognition !== "undefined" && speechRecognition) speechRecognition.lang = speechLocale(convLang);
}

function setLanguagePref(pref) {
    if (!validLang(pref) && pref !== "auto") return;
    langPref = pref;
    try { localStorage.setItem("mindsence_lang", pref); } catch (e) { /* storage unavailable */ }
    convLang = "en";                               // re-derive from the new preference
    _resolveLangs();
    applyLanguage();
}

function initLanguagePicker() {
    if (typeof document === "undefined") return;
    ["lang-select", "auth-lang"].forEach(id => {
        const sel = document.getElementById(id);
        if (!sel) return;
        sel.innerHTML = "";
        LANGS.forEach(l => { const o = document.createElement("option"); o.value = l.code; o.textContent = l.native; sel.appendChild(o); });
        sel.value = uiLang;
        sel.addEventListener("change", () => { setLanguagePref(sel.value); document.querySelectorAll("#lang-select, #auth-lang").forEach(o => { o.value = sel.value; }); });
    });
}

_resolveLangs();
if (typeof document !== "undefined") { initLanguagePicker(); applyLanguage(); }
