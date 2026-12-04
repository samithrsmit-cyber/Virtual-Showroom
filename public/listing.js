// Imported first so its 'listing:loaded' listener exists before the listing can load.
import './listing-voice.js';

const $ = (id) => document.getElementById(id);

// Everything is assigned via textContent so seller/AI text is never parsed as HTML.
function setText(id, value, rowId) {
  $(id).textContent = value ?? '';
  if (rowId) $(rowId).hidden = !value;
}

function formatPrice(amount, currency) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

async function load() {
  const id = new URLSearchParams(location.search).get('id');
  const status = $('status');
  if (!id) {
    status.textContent = 'No listing selected.';
    return;
  }
  try {
    const res = await fetch(`/api/listings/${encodeURIComponent(id)}`);
    if (!res.ok) {
      status.textContent = res.status === 404 ? 'This listing is not available.' : 'Could not load this listing.';
      return;
    }
    const l = await res.json();
    document.title = `${l.title} · Virtual Showroom`;
    $('photo').src = l.photoUrl;
    $('photo').alt = `Photo of ${l.title}`;
    setText('category', l.category);
    setText('title', l.title);
    setText('price', formatPrice(l.price, l.currency));
    setText('material', l.material);
    setText('dimensions', l.dimensions, 'dimensions-row');
    setText('colors', l.colors.join(', '), 'colors-row');
    setText('condition', l.condition, 'condition-row');
    setText('description', l.description);
    $('features').replaceChildren(
      ...l.visibleFeatures.map((f) => Object.assign(document.createElement('li'), { textContent: f })),
    );
    $('sample-note').hidden = l.draftSource !== 'sample';
    status.hidden = true;
    document.dispatchEvent(new CustomEvent('listing:loaded', { detail: l }));
    $('listing').hidden = false;
  } catch {
    status.textContent = 'Could not load this listing. Check your connection.';
  }
}

load();
