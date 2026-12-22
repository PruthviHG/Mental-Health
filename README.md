# 🤍 Mindsence — Ai Powered Mental Health Assistant With Sentiment Analysis 

A gentle AI companion for mental wellness, in **English, हिन्दी and ಕನ್ನಡ**. Talk or type, hear a soft voice answer, and calm down with breathing exercises, ambient music, video rooms and mindful mini-games.

> ⚠️ **Mindsence is a wellness companion, not a medical or crisis service.** It is not a substitute for a therapist, doctor, or emergency help. If you or someone you know is in crisis, contact a local helpline or emergency services (India: Tele-MANAS **14416**; US/Canada: **988**; elsewhere: [findahelpline.com](https://findahelpline.com)).

---

## 🚀 Run it

On Windows, double-click `run.bat`. Once setup has succeeded, the launcher checks the saved setup and installed files, opens the site in Google Chrome, and warms chat and speech recognition in parallel. It skips the model benchmark and paid speech tests on repeat launches. The first few seconds of English speech may use SenseVoice while Parakeet loads. A cold Ollama start can take longer.

Use `run.bat --repair` to repeat installation checks and run real voice tests. First setup and repair may download missing speech files, including the 482 MB English model. They also send short synthetic phrases to Fish Audio and can use API credits. Keep the key in your local `.env` and exclude that file from shared archives.

**Web search** is optional for each message. Tap the globe, type `/search Bengaluru metro`, or say “search the web for Bengaluru metro”. Only the query is sent to Bing and, for news or a fallback, Google News. [Obscura](https://github.com/h4ckf0r0day/obscura) fetches RSS from these providers. If unavailable, Python reads the same feeds. Results include clickable sources. Check the links for details and dates. Personal conversations stay out of search unless you explicitly submit them as a query.

**Music** accepts a title and artist, for example “Play Sunflower by Post Malone”. When asked which version, say the artist or “the first one”, or click a title. If the official YouTube player blocks an embed, use **Open on YouTube** for that same recording.

New conversations appear at the bottom, directly above the input. The microphone stays active during replies. A brief nod can resume playback. A new thought interrupts it. The microphone listens in the language picked in the header (English, Hindi or Kannada), so pick the one you will speak.

macOS / Linux (`python tools/bootstrap.py` is the same setup step; install [Ollama](https://ollama.com/download) first):

```bash
pip install -r requirements.txt
python tools/bootstrap.py              # downloads, chooses, measures and verifies; exit code 0 = ready
python app.py                          # then open http://localhost:5000 (refuses to start if a check fails)
```

`python tools/bootstrap.py --check` only reports. Developer escape hatch: `MINDSENCE_ALLOW_INCOMPLETE=1` lets the server start without passing the checks (used by the browser tests, never by `run.bat`).

**Accounts:** the first screen asks you to **sign up or sign in with email + password, or with Google**. Open it, tap *Create account*, done: no e-mail confirmation step. (The crisis **NEED HELP?** button works on that screen too.) Details in [Accounts](#-accounts-sign-in) below.

**On-device AI in the browser (optional extra).** The header's green **GET SMARTER AI** button can still download a small model into the browser (WebGPU). It is optional: the local language model already works without it. If that model returns nothing, Mindsence says so honestly (it never invents a scripted reply).

**Want stronger replies?** Optionally add a key: copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY=...` (or `OPENAI_API_KEY=...`), then restart `python app.py`. The header shows `ONLINE · claude-haiku-5-5 ☁`.

The browser loads the styles, fonts and icons from the local server. Spoken replies need internet access.

**On-device AI is never downloaded by itself** (only from its button). **On-device AI size:** phones and modest laptops (4 GB or less, 4 cores or fewer) get the lighter model (about 350 MB, faster, simpler replies); stronger machines get the 1.5B model (about 1 GB).

**Music:** put your own tracks in `assets/music/` and they are used first (works offline, no GitHub limits). Otherwise the GitHub list is used, cached for a day. There is a volume slider (remembered) in the music widget and in Rooms, and media keys work. Rooms videos now stream instead of all being downloaded when you open the gallery, which used to starve the music.

**Local chat model.** Setup favors an installed `qwen3.5:4b` for multilingual chat and disables its thinking mode to reduce latency. The download choices below apply only when there is no installed chat model. An unresponsive installation is reported without downloading a replacement.

| Computer | Downloaded only if you have none | Download |
|---|---|---|
| 7.5 GB+ memory (or 4 GB+ NVIDIA graphics) | `qwen2.5:3b` | 1.9 GB |
| 3.5 GB+ | `qwen2.5:1.5b` | 1.0 GB |
| less | `qwen2.5:0.5b` | 0.4 GB |

English recognition uses SenseVoice. Hindi and Kannada use [AI4Bharat IndicConformer models packaged for sherpa-onnx](https://huggingface.co/vimora/voice-models), about 138 MB each. Whisper is a backup. Local models sit in `models/`. Setup records the selected models in `models/ready.json`.

**Other ways to run it**
| Way | How |
|---|---|
| Docker | `docker build -t mindsence . && docker run -p 5000:5000 -v mindsence-data:/data -e ANTHROPIC_API_KEY=... mindsence` (the volume keeps accounts). Run `python tools/bootstrap.py` once inside the container to download the models. |
| Hosting (Render, Railway, Fly, ...) | Start command `gunicorn -k gthread --threads 8 -b 0.0.0.0:$PORT app:app`, set the key as an environment variable. `PORT` is detected automatically. |
| Fully local model | Install [Ollama](https://ollama.com) *only if you want to*; if it is running, Mindsence finds it automatically (`MINDSENCE_LLM_PROVIDER=ollama`). |
| Any OpenAI-compatible server | LM Studio, vLLM, llama.cpp server, etc.: set `MINDSENCE_LLM_BASE_URL`. |

> The Dockerfile has not been built in CI yet; the rest of this setup is covered by tests.

---

## 👤 Accounts (sign in)

Everything except the page itself needs a signed-in account.

| | |
|---|---|
| **Email + password** | Works out of the box. Passwords are hashed with scrypt, 8 to 128 characters, common ones refused. Five wrong tries lock that address for 15 minutes. |
| **Google** | Set `GOOGLE_CLIENT_ID` and the *Continue with Google* button appears; without it the button is simply not shown. |
| **Forgot password** | Without SMTP the reset link is **printed in the server console** (fine on your own machine). For real users set `MINDSENCE_SMTP_*` and `MINDSENCE_PUBLIC_URL`. |
| **Session** | A random id in an HttpOnly, SameSite=Lax cookie (30 days, sliding). Only a hash is stored. Signing out also wipes the conversation from the screen. |

**Google setup (5 minutes):** [Google Cloud Console](https://console.cloud.google.com/apis/credentials) → *Create credentials* → *OAuth client ID* → *Web application* → add your address (for example `http://localhost:5000` and your real https domain) under **Authorized JavaScript origins** → copy the client id into `.env` as `GOOGLE_CLIENT_ID=...` and restart. The server verifies Google's signed token itself (signature, audience, issuer, expiry, verified email).

**Good to know**
- Accounts live in `mindsence.db` (SQLite) next to `app.py`. On Render/Railway/Fly etc. the disk is **ephemeral** unless you attach a volume and set `MINDSENCE_DB` to a path on it, or everyone is signed out on each deploy.
- Only email, an optional name and the password hash are stored. **Chat text is never stored** by the server.
- There is **no email-address confirmation** for password sign-ups and **no "delete my account" button** yet. If someone signs in with Google using an address that already has an unconfirmed password account, the password is removed (so nobody can squat on another person's email).
- Login needs the page and the API on the **same address** (the default). Opening `index.html` from disk, or hosting the page separately, will not work.
- Run **one** server process (gunicorn `--workers 1`, as in the Dockerfile): login limits are kept in memory.
- Error messages on the sign-in screen are English only; labels follow the selected language.

---

## 🌍 Languages

English · हिन्दी · ಕನ್ನಡ

The picker sets the chat, interface and voice language. Before a manual selection, the browser language and typed script help choose among the three options. Pick a language before speaking. English, Hindi and Kannada each have a greeting, help text and a crisis response. The safety checks also retain the previous multilingual matching patterns.

> ⚠️ **Please have a native speaker review the crisis and help text** for each language (`js/i18n/locales.js`, `js/i18n/locales2.js`) before you release this to the public. Helpline numbers should also be re-verified periodically (`js/chat/safety.js`).

Games, room names and some small labels are still English.

---

## ✨ Features

| Area | What it does |
|---|---|
| **Chat companion** | Streaming conversation with memory (rolling window), from a cloud model, a local model, or a private on-device AI, warm texting-style replies that mirror your message length. |
| **Crisis safety net** | Messages that suggest self-harm or suicide (direct *and* indirect wording, 14 languages) **never reach the AI**. A fixed, caring message with tap-to-call helplines appears, a no-jokes "care mode" follows, and **NEED HELP?** is always in the header. |
| **Voice chat** | Tap the mic, talk, and the AI answers aloud. Speaking over it interrupts it. |
| **Voice cues** | SenseVoice and acoustic measurements give tentative cues for the current spoken turn. |
| **Text sentiment** | VADER reads English. The configured chat model classifies Hindi and Kannada. |
| **Gentle check-ins** | After 5 minutes of silence: a short, no-pressure message (never guilt-inducing). |
| **Rooms, music, 3D background** | Calming video rooms, ambient tracks, and the original three.js particle cloud (40 000 points, 15 000 on phones; start scattered everywhere, gather into a sphere, swell with the music; a steady beat while a YouTube song plays because YouTube's player cannot be analysed). three.js r128 (MIT) is served from `assets/vendor/`, cached for a year. |
| **Games hub** | 11 mini-games including **Box Breathing** and **Desk Yoga**. |
| **Export log / Feedback** | Download the conversation; send feedback (stored locally). |

---

## Project layout

```
app.py auth.py llm_providers.py mailer.py prompts.py   backend (Flask)
index.html  performance.html                           the two pages
style.css                                              original styles (layout, games, rooms)
assets/css/tailwind.css                                Tailwind, built once (npm run build:css), 21 KB
assets/css/icons.css                                   the 14 icons used (npm run build:icons), 8 KB
assets/vendor/fonts/                                   Inter (variable) + JetBrains Mono, self-hosted
js/core/      config, core state, nav, sound, accounts (auth)
js/i18n/      14 language packs, language detection, translated stories
js/chat/      chat flow, AI providers, on-device AI, offline replies, crisis safety, companion, stories
js/voice/     speech in/out, music player
js/features/  games, Block Blast, rooms, feedback, About
js/ui/        background scene (2D canvas), small motion touches
js/perf/      Live status page and separate historical benchmark data
sentiment.py                                           text sentiment (the words themselves; VADER lexicon, optional, lazy-loaded)
voice_emotion.py                                        voice emotion and sound cues
tools/        benchmarks (incl. benchmark_sentiment.py), icon + CSS builders, setup helpers
tests/        pytest (backend), node --test (frontend), e2e_smoke.py (browser)
```

**Speed measures:** scripts are `defer`red; first-party files are linked as `file?v=<hash>` and cached for a year (a changed file gets a new hash, so nobody sees stale code); responses are Brotli/gzip-compressed (`pip install brotli` for Brotli); the background scene uses a GPU particle shader that pauses when the tab is hidden and draws at half rate while the AI is writing.

## 🏗️ Architecture

```
Browser (index.html + js/<group>/)                   Flask backend (app.py)
  chat, voice, rooms, games      ── /chat ──▶   builds the prompt, streams the reply from
  language + crisis safety                       Claude / OpenAI-compatible / Ollama
  live voice (AudioWorklet)       ── /live (WebSocket) ──▶ full-duplex: Silero VAD + SenseVoice + IndicConformer + prosody
                                  ── /tts  ──▶   Fish Audio (the only voice; see fish_voice.py) -- required, no local/online fallback
                                  ── /analyze-emotion ──▶ acoustic voice emotion (SenseVoice by default)
                                  ── /sentiment ──▶ text sentiment (VADER or the configured language model)
                                  ── /health, /feedback, and the static files
```

Text sentiment and vocal tone are separate estimates. The browser checks for crisis wording independently in `js/chat/safety.js`.

The **system prompt lives on the server** and the API key never reaches the browser, so `/chat` can't be used as a free general-purpose LLM proxy. It is also rate-limited per visitor (`MINDSENCE_CHAT_RATE_LIMIT`, default 30/min).

### Backend API

| Endpoint | Method | Body | Returns |
|---|---|---|---|
| `/` , `/style.css`, `/js/*.js`, `/assets/*` | GET | | the web app (nothing else on disk is served) |
| `/health` | GET | | `{ status, llm: {...}, auth: {required, google}, emotion_available, ... }` (public, no secrets) |
| `/auth/signup`, `/auth/login` | POST | `{ email, password }` | `{ user }` + session cookie |
| `/auth/google` | POST | `{ credential }` (Google ID token) | `{ user }` + session cookie |
| `/auth/me`, `/auth/config` | GET | | `{ user \| null }`, `{ google_client_id, reset_mode }` |
| `/auth/logout`, `/auth/forgot`, `/auth/reset` | POST | | sign out, request / use a reset link |
| `/chat` 🔒 | POST | `{ messages: [{role, content}], context: {lang, crisis, emotion, time}, maxTokens }` | streamed `text/plain` (UTF-8) |
| `/tts` 🔒 | POST | `{ text, lang, live, rate, emotion }` | MP3 for typed chat, 24 kHz mono signed 16-bit little-endian PCM for live mode |
| `/live` 🔒 | WebSocket | 16 kHz mono microphone frames | Captions, interrupts and final turns with acoustic cues |
| `/analyze-emotion` 🔒 | POST | multipart `audio` | `{ emotion, confidence, scores, model, backend }` (501 if the extras aren't installed) |
| `/sentiment` 🔒 | POST | `{ text, lang }` | `{ label, confidence, model, status, lang }` (always 200; degrades to `"uncertain"`/`"error"` rather than failing) |
| `/feedback` 🔒 | POST | `{ email, text }` | appends to `feedback_log.jsonl` |

---

## ⚙️ Configuration

Environment variables or a `.env` file next to `app.py` (see `.env.example`).

| Setting | Default | |
|---|---|---|
| `ANTHROPIC_API_KEY` | – | use Claude |
| `OPENAI_API_KEY`, `MINDSENCE_LLM_BASE_URL` | – | use OpenAI or any compatible service |
| `MINDSENCE_LLM_PROVIDER` | `auto` | `auto` · `anthropic` · `openai` · `ollama` · `none` |
| `MINDSENCE_LLM_MODEL` | `claude-haiku-5-5` / `gpt-4o-mini` / `llama3.2:3b` | |
| `MINDSENCE_CHAT_RATE_LIMIT` | `30` | chat requests per minute per signed-in user |
| `GOOGLE_CLIENT_ID` | – | turns on *Continue with Google* |
| `MINDSENCE_DB` | `mindsence.db` | where accounts are stored |
| `MINDSENCE_PUBLIC_URL`, `MINDSENCE_COOKIE_SECURE` | – | your https address (reset e-mails, secure cookie) |
| `MINDSENCE_SMTP_HOST` / `_PORT` / `_USER` / `_PASSWORD` / `_FROM` | – | send password-reset e-mails |
| `MINDSENCE_HOST` / `MINDSENCE_PORT` (`PORT`) | `127.0.0.1` / `5000` | host `0.0.0.0` to expose it |
| `FISH_API_KEY`, `MINDSENCE_FISH_VOICE`, `MINDSENCE_FISH_LANGS` | – / the built-in voice / `all` | the only voice (fish.audio); required |

Frontend settings live in `js/core/config.js` and can be overridden before the scripts load: `window.MINDSENCE_CONFIG = { backendUrl: "...", language: "hi" }`.

**Voice emotion** (SenseVoice, part of the automatic setup; the PyTorch wav2vec2 / emotion2vec back-ends stay selectable but need `pip install torch transformers`) and **text sentiment** (VADER for English, the language model for other languages) are installed and verified by `run.bat`. Nothing to opt into.

| Setting (sentiment/voice-emotion) | Default | |
|---|---|---|
| `MINDSENCE_VOICE_EMOTION_BACKEND` | `sensevoice` | `sensevoice` (default, runs inside the live voice engine), `wav2vec2` or `emotion2vec` (implemented, **not yet evaluated** — see below) |
| `MINDSENCE_EMOTION_MODEL` | `ehcalabres/wav2vec2-lg-xlsr-en-speech-emotion-recognition` | wav2vec2 model id |
| `MINDSENCE_EMOTION2VEC_MODEL` | `iic/emotion2vec_plus_base` | emotion2vec model id |
| `MINDSENCE_MAX_AUDIO_SECONDS` / `MINDSENCE_MIN_AUDIO_SECONDS` | `20` / `0.5` | reject audio outside this length |
| `MINDSENCE_SENTIMENT_RATE_LIMIT` | `60` | `/sentiment` requests per minute per signed-in user |

---

## Text sentiment and voice emotion

The app uses VADER for English text and asks the selected chat model to classify Hindi and Kannada. SenseVoice reads acoustic cues separately. Recent readings can influence tone, pacing and pauses. The assistant can be wrong about emotion. The chat keeps these estimates out of view and checks for crisis messages separately.

### Benchmarks (real, reproducible)
```bash
python3 tools/benchmark_sentiment.py            # precision/recall/macro-F1 per class + real measured latency
```
Run on this project's own hardware, with no network access, this produced (see `tools/sentiment_bench_data.py` for the 60-row hand-labelled set — small and illustrative, not a research-grade corpus):

| Metric | Value |
|---|---|
| Accuracy | 73.3% |
| Macro-F1 | 0.771 |
| Positive: precision / recall | 0.826 / 0.95 |
| Negative: precision / recall | 0.923 / 0.60 |
| Neutral: precision / recall | 0.765 / 0.65 |
| "Uncertain" rate | 11.7% |
| Mean inference latency | ~0.05 ms/call (sub-millisecond; 500 calls, warm) |

Honest limitations this benchmark surfaces: negative-sentiment **recall** is the weakest spot (0.60) — VADER sometimes reads a negative message as neutral when the wording is indirect ("I'm not having the best day but I'm hanging in there"). Also measured, without any extra dependency: `import app` takes ~250 ms with no ML extras installed, and `emotion_available()` correctly reports `False` when `torch`/`transformers` aren't present — confirming expensive model imports really do stay out of normal startup.

Voice-emotion accuracy benchmarking (wav2vec2 vs. emotion2vec, side by side, on real audio) is **not** re-run as part of this upgrade: it would need installing ~2 GB of PyTorch/transformers plus downloading model weights from a host this sandbox cannot reach. `requirements-emotion.txt` + a machine with network access can run that evaluation; the interface (`voice_emotion.py`) is already built so both backends produce the same result shape.

---

## Privacy

- The browser sends live microphone audio to the Flask server. Speech recognition and acoustic analysis run on that server. Ending a call closes the socket and releases the microphone.
- Ollama runs locally. If you configure a cloud language model, it receives chat and relevant sentiment requests.
- Fish Audio receives the words to speak, which can include personal information from a conversation. Check its data terms before using sensitive content. Keep keys on the server and exclude `.env` from archives.
- A recognized crisis message triggers the browser's fixed response. Speech transcripts may be prefetched for sentiment while you talk. Never rely on the app to catch every crisis.

---

## 🛠️ Troubleshooting

| Problem | Fix |
|---|---|
| Header says `RECONNECTING AI` | The language model stopped answering. Mindsence retries by itself and says so in the chat. If it persists, close the window and run `run.bat --repair` to check the installation and restart Ollama if necessary. |
| `run.bat` says it could not finish getting ready | Usually the internet connection (downloads resume where they stopped) or too little disk space. Fix that and run it again; it never opens a half-working site. |
| No **GET SMARTER AI** button | Your browser has no WebGPU. Use a recent Chrome/Edge/Brave on desktop, or add an API key. |
| Download stuck or fails | Check the connection and free disk space (about 1 GB), then reload. Set `webModel` in `MINDSENCE_CONFIG` to try a different model. |
| Replies suddenly become basic | The provider rejected the request (bad key, quota, outage). The terminal log says why. |
| No voice / mic does nothing | Use `http://localhost` (or https), a current Chrome/Edge, and allow the microphone. Live voice needs the microphone and the `/live` connection; it reconnects by itself. |
| No speech | Check the Fish Audio key, service availability and internet connection. |
| Music silent or skipping | A track that cannot load is skipped; if all fail the player says *MUSIC UNAVAILABLE*. For the most reliable music, drop your own `.mp3`/`.ogg`/`.wav`/`.m4a` files into `assets/music/` (no internet needed). |
| Rooms or music empty | They are fetched from the GitHub API, which rate-limits anonymous use. Wait and refresh. |
| "Can't reach the server" on the sign-in screen | Start `python app.py` and open the address it prints. The page and the API must share one address. |
| Google button missing | `GOOGLE_CLIENT_ID` is not set, or the page address is not in the client's *Authorized JavaScript origins*, or `accounts.google.com` is blocked. Email sign-in still works. |
| Everyone signed out after a deploy | Accounts are on an ephemeral disk; mount a volume and set `MINDSENCE_DB`. |
| Page opened from another port | Set `window.MINDSENCE_CONFIG = { backendUrl: "http://127.0.0.1:5000" }`. |

---

## 🧪 Testing

```bash
pip install -r requirements-dev.txt && pytest -q     # backend: chat, providers, voices, static files, safety of paths,
                                                       # sentiment.py, voice_emotion.py, /sentiment, crisis independence
npm install && npm test                              # frontend: crisis detection (14 languages), language, chat flow
                                                       # (incl. sentiment-badge wiring + crisis/sentiment independence), file hygiene
python tests/e2e_smoke.py                            # real-browser check (needs: pip install playwright && playwright install chromium)
python tools/benchmark_sentiment.py                  # optional: real sentiment precision/recall/F1 + latency (see above)
# accounts tests: sign-up/login, lockout, CSRF, forged cookies, forged Google tokens, reset links: tests/test_auth.py
# crisis-independence regression tests: tests/test_crisis_independence.py, plus tests/chat.flow.test.js
```

Sentiment and voice-emotion tests never download real model weights or need network access — model construction and inference are mocked for ordinary test runs (`tests/test_sentiment.py`, `tests/test_voice_emotion.py`); `tools/benchmark_sentiment.py` is the documented way to run a real evaluation (it uses the bundled VADER lexicon, still no network needed).

CI runs both on every push.

## 🛡️ Safety design

- Crisis detection (`js/chat/safety.js`) runs **before** any model, in all supported languages, with text normalisation for spelling variants. It is deliberately broad: a false alarm costs one caring message.
- The system prompt forbids joking about self-harm, diagnosing, or discouraging human support, and the app repeatedly says it is an AI, not therapy.
- This is a safety net, not a clinical tool. Keyword matching can still miss indirect or unusual wording, especially in languages with many dialects. Treat the test phrases as a starting point and extend them with local speakers.
- **Text sentiment and voice emotion never affect crisis handling.** Crisis detection happens entirely client-side, before `/chat`, `/sentiment`, or `/analyze-emotion` are ever called; a crisis message never reaches either classifier. This is regression-tested, not just architectural: see `tests/test_crisis_independence.py` (server side) and the "a crisis message never calls /sentiment..." / "an ordinary reply still streams in full when /sentiment ... fails" tests in `tests/chat.flow.test.js` (client side).

## 🗺️ Roadmap

- [ ] Native-speaker review of crisis text for all languages
- [ ] A softer "check-in" tier for hopelessness wording (ask directly, don't alarm)
- [ ] Grounding toolkit (5-4-3-2-1, body scan), safety-plan card, mood journal
- [ ] Local, offline voice (e.g. Piper) so no text leaves the device
- [ ] Self-host the room videos and music instead of using the GitHub API

## 🤝 Contributing

Issues and pull requests are welcome. Fork the repo, create a feature branch, and open a PR describing what you changed.

## 🙏 Credits

- [Anthropic Claude](https://www.anthropic.com), [Ollama](https://ollama.com/) and Meta's Llama 3.2 (optional)
- [`ehcalabres/wav2vec2-lg-xlsr-en-speech-emotion-recognition`](https://huggingface.co/ehcalabres/wav2vec2-lg-xlsr-en-speech-emotion-recognition)
- [Tailwind CSS](https://tailwindcss.com/) (built into a static file), [Font Awesome Free](https://fontawesome.com/license/free) icons (CC BY 4.0, 14 of them inlined), [Inter](https://rsms.me/inter/) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (SIL OFL, self-hosted)
- Design: the neon look is the original `style.css`; the code structure and performance work follow ideas from [unslop](https://github.com/heydamir/unslop) by heydamir (CC BY 4.0) and [React Bits](https://reactbits.dev) (written fresh, no React Bits code is included)
- Ambient audio from Pixabay; room videos and images from their respective creators

## 👤 Author

Built by **Pruthvi H G** — [@PruthviHG](https://github.com/PruthviHG)

---

*Be kind to yourself. 🤍*

## Voice speed

Live speech starts from a short clause. The server forwards the first PCM blocks immediately and Web Audio schedules them on one clock. Typed chat uses MP3 clips. Both paths use the selected Fish Audio voice. Response time depends on recognition, generation, the network and provider availability.

## Hard moments: real stories and videos

When someone is in crisis, Mindsence first shows the helplines, then a calm card with one real story (Virat Kohli, Sylvester Stallone, N. R. Narayana Murthy, Yash, Steve Jobs, Adele, A. P. J. Abdul Kalam) and three gentle videos. When someone is clearly struggling but not in crisis, a smaller card appears at most a few times, never on every message. The companion also speaks like a steady older sibling, validates first, and never claims a human life of its own. Videos open on YouTube in a new tab; edit `js/chat/stories.js` to change stories or videos.

## E-mail

**Feedback** is sent from inside the app with no setup and no terminal questions (it uses a small relay service; the very first message makes the relay send the inbox owner a one-time activation e-mail, which must be clicked once). Feedback is also always saved to `feedback_log.jsonl`.

**Password-reset links** need a real mail account. Optional: put `GMAIL_ADDRESS` and a Gmail *app password* (Google Account → Security → 2-Step Verification → App passwords) in `.env`, or run `python tools/setup_mail.py`. Without it, reset links are printed in the server window. When Gmail is set, feedback is sent through it instead of the relay.

## Games

All games now run at the same speed on 60, 120 and 144 Hz screens, Retry starts clean, Snake has its own head and a turn queue (and swipe on phones), arrow keys no longer scroll the page, and Zen Hike can be walked by dragging on touch screens.

## Companion, music, colours, sounds

- After sign-in and a full page load, Mindsence says hello out loud and asks your name and how you are. After the first exchange it asks what songs you like and plays them: electronic, melodic, dubstep, trap and drum & bass come from the official NoCopyrightSounds (NCS) YouTube playlists through YouTube's own player (credit shown; NCS's usage policy covers creator videos, so no audio is copied); calm, lo-fi and instrumental use the app's own relaxing tracks.
- After 3-4 messages it asks your favourite colour and shifts the site towards it in three steps over the next messages (the 3D sphere is left untouched). It is remembered on this device.
- None of these questions appear during a hard moment.
- Fish Audio's own speed control speaks a little faster (up to about +24% on top of a default +4%) when sentences are waiting, so voice and text finish closer together and the pitch stays natural.
- Ask any time: "play some trap music", "stop the music", "make it green", "reset the colour". The player panel has music chips and there is a 🎨 Colour button under the chat box.
- Press **Space** (when not typing, or in an empty message box) or **Alt+V** to talk; press again to stop.
- Open About with the ABOUT button in the top bar or the ⓘ link under the chat box.
- Soft click, typing and message sounds work everywhere, with a speaker button under the chat box to turn them off.
- Back closes the game, room or dialog you are in; on the plain chat screen it asks you to press Back again before leaving.
- About · Team (under the chat box): edit `ABOUT` in `js/features/about.js` to change names or fill in the project coordinator.

## Language resources

The picker lives in `js/i18n/i18n.js`. The chat, microphone controls, sign-in and help text support English, Hindi and Kannada. The optional questionnaire, games and some secondary controls still contain English. Older translations remain in the resource files.

## System status

Open **System status** below the composer or visit `/performance`. The page refreshes every ten seconds while visible. It shows local speech models, chat readiness, voice configuration, search and sentiment availability. The chart measures the browser round trip to `/health`. It does not measure time to generate a reply. The page makes no paid speech or search requests.

Historical test results remain in `js/perf/perf_data.js` for development. Run `node tools/benchmark.js` to regenerate them. The live page does not load them.

## Fish Audio voice

All three languages use [the selected voice](https://fish.audio/m/32f5f7b797364dbd8ffcb0b048b584a7). Set `FISH_API_KEY` in `.env`. The default model is `s3-pro`. The app can retry with `s3-pro-free` when the paid endpoint refuses the request. A failed voice request leaves the written response visible and reports the problem.

## Play any song

Say or type **"play Shape of You"**, **"ಕೇಸರಿಯಾ ಹಾಡು ಹಾಕಿ"**, **"तुम ही हो गाना चलाओ"**, "play Believer by Imagine Dragons" (any language), or use the song box in the music panel. Mindsence searches YouTube and plays the result in YouTube's own player (so artists are credited and paid). Use "next song" or ⏭ to change the recording. If YouTube blocks embedded playback, the player offers a link to the same recording.

- **No setup needed:** without a key the server reads YouTube's public search page. **Optional but more reliable:** create a YouTube Data API key (console.cloud.google.com → new project → enable *YouTube Data API v3* → Credentials → API key) and put `YOUTUBE_API_KEY=...` in `.env`. Searches are cached and rate-limited (`MINDSENCE_SONG_RATE_LIMIT`, default 20/min per visitor).
- **Without a key** Mindsence still understands the request and gives a one-tap link that opens the search on YouTube.
- Music *styles* ("play dubstep", "play some music") still use the NCS playlists and need no key.

## Interruptions

While you speak, Mindsence pauses playback. Brief acknowledgments can let it continue. A new sentence cancels pending speech and sends the new turn. Hesitations get a longer pause before submission. Use headphones for better echo control.

## Chat commands

Typed or spoken requests that match a command are carried out at once (plain rule matching, not mood analysis). Examples:
"change the color to pink", "volume down a bit", "volume to 30%", "mute", "change the song", "previous song", "pause", "bigger text",
"stop the particles" / "particles faster", "change the colour according to the vibe" (colour follows the song or mood; "stop changing the colour" ends it), "songs like this" (keeps the song and queues similar ones), "open games", "stop talking" / "turn on your voice", "speak in Hindi".
The command words are English plus a few Hindi, Spanish, French, German and Portuguese volume words; confirmations are in English.
Everything else is normal conversation. The rules live in `js/chat/commands.js` (`parseCommand` is covered by `tests/commands.test.js`).

Replies never repeat: the server tells the model what it said recently and notices repeated input, and the browser replaces any reply that
starts like a recent one before it is shown or spoken.

Speech speed: if Fish Audio takes longer than `MINDSENCE_FISH_MAX_SECONDS` (default 1.6) per sentence twice in a row, it is switched off for ten
minutes -- `/tts` then reports a clear error rather than speaking (Fish Audio is the only voice; see "Voice in your language" above).

Spoken or video requests such as "play a motivation video" search for speeches and talks (1 to 40 minutes), not songs. If the AI model ever
answers a request for something the app cannot do, it is told never to claim it will "pass it to the app team" or promise features.

## Self-check (optional) and PDF report

The **SELF-CHECK** button in the header opens a short, optional check-in: 38 questions from published screening scales (PHQ-9, GAD-7, Mini-SPIN, RRS-Brooding, WHO-5, Three-Item Loneliness Scale, Brief Resilience Scale) plus 5 habit questions that only tailor the tips. People choose which areas to check and can retake it as often as they like. Results are saved **on the person's own device** (localStorage); the average Balance score shows in the corner of the window. The questions, scoring bands, tips, citations and licence notes are all in `assets/data/checkin.json`, which the page and the PDF both read.

It is **not a diagnosis**. A percentage means "how strongly the answers match an area", not "the chance of having a disorder". Any answer above "Not at all" to PHQ-9 item 9 shows help straight away. **DOWNLOAD REPORT (PDF)** posts the scores to `/checkin/report` (needs `reportlab`, installed by `run.bat`); nothing is stored on the server. `docs/CRISIS_REVIEW.md` collects every crisis reply and helpline so a mental health professional can review them.
