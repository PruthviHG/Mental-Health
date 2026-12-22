// ==========================================
// --- CHAT UI + SEND FLOW ---
// ==========================================
const chatbox = document.getElementById("chatbox");
const sendButton = document.getElementById("sendButton");
let receiving = false;
let requestSeq = 0;   // guards against an interrupted request resetting a newer one

// Follow streaming replies unless the reader has scrolled up.
let followChat = true;
let lastScrollTop = 0;
if (chatbox) chatbox.addEventListener("scroll", () => {
    const bottom = chatbox.scrollHeight - chatbox.clientHeight - chatbox.scrollTop < 48;
    if (bottom) followChat = true;
    else if (chatbox.scrollTop < lastScrollTop) followChat = false;
    lastScrollTop = chatbox.scrollTop;
}, { passive: true });
function scrollChat(smooth = true) {
    if (!chatbox || (!smooth && !followChat)) return;
    followChat = true;
    const animate = smooth && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    chatbox.scrollTo({ top: chatbox.scrollHeight, behavior: animate ? "smooth" : "instant" });
}
const composer = document.getElementById("composer");
if (composer && typeof ResizeObserver !== "undefined") new ResizeObserver(() => {
    document.documentElement.style.setProperty("--composer-offset", (composer.offsetHeight + 4) + "px");
    scrollChat(false);
}).observe(composer);

