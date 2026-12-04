# Requirements: AI-Assisted Virtual Showroom (first cut)

## Goal
A seller photographs a real product on a phone, Gemini drafts a listing from what is
visible in the photo, the seller fills in what the AI must not guess, approves, and a
shopper page shows the approved listing with the original photo.

## Out of scope (this cut)
Live video, payments, marketplace features (search, cart, messaging), user accounts.

## Requirements

### R1 Capture
1. On mobile, the seller can open the rear camera to take a photo (`capture="environment"`).
2. The seller can instead upload an existing image file (fallback).
3. Only JPEG, PNG, and WebP up to 10 MB are accepted, checked by file signature on the server.
4. The uploaded bytes are stored unmodified and are the "original photo" shown to shoppers.

### R2 AI draft (visible attributes only)
1. The server sends the photo to Gemini and asks only for attributes visible in the photo:
   title, category, colors, visible features, visible condition, short description.
2. The response schema has no fields for material, price, or dimensions.
3. Any drafted text that still mentions a material, a price, or a measurement is removed,
   and the seller is told what was removed.
4. The draft always includes the questions "What is the price?" and "What is it made of?"
   Price and material fields start empty.
5. If Gemini fails, the seller gets an empty draft with a clear message and can fill it in manually.

### R3 Seller edit and approve
1. Every drafted field is editable.
2. Approval requires: title, price (> 0), currency, material, and an explicit checkbox
   confirming price and material are accurate. Dimensions are optional and seller-entered.
3. Validation runs on the server; the client mirrors it for fast feedback.

### R4 Shopper page
1. Shows the approved listing: original photo, title, price, material, description,
   colors, features, optional dimensions.
2. Draft (unapproved) listings and their photos return 404 to shoppers.
3. All user and AI text is rendered as text, never as HTML.

### R5 Secrets
1. The Gemini key is read only from the `GEMINI_API_KEY` environment variable.
2. The key is sent in the `x-goog-api-key` header (not the URL), never returned to the
   browser, never logged, and `.env` is git-ignored.

### R6 Sample mode
1. With no key, or `SAMPLE_MODE=1`, the server returns a canned draft.
2. Sample mode is labeled on the seller page, in the draft, and on the shopper page.

### R7 Quality
1. Mobile-first layout usable at 360 px wide.
2. Automated tests cover the full loop, validation, the no-guess filter, and key handling.
3. README covers setup, sample mode, tests, and deployment.
