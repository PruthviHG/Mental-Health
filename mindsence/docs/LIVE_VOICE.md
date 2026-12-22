# Live voice in Mindsence

The microphone listens in the language picked in the header: **English**, **हिन्दी** or **ಕನ್ನಡ**. Pick the one you will speak. Click the microphone or press **Alt+V**. The indicator shows when the connection is ready. **Mute** discards the current partial input and pauses the microphone. **End** closes the connection and stops playback. Headphones help prevent speaker echo.

## Audio path

1. The browser asks for microphone permission on a deliberate action. An AudioWorklet sends 16 kHz mono frames over the authenticated `/live` WebSocket.
2. Silero detects speech. SenseVoice provides live English captions and estimates acoustic cues. Parakeet TDT v2 handles English final transcripts once loaded. Hindi and Kannada use [IndicConformer CTC](https://huggingface.co/vimora/voice-models) with dedicated vocabularies. Setup verifies model checksums. Whisper remains a backup.
3. Pause length, trailing words and recent speaking rate help decide when a turn ends. Speech over the assistant pauses output. A short acknowledgment can resume the same audio. An interruption cancels queued clips. Conversation memory estimates how much of the interrupted response was heard.
4. The browser checks the transcript for crisis wording. Ordinary turns go to the configured language model. Text sentiment and acoustic cues can influence phrasing and pacing. They are uncertain estimates.
5. The browser sends clauses to `/tts`. The server requests [the selected Fish Audio voice](https://fish.audio/m/32f5f7b797364dbd8ffcb0b048b584a7). Live mode reads 24 kHz mono PCM blocks and schedules them with Web Audio. Typed chat uses MP3. If speech fails, the text stays available.

## Setup and limits

Use `run.bat` from the project folder. Fish Audio requires internet access and a server-side `FISH_API_KEY`. The default endpoint uses `s3-pro` and can retry with `s3-pro-free`. Speech requests send reply text to Fish Audio. Setup also synthesizes short test phrases. Never include a key or an actual conversation in a bug report.

Local speech recognition, language generation and cloud speech synthesis are separate steps. Each contributes to response time. Short acknowledgments, background noise, speaker echo, code-switching and unfamiliar accents can affect recognition. The current design does not guarantee an exact match to another product.

## Verification

Run `python -m pytest tests` and `npm test` with the development dependencies installed. The browser smoke suite is `python tests/e2e_smoke.py`. Set `MINDSENCE_TEST_MIC=1` to check a simulated microphone and WebSocket connection. First setup and `run.bat --repair` perform a real voice round trip in each language.
