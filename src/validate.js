export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'INR', 'JPY'];
const MAX_PRICE = 1_000_000;

function text(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
function list(v, maxItems, maxLen) {
  const items = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\n|,/) : [];
  return items.map((x) => text(x, maxLen)).filter(Boolean).slice(0, maxItems);
}

// Returns { ok: true, listing } or { ok: false, errors: { field: message } }.
export function validateApproval(input) {
  const b = input && typeof input === 'object' ? input : {};
  const errors = {};

  const title = text(b.title, 120);
  if (!title) errors.title = 'Add a title.';

  const priceStr = typeof b.price === 'number' ? String(b.price) : text(b.price, 20);
  let price = null;
  if (!priceStr) {
    errors.price = 'Enter the price. The AI does not set prices.';
  } else if (!/^\d+(\.\d{1,2})?$/.test(priceStr)) {
    errors.price = 'Use a number like 24 or 24.99.';
  } else {
    price = Number(priceStr);
    if (price <= 0 || price > MAX_PRICE) errors.price = `Price must be between 0 and ${MAX_PRICE}.`;
  }

  const currency = text(b.currency, 3).toUpperCase();
  if (!CURRENCIES.includes(currency)) errors.currency = 'Choose a currency.';

  const material = text(b.material, 100);
  if (!material) errors.material = 'Enter the material. The AI does not guess materials.';

  if (b.confirmed !== true) {
    errors.confirmed = 'Confirm that the price and material are accurate.';
  }

  if (Object.keys(errors).length) return { ok: false, errors };

  return {
    ok: true,
    listing: {
      title,
      category: text(b.category, 60),
      colors: list(b.colors, 8, 30),
      visibleFeatures: list(b.visibleFeatures, 10, 120),
      condition: text(b.condition, 300),
      description: text(b.description, 2000),
      price,
      currency,
      material,
      dimensions: text(b.dimensions, 100),
    },
  };
}
