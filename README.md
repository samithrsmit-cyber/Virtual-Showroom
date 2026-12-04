# Virtual Showroom (Kiroween first cut)

A seller photographs a real product on their phone. Gemini drafts a listing from what is
**visible** in the photo and asks the seller for the price and material. The seller edits
and approves, and the shopper page shows the approved listing with the original photo.

Specs: [`.kiro/specs/ai-virtual-showroom/`](.kiro/specs/ai-virtual-showroom/requirements.md),
[`.kiro/specs/ask-the-showroom/`](.kiro/specs/ask-the-showroom/requirements.md)

Not in this cut: live video, payments, marketplace features, accounts, phone calls,
audio recording.

## Run it

Requires Node.js 22.9 or newer. There are no npm dependencies, so there is no install step.

```bash
# Sample mode: no key needed, no Gemini calls, clearly labeled in the UI
npm run sample

# Gemini mode
cp .env.example .env        # .env is git-ignored
# edit .env and set GEMINI_API_KEY=...
npm start
```

Open http://localhost:3000 (seller). After approval you get a link to
`/listing.html?id=…` (shopper).

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | unset | Server-side only. If unset, the app runs in sample mode. |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Any Gemini model that accepts images and JSON schemas. |
| `GEMINI_LIVE_MODEL` | `gemini-3.8-live` | Gemini Live model for Ask the Showroom. |
| `SAMPLE_MODE` | unset | Set to `1` to force sample mode even with a key. |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Listen address. |
| `DATA_DIR` | `./data` | Listings JSON and original photos. |

## How "don't guess" is enforced

1. The prompt tells Gemini to describe only what is visible.
2. The JSON response schema has no material, price, dimension, or size fields.
3. Unknown fields in the response are dropped (`normalizeDraft`).
4. `src/guard.js` removes any drafted sentence, feature, or title word that mentions a
   material, a price, or a measurement, and tells the seller what was removed.
5. Price and material always start empty. Approval requires both, plus a confirmation
   checkbox. Dimensions are optional and entered by the seller.

## Ask the Showroom (voice Q&A)

On an approved listing page, shoppers tap **Ask in English** or **हिंदी में पूछें** and
ask questions out loud. Gemini Live answers by voice, using only that listing.

- The microphone is requested only after a tap. **Hang up** stops the mic, the
  connection, and playback right away. Calls end on their own after 5 minutes.
- The browser never gets the key. `POST /api/listings/:id/voice-session` mints a
  single-use Gemini Live ephemeral token. The session must start within 60 seconds and
  the token expires after 10 minutes. The token locks the model, audio-only output, and
  the system instruction, with no tools. Tokens are minted only for approved listings,
  and each client is limited to 6 per 5 minutes.
- The instruction contains only that listing's approved public fields. The price is a
  preformatted exact string (`18.50 USD`), and the model is told not to round, convert,
  or negotiate. Uncollected details such as capacity, weight, brand, shipping, and warranty
  are listed as "not provided by the seller". Seller text goes in a JSON data block with a
  random boundary, and the model is told to treat it as data, not instructions.
- Nothing is recorded or stored. Mic audio streams to Gemini only during a call.
- Sample mode (no key, or `SAMPLE_MODE=1`) is labeled on the page. After the mic
  permission check it releases the mic, and the browser reads a fixed script built from the
  listing (exact price, material, missing details). No AI is involved.

**Still needs a real test with a key and a phone.** The sandbox has no outside network,
so Gemini Live was tested with a mocked token service and a mocked socket only.
1. Token minting against the real `v1beta/auth_tokens` endpoint, and that the locked
   setup is applied.
2. That the model actually keeps to the rules: exact price, "not provided" for capacity,
   ignoring injected seller text, and answering in Hindi.
3. Audio quality, latency, echo, and barge-in on real Android and iOS devices.
4. Hindi speech recognition and the Hindi voice.
5. Behavior when the 10-minute token or Gemini's own session limit runs out.

## Secret handling

- The key is read from `GEMINI_API_KEY` only, sent in the `x-goog-api-key` header (not
  the URL), and never returned to the browser.
- On Gemini errors only the HTTP status is logged. Request logs contain method, path,
  and status, never headers or query strings.
- `.env` and `data/` are git-ignored. Tests check that a sentinel key never appears in
  responses, logs, or stored data.

## Other safeguards

- Uploads are checked by file signature (JPEG/PNG/WebP only, 10 MB max), and the bytes
  are stored unmodified.
- Drafts and their photos return 404 to shoppers until approved.
- Approval needs the one-time edit token returned to the device that uploaded the photo.
- All text is rendered with `textContent`, and a strict Content-Security-Policy is set.

## Tests

```bash
npm test
```

There are 54 tests. The original 17 cover the signature check, the no-guess guard,
validation, the Gemini request shape, error fallback, the full upload → draft → approve →
shopper loop, hiding drafts, upload limits, path traversal, CSP, and key-leak checks.
The 37 voice tests cover English and Hindi, exact prices, unknown facts, prompt
injection in seller text, listing isolation, approved-only tokens, the missing key,
token-service failures, rate limits, mic errors, network errors, dropped connections,
hang-up cleanup, and the time limit. Gemini is always mocked.

`node scripts/make-test-photo.js out.png` writes a synthetic product image for manual testing.

## Deploying

1. Use any Node 22 host that keeps a persistent disk: a VM, Render, Fly.io, or Railway
   with a volume. Cloud Run only works with a mounted volume.
2. Set `GEMINI_API_KEY` in the host's secret manager, not in the repo or build args.
3. Set `DATA_DIR` to the persistent volume.
4. Start with `node server.js` (the platform injects the env vars; `.env` is not needed).
5. Serve over HTTPS. On mobile, the "Take photo" button uses the camera through the file
   input, and HTTPS is expected for production anyway.
6. Run a single instance. The JSON file store is not safe across multiple instances, so
   move to a database and object storage before scaling out.
7. Before going public, add rate limiting on `POST /api/drafts`, since each call costs
   a Gemini request. Voice sessions already have a per-IP limit. Behind a proxy, set it
   up so `req.socket.remoteAddress` is the real client.
8. The microphone only works over HTTPS (or `localhost`).

## Layout

```
server.js            entry point (env config)
src/app.js           HTTP routes, static files, security headers
src/drafter.js       Gemini call, schema, sample mode, fallback
src/guard.js         strips material/price/measurement claims
src/validate.js      approval rules
src/image.js         file-signature check
src/store.js         JSON + photo storage
src/voice.js         Ask the Showroom: instruction, token minting, sample script, rate limit
public/              seller (index.html, seller.js) and shopper (listing.html, listing.js) pages
public/voice-*.js    voice call controller, browser audio adapters; pcm-worklet.js
test/                node:test suites
```
