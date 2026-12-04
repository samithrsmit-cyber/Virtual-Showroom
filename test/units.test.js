import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectImage } from '../src/image.js';
import { findUnconfirmed, guardDraft } from '../src/guard.js';
import { validateApproval } from '../src/validate.js';
import {
  buildGeminiRequest,
  createDrafter,
  DRAFT_SCHEMA,
  normalizeDraft,
  REQUIRED_QUESTIONS,
} from '../src/drafter.js';
import { JPEG, PNG, memoryLog } from './helpers.js';

test('detectImage checks signatures, not names', () => {
  assert.equal(detectImage(PNG).ext, 'png');
  assert.equal(detectImage(JPEG).ext, 'jpg');
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
  assert.equal(detectImage(webp).ext, 'webp');
  assert.equal(detectImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(detectImage(Buffer.from('GIF89a......')), null);
});

test('findUnconfirmed flags materials, prices, and measurements', () => {
  assert.deepEqual(findUnconfirmed('Genuine leather strap'), ['material']);
  assert.deepEqual(findUnconfirmed('Only $25!'), ['price']);
  assert.deepEqual(findUnconfirmed('About 30 cm tall'), ['measurement']);
  assert.deepEqual(findUnconfirmed('12 x 8 frame'), ['measurement']);
  assert.deepEqual(findUnconfirmed('A 6" figure'), ['measurement']);
  assert.deepEqual(findUnconfirmed('Orange mug with a curved handle'), []);
});

test('guardDraft strips unconfirmed claims and explains why', () => {
  const { draft, warnings } = guardDraft({
    title: 'Brown Leather Satchel',
    category: 'Bag',
    colors: ['brown', 'silver'], // colors are visible, never stripped
    visibleFeatures: ['two front buckles', 'brass hardware', 'about 40 cm wide'],
    condition: '',
    description: 'A brown satchel with two buckles. Made of full-grain leather. Worth around $120.',
  });
  assert.equal(draft.title, 'Brown Satchel');
  assert.deepEqual(draft.colors, ['brown', 'silver']);
  assert.deepEqual(draft.visibleFeatures, ['two front buckles']);
  assert.equal(draft.description, 'A brown satchel with two buckles.');
  assert.match(warnings[0], /material.*price|price.*material/);
  assert.match(warnings[0], /measurement/);
});

test('validateApproval requires price, material, title, and confirmation', () => {
  const r = validateApproval({ title: '', price: '', currency: 'USD', material: '' });
  assert.equal(r.ok, false);
  assert.deepEqual(Object.keys(r.errors).sort(), ['confirmed', 'material', 'price', 'title']);

  for (const price of ['0', '-3', 'abc', '1.999', '2000000']) {
    const bad = validateApproval({ title: 't', price, currency: 'USD', material: 'm', confirmed: true });
    assert.ok(bad.errors?.price, `price ${price} should fail`);
  }
  assert.ok(validateApproval({ title: 't', price: '5', currency: 'XYZ', material: 'm', confirmed: true }).errors.currency);
  assert.ok(validateApproval({ title: 't', price: '5', currency: 'USD', material: 'm', confirmed: 'yes' }).errors.confirmed);

  const ok = validateApproval({
    title: '  Mug ', price: '12.50', currency: 'eur', material: 'Stoneware', confirmed: true,
    colors: ['orange'], visibleFeatures: ['handle'], dimensions: '', extra: 'dropped',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.listing.title, 'Mug');
  assert.equal(ok.listing.price, 12.5);
  assert.equal(ok.listing.currency, 'EUR');
  assert.equal(ok.listing.extra, undefined);
});

test('draft schema has no material, price, or dimension fields', () => {
  const keys = Object.keys(DRAFT_SCHEMA.properties).join(' ').toLowerCase();
  for (const banned of ['material', 'price', 'dimension', 'size', 'weight']) {
    assert.ok(!keys.includes(banned), `schema must not include ${banned}`);
  }
  assert.deepEqual(REQUIRED_QUESTIONS.map((q) => q.field), ['price', 'material']);
});

test('normalizeDraft drops unknown fields the model might add', () => {
  const d = normalizeDraft({ title: 'x', price: 99, material: 'oak', colors: ['red', 3, ''], extra: 1 });
  assert.deepEqual(Object.keys(d).sort(), ['category', 'colors', 'condition', 'description', 'title', 'visibleFeatures']);
  assert.deepEqual(d.colors, ['red']);
});

test('Gemini request sends key in header only', () => {
  const { url, init } = buildGeminiRequest({ apiKey: 'SECRET-KEY', model: 'm', image: PNG, mime: 'image/png' });
  assert.ok(!url.includes('SECRET-KEY'));
  assert.ok(!url.includes('key='));
  assert.equal(init.headers['x-goog-api-key'], 'SECRET-KEY');
  assert.ok(!init.body.includes('SECRET-KEY'));
  const body = JSON.parse(init.body);
  assert.equal(body.contents[0].parts[0].inline_data.mime_type, 'image/png');
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
});

test('drafter uses sample mode without a key or when forced', () => {
  assert.equal(createDrafter({}).mode, 'sample');
  assert.equal(createDrafter({ apiKey: 'k', sampleMode: true }).mode, 'sample');
  assert.equal(createDrafter({ apiKey: 'k' }).mode, 'gemini');
});

test('drafter falls back to a manual draft on Gemini errors and logs status only', async () => {
  const log = memoryLog();
  const fetchImpl = async () => ({ ok: false, status: 403, json: async () => ({ error: 'API key SECRET-KEY invalid' }) });
  const d = createDrafter({ apiKey: 'SECRET-KEY', fetchImpl, log });
  const r = await d.draft(PNG, 'image/png');
  assert.equal(r.mode, 'manual');
  assert.equal(r.draft.title, '');
  assert.match(r.warnings[0], /unavailable/);
  assert.deepEqual(log.lines, ['[drafter] Gemini returned HTTP 403']);
});

test('drafter handles malformed model output', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] }) });
  const r = await createDrafter({ apiKey: 'k', fetchImpl, log: memoryLog() }).draft(PNG, 'image/png');
  assert.equal(r.mode, 'manual');
});
