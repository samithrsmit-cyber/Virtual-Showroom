# Virtual Showroom (Kiroween first cut)

A seller photographs a real product on their phone. Gemini drafts a listing from what is
**visible** in the photo and asks the seller for the price and material. The seller edits
and approves, and the shopper page shows the approved listing with the original photo.

Spec: [`.kiro/specs/ai-virtual-showroom/`](.kiro/specs/ai-virtual-showroom/requirements.md)

Not in this cut: live video, payments, marketplace features, accounts.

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

There are 17 tests. They cover the signature check, the no-guess guard, validation, the
Gemini request shape, error fallback, the full upload → draft → approve → shopper loop,
hiding drafts, upload limits, path traversal, CSP, and key-leak checks. Gemini mode is
tested against a mocked API.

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
   a Gemini request.

## Layout

```
server.js            entry point (env config)
src/app.js           HTTP routes, static files, security headers
src/drafter.js       Gemini call, schema, sample mode, fallback
src/guard.js         strips material/price/measurement claims
src/validate.js      approval rules
src/image.js         file-signature check
src/store.js         JSON + photo storage
public/              seller (index.html, seller.js) and shopper (listing.html, listing.js) pages
test/                node:test suites
```
