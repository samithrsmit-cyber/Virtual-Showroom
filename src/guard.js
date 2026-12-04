// Removes drafted text that claims a material, a price, or a measurement.
// The AI is told not to guess these; this is the backstop if it does anyway.
// Deliberately conservative: false positives only cost the seller a quick re-type.

const MATERIALS = [
  'leather', 'suede', 'cotton', 'wool', 'woolen', 'silk', 'linen', 'polyester', 'nylon',
  'spandex', 'cashmere', 'denim', 'velvet', 'satin', 'canvas', 'fleece', 'faux',
  'wood', 'wooden', 'oak', 'walnut', 'pine', 'maple', 'teak', 'mahogany', 'bamboo', 'rattan',
  'wicker', 'plywood', 'mdf', 'metal', 'metallic', 'steel', 'stainless', 'aluminum',
  'aluminium', 'iron', 'brass', 'bronze', 'copper', 'chrome', 'titanium', 'gold', 'silver',
  'platinum', 'sterling', 'plastic', 'acrylic', 'resin', 'vinyl', 'pvc', 'rubber', 'silicone',
  'glass', 'crystal', 'ceramic', 'porcelain', 'stoneware', 'earthenware', 'terracotta',
  'marble', 'granite', 'stone', 'concrete', 'quartz', 'carbon', 'fiberglass', 'cardboard',
  'paper', 'material', 'materials', 'fabric', 'made',
];

const MATERIAL_RE = new RegExp(`\\b(${MATERIALS.join('|')})\\b`, 'i');
const PRICE_RE =
  /([$€£¥₹]\s?\d)|(\b\d[\d,.]*\s?(usd|eur|gbp|dollars?|euros?|pounds?|bucks)\b)|\b(price|priced|cost|costs|worth|msrp|retail)\b/i;
const MEASURE_RE =
  /\b\d+(?:[.,]\d+)?\s?(mm|cm|m|km|in|inch|inches|ft|feet|foot|yd|yards?|oz|ounces?|lbs?|pounds?|g|kg|grams?|ml|l|liters?|litres?)\b|\d\s?["″]|\b\d+(?:\.\d+)?\s?[x×]\s?\d+|\b(dimensions?|measures?|measuring|measurements?|sizes?|sized|weighs?|weight|capacity)\b/i;

export function findUnconfirmed(text) {
  if (typeof text !== 'string') return [];
  const kinds = [];
  if (MATERIAL_RE.test(text)) kinds.push('material');
  if (PRICE_RE.test(text)) kinds.push('price');
  if (MEASURE_RE.test(text)) kinds.push('measurement');
  return kinds;
}

function splitSentences(text) {
  return text.match(/[^.!?]+[.!?]*\s*/g) ?? [];
}

// Returns { draft, warnings }. Never mutates the input.
export function guardDraft(draft) {
  const warnings = [];
  const removed = new Set();
  const note = (kinds) => kinds.forEach((k) => removed.add(k));

  const out = { ...draft };

  // Title: drop offending words rather than the whole title.
  if (out.title) {
    const words = out.title.split(/\s+/);
    const kept = words.filter((w) => {
      const kinds = findUnconfirmed(w);
      note(kinds);
      return kinds.length === 0;
    });
    // A measurement like "12 cm" spans two words; re-check the joined result.
    let title = kept.join(' ');
    if (findUnconfirmed(title).length) {
      note(findUnconfirmed(title));
      title = '';
    }
    if (title !== out.title) warnings.push('Edited the title to remove an unconfirmed detail.');
    out.title = title;
  }

  if (out.description) {
    const sentences = splitSentences(out.description);
    const kept = sentences.filter((s) => {
      const kinds = findUnconfirmed(s);
      note(kinds);
      return kinds.length === 0;
    });
    if (kept.length !== sentences.length) {
      warnings.push(`Removed ${sentences.length - kept.length} description sentence(s).`);
    }
    out.description = kept.join('').trim();
  }

  for (const field of ['visibleFeatures', 'condition']) {
    if (!Array.isArray(out[field]) && typeof out[field] !== 'string') continue;
    if (Array.isArray(out[field])) {
      const before = out[field].length;
      out[field] = out[field].filter((item) => {
        const kinds = findUnconfirmed(item);
        note(kinds);
        return kinds.length === 0;
      });
      if (out[field].length !== before) {
        warnings.push(`Removed ${before - out[field].length} feature(s).`);
      }
    } else {
      const kinds = findUnconfirmed(out[field]);
      note(kinds);
      if (kinds.length) {
        out[field] = '';
        warnings.push(`Cleared the ${field} note.`);
      }
    }
  }

  if (removed.size) {
    warnings.unshift(
      `The AI draft mentioned ${[...removed].join(', ')}, which it should not guess. ` +
        'Those parts were removed; enter confirmed details yourself.',
    );
  }
  return { draft: out, warnings };
}
