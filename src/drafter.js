import { guardDraft } from './guard.js';

export const DEFAULT_MODEL = 'gemini-3.8-flash';
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
const TIMEOUT_MS = 30_000;

// Questions the seller must always answer. The AI never fills these.
export const REQUIRED_QUESTIONS = [
  { field: 'price', question: 'What is the price?' },
  { field: 'material', question: 'What is it made of?' },
];

// Only visually verifiable attributes. No material, price, or dimension fields exist.
export const DRAFT_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING', description: 'Short product title from what is visible. No material, size, or price.' },
    category: { type: 'STRING', description: 'General product category, e.g. "Mug", "Jacket", "Chair".' },
    colors: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Visible colors.' },
    visibleFeatures: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description: 'Features clearly visible in the photo, e.g. "two front pockets", "handle on the right".',
    },
    condition: { type: 'STRING', description: 'Visible wear or damage only. Empty if none is visible.' },
    description: { type: 'STRING', description: '1-3 sentences describing only what is visible.' },
    isProductPhoto: { type: 'BOOLEAN', description: 'False if the photo does not show a sellable product.' },
  },
  required: ['title', 'category', 'colors', 'visibleFeatures', 'condition', 'description', 'isProductPhoto'],
  propertyOrdering: ['title', 'category', 'colors', 'visibleFeatures', 'condition', 'description', 'isProductPhoto'],
};

export const PROMPT = `You are helping a seller draft a product listing from one photo.
Describe ONLY what is directly visible in the photo.
Never state or guess: material or fabric, price or value, dimensions, size, weight, capacity, brand, or age.
If something is not clearly visible, leave it out. Do not invent features.
Return JSON matching the schema.`;

const EMPTY_DRAFT = {
  title: '',
  category: '',
  colors: [],
  visibleFeatures: [],
  condition: '',
  description: '',
};

export const SAMPLE_DRAFT = {
  title: 'SAMPLE: Orange Pumpkin Mug',
  category: 'Mug',
  colors: ['orange', 'black'],
  visibleFeatures: ['carved jack-o-lantern face', 'curved handle', 'green stem-shaped lid knob'],
  condition: '',
  description:
    'SAMPLE MODE placeholder text. This was not generated from your photo. A round orange mug with a carved jack-o-lantern face and a curved handle.',
};

function str(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function strList(v, maxItems, maxLen) {
  return Array.isArray(v) ? v.map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems) : [];
}

// Keeps only known fields with bounded sizes; anything else the model returns is dropped.
export function normalizeDraft(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    title: str(r.title, 120),
    category: str(r.category, 60),
    colors: strList(r.colors, 8, 30),
    visibleFeatures: strList(r.visibleFeatures, 10, 120),
    condition: str(r.condition, 300),
    description: str(r.description, 1000),
  };
}

export function buildGeminiRequest({ apiKey, model, image, mime }) {
  return {
    url: `${ENDPOINT}/${encodeURIComponent(model)}:generateContent`,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ inline_data: { mime_type: mime, data: image.toString('base64') } }, { text: PROMPT }],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: DRAFT_SCHEMA,
          temperature: 0.2,
        },
      }),
    },
  };
}

export function parseGeminiResponse(json) {
  const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  if (!text) throw new Error('empty response');
  return JSON.parse(text);
}

function result(mode, draft, warnings = []) {
  const guarded = guardDraft(draft);
  return {
    mode,
    draft: guarded.draft,
    questions: REQUIRED_QUESTIONS,
    warnings: [...warnings, ...guarded.warnings],
  };
}

// config: { apiKey, model, sampleMode, fetchImpl, log }
export function createDrafter(config) {
  const { apiKey, model = DEFAULT_MODEL, sampleMode, fetchImpl = fetch, log = console } = config;
  const mode = sampleMode || !apiKey ? 'sample' : 'gemini';

  async function draft(image, mime) {
    if (mode === 'sample') {
      return result('sample', SAMPLE_DRAFT, [
        'Sample mode: this draft is a canned example and was not generated from your photo.',
      ]);
    }
    try {
      const { url, init } = buildGeminiRequest({ apiKey, model, image, mime });
      const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) {
        // Log status only. Response bodies and request headers can echo credentials.
        log.warn(`[drafter] Gemini returned HTTP ${res.status}`);
        throw new Error('gemini_http');
      }
      const raw = parseGeminiResponse(await res.json());
      const warnings = raw?.isProductPhoto === false
        ? ['The AI could not find a clear product in this photo. Check the draft or retake the photo.']
        : [];
      return result('gemini', normalizeDraft(raw), warnings);
    } catch (err) {
      if (err.message !== 'gemini_http') log.warn(`[drafter] Gemini draft failed: ${err.name}`);
      return result('manual', EMPTY_DRAFT, [
        'The AI draft is unavailable right now. Fill in the details yourself, or try again.',
      ]);
    }
  }

  return { mode, draft };
}
