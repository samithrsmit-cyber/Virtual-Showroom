const $ = (id) => document.getElementById(id);
const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'INR', 'JPY'];
const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const SOURCE_LABELS = {
  gemini: 'Drafted by Gemini from visible details. Please check it.',
  sample: 'SAMPLE MODE draft: canned example, not from your photo.',
  manual: 'No AI draft. Fill in the details yourself.',
};

let current = null; // { id, editToken }
let previewUrl = null;

function show(step) {
  for (const s of ['capture', 'loading', 'review', 'done']) $(`step-${s}`).hidden = s !== step;
  window.scrollTo(0, 0);
}

function setError(el, msg) {
  el.textContent = msg ?? '';
  el.hidden = !msg;
}

async function init() {
  $('currency').append(...CURRENCIES.map((c) => new Option(c, c)));
  try {
    const cfg = await (await fetch('/api/config')).json();
    $('sample-banner').hidden = cfg.mode !== 'sample';
  } catch {
    /* config is informational only */
  }
  $('camera-input').addEventListener('change', onFile);
  $('file-input').addEventListener('change', onFile);
  $('listing-form').addEventListener('submit', onApprove);
  $('restart-btn').addEventListener('click', reset);
  $('another-btn').addEventListener('click', reset);
}

function reset() {
  current = null;
  $('listing-form').reset();
  $('camera-input').value = '';
  $('file-input').value = '';
  setError($('capture-error'));
  show('capture');
}

async function onFile(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  setError($('capture-error'));
  if (!TYPES.includes(file.type)) return setError($('capture-error'), 'Use a JPEG, PNG, or WebP photo.');
  if (file.size > MAX_BYTES) return setError($('capture-error'), 'That photo is over 10 MB. Try a smaller one.');

  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  $('loading-preview').src = previewUrl;
  $('review-preview').src = previewUrl;
  show('loading');

  try {
    // Send the original bytes untouched so shoppers see the real photo.
    const res = await fetch('/api/drafts', { method: 'POST', headers: { 'content-type': file.type }, body: file });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Upload failed.');
    current = { id: data.id, editToken: data.editToken };
    fillDraft(data);
    show('review');
  } catch (err) {
    show('capture');
    setError($('capture-error'), err.message || 'Upload failed. Check your connection and try again.');
  }
}

function fillDraft({ mode, draft, questions, warnings }) {
  const form = $('listing-form');
  form.reset();
  form.elements.title.value = draft.title;
  form.elements.category.value = draft.category;
  form.elements.colors.value = draft.colors.join(', ');
  form.elements.visibleFeatures.value = draft.visibleFeatures.join('\n');
  form.elements.condition.value = draft.condition;
  form.elements.description.value = draft.description;
  // Price and material always start empty: the seller must provide them.
  form.elements.price.value = '';
  form.elements.material.value = '';
  form.elements.dimensions.value = '';

  const badge = $('draft-source');
  badge.textContent = SOURCE_LABELS[mode] ?? '';
  badge.dataset.mode = mode;

  $('questions').replaceChildren(
    ...questions.map((q) => Object.assign(document.createElement('li'), { textContent: q.question })),
  );
  $('warnings').replaceChildren(
    ...warnings.map((w) => Object.assign(document.createElement('li'), { textContent: w })),
  );
  document.querySelectorAll('[data-error-for]').forEach((el) => setError(el));
  setError($('form-error'));
}

function showFieldErrors(errors) {
  document.querySelectorAll('[data-error-for]').forEach((el) => setError(el, errors[el.dataset.errorFor]));
  const first = Object.keys(errors)[0];
  if (first) $(first)?.focus();
}

function clientValidate(body) {
  const errors = {};
  if (!body.title) errors.title = 'Add a title.';
  if (!body.price) errors.price = 'Enter the price. The AI does not set prices.';
  else if (!/^\d+(\.\d{1,2})?$/.test(body.price) || Number(body.price) <= 0) errors.price = 'Use a number like 24 or 24.99.';
  if (!body.material) errors.material = 'Enter the material. The AI does not guess materials.';
  if (!body.confirmed) errors.confirmed = 'Confirm that the price and material are accurate.';
  return errors;
}

async function onApprove(e) {
  e.preventDefault();
  if (!current) return;
  const f = e.target;
  const body = {
    title: f.elements.title.value.trim(),
    category: f.elements.category.value.trim(),
    colors: f.elements.colors.value.split(',').map((s) => s.trim()).filter(Boolean),
    visibleFeatures: f.elements.visibleFeatures.value.split('\n').map((s) => s.trim()).filter(Boolean),
    condition: f.elements.condition.value.trim(),
    description: f.elements.description.value.trim(),
    price: f.elements.price.value.trim().replace(',', '.'),
    currency: f.elements.currency.value,
    material: f.elements.material.value.trim(),
    dimensions: f.elements.dimensions.value.trim(),
    confirmed: f.elements.confirmed.checked,
  };

  const errors = clientValidate(body);
  showFieldErrors(errors);
  setError($('form-error'));
  if (Object.keys(errors).length) return;

  const btn = $('approve-btn');
  btn.disabled = true;
  try {
    const res = await fetch(`/api/listings/${current.id}/approve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-edit-token': current.editToken },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (res.status === 422) return showFieldErrors(data.errors);
    if (!res.ok) throw new Error(data.error);
    $('listing-link').href = `/listing.html?id=${encodeURIComponent(data.id)}`;
    show('done');
  } catch (err) {
    setError($('form-error'), err.message || 'Could not approve. Try again.');
  } finally {
    btn.disabled = false;
  }
}

init();
