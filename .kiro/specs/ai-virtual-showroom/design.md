# Design

## Stack
Node.js 22, no runtime dependencies: `node:http` server, global `fetch` for Gemini,
`node:test` for tests, static HTML/CSS/JS in `public/`. Data lives in `data/`
(`listings.json` plus `photos/<id>.<ext>`), written atomically (temp file + rename).

## Modules
| File | Responsibility |
| --- | --- |
| `server.js` | Entry point: reads env, starts the server |
| `src/app.js` | Routing, body limits, static files, photo serving |
| `src/image.js` | File-signature check for JPEG/PNG/WebP |
| `src/drafter.js` | Gemini request/response, sample draft, fallback |
| `src/guard.js` | Removes material/price/measurement mentions from drafted text |
| `src/validate.js` | Approval validation |
| `src/store.js` | JSON + photo persistence |

## API
| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/config` | `{ mode: "gemini" \| "sample" }`. Never includes the key. |
| POST | `/api/drafts` | Raw image body. Saves photo, returns `{ id, mode, draft, questions, warnings }`. |
| POST | `/api/listings/:id/approve` | JSON edits. 422 with field errors if invalid. |
| GET | `/api/listings/:id` | Approved listings only, else 404. |
| GET | `/photos/:id` | Original bytes, approved listings only. |

## Gemini call
`POST https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`
with `x-goog-api-key`, the image as `inline_data`, `responseMimeType: application/json`
and a `responseSchema` limited to visible attributes. Model defaults to `gemini-3.8-flash`
and is configurable via `GEMINI_MODEL`. Timeout 30 s. On error, only the HTTP status is logged.

## Pages
- `/` seller: capture/upload, preview, draft form, approve, link to listing.
- `/listing.html?id=…` shopper.
