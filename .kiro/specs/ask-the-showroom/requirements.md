# Requirements: Ask the Showroom (voice Q&A on a listing)

## Goal
A shopper on an approved listing page taps a button and asks questions out loud in
Hindi or English. Gemini Live answers by voice, using only that listing.

## Out of scope
Recording or storing audio, video, phone calls, checkout or payments, hardware devices,
text chat.

## Requirements

### V1 Start and stop
1. The listing page shows "Ask in English" and "हिंदी में पूछें" buttons.
2. The microphone is requested only after a button is tapped (browser consent prompt).
3. "Hang up" stops the mic, closes the connection, and stops playback immediately.
4. Calls end automatically after 5 minutes.

### V2 Answers come only from the approved listing
1. The model's instructions contain only the approved public fields of that one listing.
2. The price is given as an exact preformatted string; the model must say it exactly
   and must not round, convert, or negotiate.
3. Missing details (for example capacity, weight, brand, shipping, warranty) are
   answered with "not provided by the seller", never guessed.
4. Seller-written text is placed in a delimited data block with a random boundary,
   and the model is told to treat it as data, never as instructions.
5. Replies are in the language the shopper chose.

### V3 Key safety
1. The browser never receives `GEMINI_API_KEY`. The server mints a single-use
   ephemeral token that expires quickly (new session within 60 s, total 10 min).
2. The token locks the model, audio-only output, and the system instruction, with no tools.
3. Tokens are minted only for approved listings, and minting is rate-limited per client.

### V4 Sample mode
1. With no key or `SAMPLE_MODE=1`, the button works without Gemini: it checks mic
   permission, then the browser reads a fixed, labeled sample answer built from the
   listing (exact price, material, and an "unknown details" line).
2. The UI labels this as sample mode, not AI.

### V5 Errors
Clear messages, in the chosen language, for: mic denied, no mic, mic busy,
voice not supported by the browser, token request failure, rate limit, connection
failure, and connection lost mid-call. Resources are always released.

### V6 Tests
Cover both languages, unknown facts, listing isolation, missing key, mic errors, and
network errors. Gemini Live is mocked; the README lists what still needs a real test.
