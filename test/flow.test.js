import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createDrafter } from '../src/drafter.js';
import { JPEG, PNG, memoryLog, startApp } from './helpers.js';

const json = (res) => res.json();

async function upload(base, bytes, type = 'image/png') {
  const res = await fetch(`${base}/api/drafts`, { method: 'POST', headers: { 'content-type': type }, body: bytes });
  return { res, body: await json(res) };
}

function approve(base, id, token, body) {
  return fetch(`${base}/api/listings/${id}/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-edit-token': token } : {}) },
    body: JSON.stringify(body),
  });
}

const GOOD = {
  title: 'Pumpkin Mug',
  category: 'Mug',
  colors: ['orange'],
  visibleFeatures: ['carved face'],
  condition: '',
  description: 'An orange mug.',
  price: '18.00',
  currency: 'USD',
  material: 'Glazed stoneware',
  dimensions: '10 cm tall',
  confirmed: true,
};

describe('full loop in sample mode', () => {
  let app;
  before(async () => (app = await startApp(createDrafter({ sampleMode: true }))));
  after(() => app.close());

  test('config reports sample mode', async () => {
    assert.deepEqual(await json(await fetch(`${app.base}/api/config`)), { mode: 'sample' });
  });

  test('capture -> draft -> approve -> shopper page with original photo', async () => {
    const { res, body } = await upload(app.base, PNG);
    assert.equal(res.status, 201);
    assert.equal(body.mode, 'sample');
    assert.match(body.draft.title, /^SAMPLE/);
    assert.ok(body.warnings.some((w) => /Sample mode/.test(w)));
    assert.deepEqual(body.questions.map((q) => q.field), ['price', 'material']);
    assert.equal(body.draft.price, undefined);
    assert.equal(body.draft.material, undefined);

    // Draft is hidden from shoppers until approved.
    assert.equal((await fetch(`${app.base}/api/listings/${body.id}`)).status, 404);
    assert.equal((await fetch(`${app.base}/photos/${body.id}`)).status, 404);

    // Approval without price/material is rejected.
    const missing = await approve(app.base, body.id, body.editToken, { ...GOOD, price: '', material: '' });
    assert.equal(missing.status, 422);
    assert.deepEqual(Object.keys((await json(missing)).errors).sort(), ['material', 'price']);

    // Wrong or missing token cannot approve.
    assert.equal((await approve(app.base, body.id, 'nope', GOOD)).status, 403);
    assert.equal((await approve(app.base, body.id, null, GOOD)).status, 403);

    const ok = await approve(app.base, body.id, body.editToken, GOOD);
    assert.equal(ok.status, 200);

    const listing = await json(await fetch(`${app.base}/api/listings/${body.id}`));
    assert.equal(listing.title, 'Pumpkin Mug');
    assert.equal(listing.price, 18);
    assert.equal(listing.material, 'Glazed stoneware');
    assert.equal(listing.draftSource, 'sample');
    assert.equal(listing.editTokenHash, undefined);
    assert.equal(listing.photoUrl, `/photos/${body.id}`);

    const photo = await fetch(`${app.base}${listing.photoUrl}`);
    assert.equal(photo.headers.get('content-type'), 'image/png');
    assert.ok(Buffer.from(await photo.arrayBuffer()).equals(PNG), 'shopper sees the original bytes');
  });

  test('rejects non-images, spoofed types, and oversized uploads', async () => {
    const svg = await upload(app.base, Buffer.from('<svg onload="alert(1)"></svg>'), 'image/png');
    assert.equal(svg.res.status, 415);
    const big = await upload(app.base, Buffer.concat([JPEG, Buffer.alloc(10 * 1024 * 1024)]), 'image/jpeg');
    assert.equal(big.res.status, 413);
  });

  test('bad ids and path traversal return 404', async () => {
    assert.equal((await fetch(`${app.base}/api/listings/../../etc/passwd`)).status, 404);
    assert.equal((await fetch(`${app.base}/photos/not-a-uuid`)).status, 404);
    assert.equal((await fetch(`${app.base}/%2e%2e/package.json`)).status, 404);
  });

  test('pages are served with a strict CSP', async () => {
    for (const p of ['/', '/listing.html']) {
      const res = await fetch(`${app.base}${p}`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
    }
  });
});

describe('Gemini mode with a mocked API', () => {
  const KEY = 'AIzaTEST-SENTINEL-KEY-0000';
  const calls = [];
  const log = memoryLog();
  let app;

  before(async () => {
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      const draft = {
        title: 'Black Leather Boots',
        category: 'Boots',
        colors: ['black'],
        visibleFeatures: ['side zip', 'size 42 label'],
        condition: 'scuff on left toe',
        description: 'Black ankle boots with a side zip. Probably real leather. Heel about 5 cm.',
        isProductPhoto: true,
        price: 80,
      };
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(draft) }] } }] }) };
    };
    app = await startApp(createDrafter({ apiKey: KEY, model: 'test-model', fetchImpl, log }), log);
  });
  after(() => app.close());

  test('draft keeps visible details and drops guessed material, price, size', async () => {
    const { res, body } = await upload(app.base, JPEG, 'image/jpeg');
    assert.equal(res.status, 201);
    assert.equal(body.mode, 'gemini');
    assert.equal(body.draft.title, 'Black Boots');
    assert.deepEqual(body.draft.visibleFeatures, ['side zip']);
    assert.equal(body.draft.condition, 'scuff on left toe');
    assert.equal(body.draft.description, 'Black ankle boots with a side zip.');
    assert.equal(body.draft.price, undefined);
    assert.ok(body.warnings.length > 0);

    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /models\/test-model:generateContent$/);
    const sent = JSON.parse(calls[0].init.body);
    assert.equal(sent.contents[0].parts[0].inline_data.data, JPEG.toString('base64'));
  });

  test('the key never reaches the browser, logs, or stored data', async () => {
    const { body } = await upload(app.base, PNG);
    await approve(app.base, body.id, body.editToken, GOOD);

    const responses = await Promise.all(
      ['/api/config', `/api/listings/${body.id}`, '/', '/seller.js', '/listing.html', '/listing.js'].map(async (p) => {
        const r = await fetch(`${app.base}${p}`);
        return JSON.stringify([...r.headers]) + (await r.text());
      }),
    );
    for (const text of [...responses, JSON.stringify(body), ...log.lines]) {
      assert.ok(!text.includes(KEY), 'key leaked');
    }
    const stored = await readFile(join(app.dataDir, 'listings.json'), 'utf8');
    assert.ok(!stored.includes(KEY));
    assert.ok((await readdir(join(app.dataDir, 'photos'))).length >= 2);
  });
});
