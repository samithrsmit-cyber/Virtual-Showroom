import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.js';
import { createDrafter, DEFAULT_MODEL } from './src/drafter.js';
import { createVoice, DEFAULT_LIVE_MODEL } from './src/voice.js';

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';
const dataDir = process.env.DATA_DIR || fileURLToPath(new URL('./data/', import.meta.url));
const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
const liveModel = process.env.GEMINI_LIVE_MODEL || DEFAULT_LIVE_MODEL;
const sampleMode = process.env.SAMPLE_MODE === '1';

const drafter = createDrafter({ apiKey: process.env.GEMINI_API_KEY, model, sampleMode });
const voice = createVoice({ apiKey: process.env.GEMINI_API_KEY, model: liveModel, sampleMode });

const app = await createApp({ drafter, voice, dataDir });
app.listen(port, host, () => {
  // Report the mode and model, never the key.
  const mode = drafter.mode === 'sample' ? 'SAMPLE MODE (no Gemini calls)' : `Gemini (${model}), voice: ${liveModel}`;
  console.log(`Virtual Showroom on http://localhost:${port} - drafts: ${mode}`);
});
