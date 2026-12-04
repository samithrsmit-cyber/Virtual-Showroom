# Design

## Flow
1. Shopper taps a language button → `getUserMedia({ audio })` (consent).
2. Browser → `POST /api/listings/:id/voice-session` `{ lang: "en" | "hi" }`.
3. The server loads the **approved** listing, builds the system instruction, and calls
   `POST https://generativelanguage.googleapis.com/v1beta/auth_tokens` with the key in
   `x-goog-api-key`:
   ```json
   { "uses": 1, "expireTime": "+10m", "newSessionExpireTime": "+60s",
     "bidiGenerateContentSetup": {
       "model": "models/<GEMINI_LIVE_MODEL>",
       "generationConfig": { "responseModalities": ["AUDIO"], "temperature": 0.2 },
       "systemInstruction": { "parts": [{ "text": "<rules + listing data>" }] },
       "outputAudioTranscription": {} } }
   ```
   It returns `{ mode, lang, token, wsUrl, model, expiresAt }` with `cache-control: no-store`.
4. Browser opens `wss://…v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=…`,
   sends `{ setup: { model } }`, waits for `setupComplete`, then streams 16 kHz PCM16 mic
   audio as `realtimeInput.audio`. Model audio (24 kHz PCM16) is played as it arrives;
   `interrupted` flushes playback. The output transcription is shown as a caption.
5. Hang up: stop mic tracks, close the socket, and close the audio contexts.

Sample mode (`mode: "sample"`): there is no token and no socket. After consent the mic is
released right away, and `speechSynthesis` reads a labeled script built from the listing.

## Modules
| File | Role |
| --- | --- |
| `src/voice.js` | System instruction, token request, minting, sample-mode switch |
| `src/app.js` | `POST /api/listings/:id/voice-session`, `GET /api/voice-config`, rate limit, CSP `connect-src` |
| `public/voice-client.js` | Call state machine with injected dependencies (unit-tested in Node) |
| `public/voice-audio.js` | Browser audio adapters: capture worklet, player, speech |
| `public/pcm-worklet.js` | AudioWorklet that posts mic frames |
| `public/listing-voice.js` | Wires buttons and UI strings (en/hi) on the listing page |

## Defaults
`GEMINI_LIVE_MODEL` defaults to `gemini-3.8-live`. Rate limit: 6 sessions per 5 min per IP.