let mimeBox = null;
function setMimeBox(el) { mimeBox = el; }
function activeBoxes() { return mimeBox ? [chatbox, mimeBox] : [chatbox]; }
function scrollBoxes(smooth = true) {
    scrollChat(smooth);
    if (mimeBox) mimeBox.scrollTo({ top: mimeBox.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

// Typing anywhere focuses the input
document.addEventListener('keydown', (e) => {
    if (typeof authLocked === 'function' && authLocked()) return;
    if (isArcadeActive || isRoomsActive || e.ctrlKey || e.altKey || e.metaKey) return;
    if (["INPUT", "TEXTAREA", "BUTTON", "SELECT"].includes(e.target.tagName) || e.target.isContentEditable) return;
    if (e.key.length === 1) messageInput.focus();
});

messageInput.addEventListener('input', function () {
    this.style.height = 'auto';
    if (this.value !== '') this.style.height = this.scrollHeight + 'px';
});

function exportChat() {
    let content = "MINDSENCE CHAT LOG\n=================================\n\n";
    chatbox.querySelectorAll('.msg-enter').forEach(msg => {
        const isUser = msg.classList.contains('justify-end');
        const textElem = msg.querySelector(isUser ? 'div.bg-cyan-900\\/40' : '.ai-text');
        if (textElem) content += (isUser ? "USER:\n" : "MINDSENCE:\n") + textElem.textContent.trim() + "\n\n";
    });
    const url = URL.createObjectURL(new Blob([content], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url; a.download = "Mindsence_Chat_Log.txt"; a.click();
    URL.revokeObjectURL(url);
}

window.copyText = function (btn) {
    const el = btn.closest('.ai-bubble')?.querySelector('.ai-text');
    if (!el || !navigator.clipboard) return;
    navigator.clipboard.writeText(el.textContent);
    const original = btn.innerText;
    btn.innerText = "Copied";
    setTimeout(() => btn.innerText = original, 2000);
};

function createMessageElement(text, role) {
    const wrapper = document.createElement("div");
    wrapper.className = `flex w-full msg-enter ${role === "user" ? "justify-end" : "justify-start"}`;
    const bubble = document.createElement("div");
    let contentContainer, actionRow;

    if (role === "user") {
        bubble.className = "max-w-[90%] md:max-w-[85%] bg-cyan-900/40 border border-cyan-500/30 text-cyan-50 px-4 py-2 md:px-5 md:py-3 rounded-lg rounded-br-sm shadow-[0_0_15px_rgba(69,243,255,0.1)] font-mono text-[13px] md:text-sm";
        bubble.textContent = text;
    } else {
        wrapper.className += " gap-2 md:gap-4";
        const avatar = document.createElement("div");
        avatar.className = "flex-none w-6 h-6 md:w-8 md:h-8 rounded bg-cyan-500/10 border border-cyan-400 flex items-center justify-center mt-1 text-cyan-400 font-bold font-mono text-[10px] md:text-xs shadow-[0_0_10px_rgba(69,243,255,0.2)]";
        avatar.textContent = "M";
        wrapper.appendChild(avatar);

        bubble.className = "ai-bubble max-w-[90%] md:max-w-[85%] bg-transparent border-l-2 border-cyan-500/50 pl-3 md:pl-4 py-1";
        contentContainer = document.createElement("div");
        contentContainer.className = "text-gray-300 ai-text";
        contentContainer.textContent = text;
        bubble.appendChild(contentContainer);

        actionRow = document.createElement("div");
        actionRow.className = "flex gap-4 mt-3 pt-2 border-t border-cyan-500/20 text-cyan-500/70 text-[10px] font-mono justify-end w-full opacity-0 transition-opacity duration-300 pointer-events-none";
        actionRow.innerHTML = `<button class="hover:text-cyan-300 transition-colors pointer-events-auto" onclick="copyText(this)">Copy</button>`;
        bubble.appendChild(actionRow);
    }
    wrapper.appendChild(bubble);
    return { wrapper, contentContainer, actionRow };
}

// Crisis path: never touches the LLM. Fixed, caring message + helplines.
function handleCrisis(userText, boxes) {
    const lang = (typeof convLang !== 'undefined') ? convLang : 'en';
    const crisisText = buildCrisisResponse(lang);
    stopAI();
    rememberUser(userText);
    crisisTurnsLeft = MINDSENCE.crisisModeTurns;

    boxes.forEach(box => {
        const { wrapper, actionRow } = createMessageElement(crisisText, "ai");
        wrapper.querySelector('.ai-bubble').classList.add('crisis-bubble');
        box.appendChild(wrapper);
        actionRow.classList.remove('opacity-0');
    });
    scrollBoxes();

    rememberAssistant(crisisText);
    playLocalVoice(crisisSpoken(lang));
    addSupportCard(boxes, lang, userText, true);      // real stories + videos, after the helplines
}

// A calm card with one real story and a few videos. Never replaces the helplines and never speaks.
function addSupportCard(boxes, lang, userText, crisis) {
    try {
        if (typeof supportAllowed !== 'function' || !supportAllowed(crisis)) return;
        const card = buildSupportCard(lang, userText, crisis);
        if (!card) return;
        boxes.forEach((box, i) => box.appendChild(i === 0 ? card : card.cloneNode(true)));
        scrollBoxes();
    } catch (e) { console.warn('support card skipped', e); }
}

// ---- never answer the same way twice ----
// The server already tells the model what it said recently. This is the safety net: if a reply starts the way a recent reply started
// (or is nearly the same text), it is cut off before it is shown or spoken, and a different line takes its place.
function _words(t) { return String(t || "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ").split(/\s+/).filter(Boolean); }
function looksRepeated(text, history) {
    const w = _words(text);
    if (w.length < 3) return false;
    const head = w.slice(0, 6).join(" "), set = new Set(w);
    return (history || chatHistory).filter(m => m.role === "assistant").slice(-5).some(m => {
        const o = _words(m.content);
        if (o.length < 3) return false;
        if (o.slice(0, 6).join(" ") === head && w.length >= 6) return true;
        const oset = new Set(o); let hit = 0; set.forEach(x => { if (oset.has(x)) hit++; });
        return hit / Math.max(set.size, oset.size) >= 0.7;
    });
}

const webButton = document.getElementById("webSearchBtn");
function webLabel() {
    const title = { en: "Search the web for this message", hi: "इस संदेश के लिए वेब पर खोजें", kn: "ಈ ಸಂದೇಶಕ್ಕಾಗಿ ವೆಬ್‌ನಲ್ಲಿ ಹುಡುಕಿ" }[convLang];
    webButton.title = title;
    webButton.setAttribute("aria-label", title);
}
if (webButton) {
    webLabel();
    document.addEventListener("ms-lang", webLabel);
    webButton.addEventListener("click", () => {
        webButton.setAttribute("aria-pressed", String(webButton.getAttribute("aria-pressed") !== "true"));
        messageInput.focus();
    });
}
function webRequest(text) {
    const enabled = webButton?.getAttribute("aria-pressed") === "true";
    webButton?.setAttribute("aria-pressed", "false");
    const prefix = /^(?:(?:can|could|would) you )?(?:please )?(?:\/search|search(?: (?:the )?(?:web|internet|online))?(?: for)?|look up|google|find online|वेब पर खोजें|इंटरनेट पर खोजो|ವೆಬ್‌ನಲ್ಲಿ ಹುಡುಕಿ)[\s:]+(.+)/iu;
    const suffix = /^(.+?)\s+(?:(?:को )?(?:(?:वेब|इंटरनेट) पर )?(?:खोजो|खोजें|सर्च करो)|(?:(?:ವೆಬ್|ಇಂಟರ್ನೆಟ್)ನಲ್ಲಿ )?(?:ಹುಡುಕಿ|ಹುಡುಕು))[.!?।]*$/u;
    const q = (prefix.exec(text) || suffix.exec(text))?.[1] || (enabled ? text : "");
    return q.trim().slice(0, 240);
}
function showSources(els, rows) {
    if (!rows?.length) return;
    for (const el of els) {
        const list = document.createElement("div");
        list.className = "reply-links";
        for (const row of rows) {
            if (!/^https?:\/\//i.test(row.url)) continue;
            const a = document.createElement("a");
            a.href = row.url; a.rel = "noopener noreferrer"; a.target = "_blank";
            a.textContent = "↗ " + row.title;
            list.appendChild(a);
        }
        el.actionRow.before(list);
    }
}

// Accumulate whole words across arbitrary UTF-8 chunks. Playback and network reads never wait for the animation.
function wordStream(draw) {
    const instant = typeof requestAnimationFrame !== "function" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let shown = "", target = "", timer = null, done;
    function tick() {
        timer = null;
        if (!target.startsWith(shown)) shown = "";
        const rest = target.slice(shown.length);
        if (rest) {
            shown += instant || document.hidden ? rest : rest.match(/^\s*\S+\s*/u)?.[0] || rest;
            draw(shown);
        }
        if (shown !== target) timer = setTimeout(tick, Math.max(19, 64 - (target.length - shown.length) / 4));
        else if (done) { done(); done = null; }
    }
    return {
        push(raw) {
            const visible = displayText(raw);
            target = /\s$/u.test(raw) ? visible : visible.replace(/\S+$/u, "").trimEnd();
            if (target && !timer && shown !== target) tick();
        },
        finish(text) {
            target = text;
            return new Promise(resolve => { done = resolve; if (!timer) tick(); });
        },
        cancel() { clearTimeout(timer); timer = null; if (done) done(); done = null; }
    };
}

async function streamReply(userText, boxes, webQuery = "") {
    stopAI();                       // interruption trigger
    beginSpeechStream();            // voice starts after the first sentence, not after the whole reply
    const myId = ++requestSeq;
    receiving = true;
    sendButton.disabled = true;
    rememberUser(userText);
    // Text sentiment (the words themselves) is read for THIS message before the reply is requested, so the reply is shaped by
    // what was just said, not by the message before it. It is capped at 600 ms: a slow or failed read never holds the reply back.
    const sentimentRead = (typeof requestTextSentiment === "function") ? requestTextSentiment(userText) : null;

    llmAbortController = new AbortController();
    let controller = llmAbortController;

    const els = boxes.map(box => {
        const el = createMessageElement("", "ai");
        box.appendChild(el.wrapper);
        el.contentContainer.innerHTML = '';
        const thinking = document.createElement('span');
        thinking.className = 'typing-dots text-cyan-500';
        thinking.setAttribute('role', 'status');
        thinking.setAttribute('aria-label', t('think'));
        thinking.title = t('think');
        for (let i = 0; i < 3; i++) thinking.appendChild(document.createElement('i'));
        el.contentContainer.appendChild(thinking);
        return el;
    });
    scrollBoxes(false);
    const setText = (t) => els.forEach(el => { el.contentContainer.textContent = t; });
    const animate = () => wordStream(text => { setText(text); scrollBoxes(false); });
    let words = animate(), sources = [];
    controller.signal.addEventListener("abort", words.cancel, { once: true });
    if (webQuery) setText(({ en: "Searching the web…", hi: "वेब पर खोज रहे हैं…", kn: "ವೆಬ್‌ನಲ್ಲಿ ಹುಡುಕುತ್ತಿದ್ದೇನೆ…" })[convLang]);
    let partial = "", guardPassed = false, repeatHit = false;
    const priorReplies = chatHistory.slice();                 // what was said before this reply started
    // The guard cuts off a reply that starts like a recent one. The model is then asked again, once, told that it repeated
    // itself (retry); that second answer is accepted as it is. Nothing scripted ever takes its place.
    const attempt = (retry) => requestChatReply({
        signal: controller.signal,
        retry, webQuery, onSources: rows => { sources = rows; },
        onText: (raw) => {
            if (controller.signal.aborted || myId !== requestSeq) return;
            partial = raw;
            if (!webQuery && !retry && !guardPassed && _words(raw).length >= 6) { guardPassed = true; if (looksRepeated(raw, priorReplies)) { repeatHit = true; controller.abort(); } }
            if (repeatHit && !retry) return;
            words.push(raw);
            if (webQuery || retry || guardPassed || (typeof isLiveModeActive !== "undefined" && isLiveModeActive && /[.!?।]\s/.test(raw) && !looksRepeated(raw, priorReplies))) feedSpeech(raw);        // speech waits until the opening has been checked
        }
    });
    try {
        if (sentimentRead) await Promise.race([Promise.resolve(sentimentRead).catch(() => {}), _sleep(typeof isLiveModeActive !== "undefined" && isLiveModeActive ? 100 : 600)]);
        if (controller.signal.aborted) throw new DOMException("Stopped", "AbortError");
        let full;
        try {
            full = await attempt(false);
            if (repeatHit) { const e = new Error('repeat'); e.name = 'AbortError'; throw e; }     // finished before the abort landed
        }
        catch (err) {
            if (!(err.name === 'AbortError' && repeatHit && myId === requestSeq && llmAbortController === controller)) throw err;
            controller = llmAbortController = new AbortController();         // the first answer repeated an old one: ask again, once
            beginSpeechStream(); partial = ""; words = animate();
            controller.signal.addEventListener("abort", words.cancel, { once: true });
            full = await attempt(true);
        }
        if (controller.signal.aborted || myId !== requestSeq) throw new DOMException("Stopped", "AbortError");
        partial = full;
        if (full.trim()) {
            endSpeechStream(full);
            await words.finish(displayText(full) || "...");
            if (controller.signal.aborted || myId !== requestSeq) throw new DOMException("Stopped", "AbortError");
            rememberAssistant(full);
            if (typeof speech !== "undefined") speech.historyEntry = chatHistory.at(-1);
            showSources(els, sources);
            scrollBoxes(false);
        } else {
            setText(t('again'));
            endSpeechStream("");
        }
    } catch (err) {
        words.cancel();
        if (err.name === 'AbortError') {
            if (myId !== requestSeq) return;
            if (!partial) els.forEach(el => el.wrapper.remove());
            else setText(displayText(partial));
            rememberAssistant(typeof takeHeardText === 'function' ? takeHeardText(partial) : partial);   // keep what the person actually heard before they interrupted
            if (!displayText(partial)) els.forEach(el => el.wrapper.remove());
        } else {
            console.error("Local chat error:", err);
            if (myId === requestSeq) { stopSpeech(); resumeListening(); }
            els.forEach(el => {
                const note = document.createElement("span");
                note.className = "text-cyan-200/70 text-xs mt-2 block";
                note.textContent = friendlyLlmError(err);
                el.contentContainer.textContent = displayText(partial);
                el.contentContainer.appendChild(note);
            });
        }
    } finally {
        els.forEach(el => el.actionRow.classList.remove('opacity-0'));
        if (myId === requestSeq) {
            receiving = false;
            sendButton.disabled = false;
            if (llmAbortController === controller) llmAbortController = null;
            if (!mimeBox && !(typeof isLiveModeActive !== "undefined" && isLiveModeActive)) messageInput.focus({ preventScroll: true });
            scrollBoxes(false);
        }
    }
}

function submitMessage() {
    const typed = messageInput.value.trim();
    if (receiving || !typed) return;
    const text = typed;
    if (typeof live !== "undefined" && !live.submitting && typeof applyVoiceReading === "function") applyVoiceReading(null);
    if (typeof authLocked === 'function' && authLocked()) return;

    // Unlock audio playback inside the user gesture (browser autoplay policy)
    if (typeof unlockSpeechAudio === "function") unlockSpeechAudio();
    if (nexusVoicePlayer.src === "") nexusVoicePlayer.src = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

    messageInput.value = "";
    messageInput.style.height = 'auto';
    const boxes = activeBoxes();
    boxes.forEach(box => {
        const el = createMessageElement(text, "user");
        box.appendChild(el.wrapper);
    });
    scrollBoxes();

    // A voice transcript can be in a different script. Only typed input can change the auto UI language.
    if (typeof live === "undefined" || !live.submitting) noteUserText(text);
    if (typeof supportNextTurn === 'function') supportNextTurn();
    const search = webRequest(text);
    if (typeof songRequest !== "undefined") ++songRequest;
    const crisis = detectCrisis(text);
    if ((search || crisis) && typeof pendingSong !== "undefined") pendingSong = null;
    if (crisis) { handleCrisis(text, boxes); return; }
    if (search && !crisisTurnsLeft) { streamReply(text, boxes, search); return; }
    if (crisisTurnsLeft > 0) crisisTurnsLeft--;
    if (typeof companionIntercept === 'function' && companionIntercept(text, boxes)) return;     // songs / colour answers
    const liveTurn = typeof isLiveModeActive !== "undefined" && isLiveModeActive;
    streamReply(text, boxes).then(() => {
        if (typeof detectDistress === 'function' && detectDistress(text) && !receiving) addSupportCard(boxes, convLang, text, false);
        if (!liveTurn && typeof companionAfterReply === 'function' && !receiving) companionAfterReply(boxes, text);
    });
}

sendButton.addEventListener("click", submitMessage);
messageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing && !event.shiftKey) { event.preventDefault(); submitMessage(); }
});

function showGreeting() {
    const text = (typeof companionGreetingText === 'function') ? companionGreetingText() : pick(t('greet'));
    if (!chatbox.childElementCount) {
        const greeting = createMessageElement(text, "ai").wrapper;
        greeting.dataset.greeting = "true";
        chatbox.appendChild(greeting);
    }
}

// Used on sign-out: wipes the conversation from the screen and from memory without asking.
function clearChatSilently() {
    ++requestSeq;
    webButton?.setAttribute("aria-pressed", "false");
    stopAI();
    resetConversation();
    if (typeof companionReset === 'function') companionReset();
    chatbox.innerHTML = "";
    if (mimeBox) mimeBox.innerHTML = "";
    showGreeting();
}

function clearChat() {
    if (!confirm("Clear this conversation? Mindsence will forget it too.")) return;
    ++requestSeq;
    webButton?.setAttribute("aria-pressed", "false");
    stopAI();
    resetConversation();
    if (typeof companionReset === 'function') companionReset();
    chatbox.innerHTML = "";
    if (mimeBox) mimeBox.innerHTML = "";
    showGreeting();
}

function _renderChatMessages(messages) {
    chatbox.innerHTML = "";
    if (mimeBox) mimeBox.innerHTML = "";
    messages.forEach(m => {
        const { wrapper, actionRow } = createMessageElement(m.content, m.role === "user" ? "user" : "ai");
        if (actionRow) actionRow.classList.remove("opacity-0", "pointer-events-none");
        chatbox.appendChild(wrapper);
    });
    scrollChat(false);
}

function restoreSavedChat() {
    if (typeof loadLocalChat !== "function" || !chatbox || chatbox.childElementCount) return false;
    const saved = loadLocalChat();
    if (!saved.length) return false;
    _renderChatMessages(saved);
    return true;
}

function startNewChat() {
    ++requestSeq;
    webButton?.setAttribute("aria-pressed", "false");
    stopAI();
    if (typeof startNewChatSession === "function") startNewChatSession();
    if (typeof companionReset === "function") companionReset();
    chatbox.innerHTML = "";
    if (mimeBox) mimeBox.innerHTML = "";
    showGreeting();
    closeHistoryPanel();
    renderHistoryPanel();
    messageInput?.focus();
}

function openChatSession(sessionId) {
    if (typeof switchChatSession !== "function") return;
    ++requestSeq;
    webButton?.setAttribute("aria-pressed", "false");
    stopAI();
    const msgs = switchChatSession(sessionId);
    if (msgs.length) _renderChatMessages(msgs);
    else {
        chatbox.innerHTML = "";
        showGreeting();
    }
    closeHistoryPanel();
    renderHistoryPanel();
    messageInput?.focus();
}

function _fmtHistoryTime(ts) {
    if (!ts) return "";
    const diff = Math.max(0, Date.now() - ts);
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "Just now";
    if (mins < 60) return mins + "m ago";
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + "h ago";
    const days = Math.floor(hrs / 24);
    if (days === 1) return "Yesterday";
    if (days < 7) return days + "d ago";
    return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const historyToggleBtn = document.getElementById("history-toggle-btn");
const newChatQuickBtn = document.getElementById("new-chat-quick-btn");
const historyPanel = document.getElementById("history-panel");
const historyListEl = document.getElementById("history-list");
const historyNewBtn = document.getElementById("history-new-btn");
const historyCloseBtn = document.getElementById("history-close-btn");

function closeHistoryPanel() {
    if (!historyPanel) return;
    historyPanel.hidden = true;
    historyToggleBtn?.setAttribute("aria-expanded", "false");
}

function renderHistoryPanel() {
    if (!historyListEl || typeof listChatSessions !== "function") return;
    const sessions = listChatSessions();
    historyListEl.innerHTML = "";
    if (!sessions.length) {
        const empty = document.createElement("div");
        empty.className = "history-empty";
        empty.textContent = "No saved chats yet.";
        historyListEl.appendChild(empty);
        return;
    }
    sessions.forEach(s => {
        const row = document.createElement("div");
        row.className = "history-item" + (s.active ? " active" : "");

        const mainBtn = document.createElement("button");
        mainBtn.type = "button";
        mainBtn.className = "history-item-main";
        mainBtn.onclick = () => openChatSession(s.id);

        const title = document.createElement("span");
        title.className = "history-item-title";
        title.textContent = s.title;

        const meta = document.createElement("span");
        meta.className = "history-item-meta";
        if (s.active) {
            const dot = document.createElement("span");
            dot.className = "history-item-dot";
            meta.appendChild(dot);
        }
        const info = document.createElement("span");
        info.textContent = `${_fmtHistoryTime(s.updatedAt)} · ${s.count} ${s.count === 1 ? "msg" : "msgs"}`;
        meta.appendChild(info);

        mainBtn.append(title, meta);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "history-item-del";
        delBtn.setAttribute("aria-label", "Delete chat");
        delBtn.title = "Delete chat";
        delBtn.textContent = "×";
        delBtn.onclick = (e) => {
            e.stopPropagation();
            if (typeof deleteChatSession === "function") {
                const wasActive = deleteChatSession(s.id);
                if (wasActive) {
                    if (typeof companionReset === "function") companionReset();
                    chatbox.innerHTML = "";
                    showGreeting();
                }
                renderHistoryPanel();
            }
        };

        row.append(mainBtn, delBtn);
        historyListEl.appendChild(row);
    });
}

function toggleHistoryPanel() {
    if (!historyPanel) return;
    const willOpen = historyPanel.hidden;
    if (willOpen) {
        renderHistoryPanel();
        historyPanel.hidden = false;
        historyToggleBtn?.setAttribute("aria-expanded", "true");
    } else {
        closeHistoryPanel();
    }
}

historyToggleBtn?.addEventListener("click", (e) => { e.stopPropagation(); toggleHistoryPanel(); });
newChatQuickBtn?.addEventListener("click", () => startNewChat());
historyNewBtn?.addEventListener("click", () => startNewChat());
historyCloseBtn?.addEventListener("click", () => closeHistoryPanel());
document.addEventListener("click", (e) => {
    if (historyPanel && !historyPanel.hidden && !historyPanel.contains(e.target) && e.target !== historyToggleBtn && !historyToggleBtn?.contains(e.target)) {
        closeHistoryPanel();
    }
});
document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && historyPanel && !historyPanel.hidden) closeHistoryPanel();
});
window.onChatHistoryChanged = () => {
    if (historyPanel && !historyPanel.hidden) renderHistoryPanel();
};

document.addEventListener("ms-lang", () => {
    if (chatbox.childElementCount === 1 && chatbox.firstElementChild.dataset.greeting) {
        chatbox.replaceChildren();
        showGreeting();
    }
});
if (!restoreSavedChat()) setTimeout(showGreeting, 800);
