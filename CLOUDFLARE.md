# Cloudflare deployment candidate for Virtual Showroom
Based on the `ask-showroom-voice` branch at commit `2e764169f0dd643d3bdd32893916d7122a11dd1d`. The Node app is unchanged. This additional Worker entry reuses the app UI, image validation, draft generation, approval validation and voice client. The photo and listing live in a SQLite-backed Durable Object for up to 24 hours. Unapproved listings and photos are private. Uploads are capped at 1.5 MiB. Only use sample product photos.
 
## Local Worker test
Run `npx --yes wrangler dev` from this directory. No account or API key is needed. To run the original Node app's tests, use `npm test`.

## Deployment (only when authorized)
On a computer with access to the correct Cloudflare account, run `npx --yes wrangler login`, approve in the browser, then run `npx --yes wrangler deploy`. Alternatively use an account-scoped Workers Scripts Edit token through the CLOUDFLARE_API_TOKEN environment variable. If multiple accounts exist, select the intended account and activate a workers.dev subdomain if prompted. This is designed to use Free-tier features (Workers Static Assets and a SQLite-backed Durable Object). Never commit or include .env, .dev.vars, tokens, or uploads.

## Demo defaults
No key is bundled. By default, the hosted draft publicly identifies itself as a canned sample and the voice preview is scripted, not Gemini. Keep the presentation video and Devpost copy honest about this. Upload, review, approval, persistent shopper page and voice preview can still be tried interactively. The example chair is not for sale; the sample price is fictitious.

If the owner chooses to enable real Gemini, use a separate Gemini key limited to the Generative Language API, set it as the Worker secret GEMINI_API_KEY through Cloudflare's dashboard or Wrangler, and add an ENABLE_REAL_GEMINI=true Worker variable. No public access key is placed in the source; browser Gemini Live receives short-lived single-use session tokens. The public Worker limits real drafts to 4 per client/15 total per UTC day, and real voice tokens to 6 per client/20 total per UTC day; also check model-side spending limits. The key can be removed to return to sample mode. No account billing changes are required by this package.
 
Sample photo: DeveshT, Chair from wood veneer, CC0 1.0, https://commons.wikimedia.org/wiki/File:Chair_from_wood_veneer.jpg.
