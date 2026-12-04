import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectImage, MAX_IMAGE_BYTES, mimeForExt } from './image.js';
import { createStore } from './store.js';
import { validateApproval } from './validate.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const MAX_JSON_BYTES = 32 * 1024;

const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const SECURITY_HEADERS = {
  'content-security-policy':
    "default-src 'self'; img-src 'self' blob:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const hashToken = (t) => createHash('sha256').update(t).digest();

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (declared > limit) return reject(new HttpError(413, 'File is too large.'));
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'File is too large.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': isBuf ? 'application/octet-stream' : 'application/json; charset=utf-8',
    ...headers,
  });
  res.end(isBuf ? body : JSON.stringify(body));
}

// Shape returned to shoppers: approved fields only, no tokens or internal state.
function publicListing(l) {
  return {
    id: l.id,
    title: l.title,
    category: l.category,
    colors: l.colors,
    visibleFeatures: l.visibleFeatures,
    condition: l.condition,
    description: l.description,
    price: l.price,
    currency: l.currency,
    material: l.material,
    dimensions: l.dimensions,
    draftSource: l.draftSource,
    approvedAt: l.approvedAt,
    photoUrl: `/photos/${l.id}`,
  };
}

// options: { drafter, dataDir, log }
export async function createApp({ drafter, dataDir, log = console }) {
  const store = await createStore(dataDir);

  async function serveStatic(pathname, res) {
    const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
    const file = normalize(join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR.endsWith(sep) ? PUBLIC_DIR : PUBLIC_DIR + sep)) {
      throw new HttpError(404, 'Not found');
    }
    const type = STATIC_TYPES[extname(file)];
    if (!type) throw new HttpError(404, 'Not found');
    try {
      const body = await readFile(file);
      send(res, 200, body, { 'content-type': type, 'cache-control': 'no-cache' });
    } catch {
      throw new HttpError(404, 'Not found');
    }
  }

  async function createDraft(req, res) {
    const bytes = await readBody(req, MAX_IMAGE_BYTES);
    const type = detectImage(bytes);
    if (!type) throw new HttpError(415, 'Use a JPEG, PNG, or WebP photo.');

    const id = randomUUID();
    const editToken = randomBytes(24).toString('base64url');
    await store.savePhoto(id, type.ext, bytes);

    const result = await drafter.draft(bytes, type.mime);
    await store.put({
      id,
      status: 'draft',
      photoExt: type.ext,
      draftSource: result.mode,
      aiDraft: result.draft,
      editTokenHash: hashToken(editToken).toString('hex'),
      createdAt: new Date().toISOString(),
    });
    send(res, 201, { id, editToken, ...result });
  }

  async function approve(id, req, res) {
    const listing = store.get(id);
    if (!listing) throw new HttpError(404, 'Not found');

    const token = req.headers['x-edit-token'];
    const ok =
      typeof token === 'string' &&
      timingSafeEqual(hashToken(token), Buffer.from(listing.editTokenHash, 'hex'));
    if (!ok) throw new HttpError(403, 'This draft can only be approved from the device that created it.');

    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
      throw new HttpError(415, 'Expected JSON.');
    }
    let body;
    try {
      body = JSON.parse((await readBody(req, MAX_JSON_BYTES)).toString('utf8'));
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, 'Invalid JSON.');
    }

    const v = validateApproval(body);
    if (!v.ok) throw new HttpError(422, 'Some fields need attention.', { errors: v.errors });

    const saved = await store.put({
      ...listing,
      ...v.listing,
      status: 'approved',
      approvedAt: new Date().toISOString(),
    });
    send(res, 200, publicListing(saved));
  }

  function approvedOr404(id) {
    const l = store.get(id);
    if (!l || l.status !== 'approved') throw new HttpError(404, 'Listing not found.');
    return l;
  }

  async function route(req, res, url) {
    const { pathname } = url;
    const m = req.method;

    if (m === 'GET' && pathname === '/api/config') return send(res, 200, { mode: drafter.mode });
    if (m === 'POST' && pathname === '/api/drafts') return createDraft(req, res);

    let match = pathname.match(/^\/api\/listings\/([^/]+)\/approve$/);
    if (match && m === 'POST') return approve(match[1], req, res);

    match = pathname.match(/^\/api\/listings\/([^/]+)$/);
    if (match && m === 'GET') return send(res, 200, publicListing(approvedOr404(match[1])));

    match = pathname.match(/^\/photos\/([^/]+)$/);
    if (match && m === 'GET') {
      const l = approvedOr404(match[1]);
      const bytes = await store.readPhoto(l.id, l.photoExt);
      return send(res, 200, bytes, {
        'content-type': mimeForExt(l.photoExt),
        'cache-control': 'public, max-age=3600',
      });
    }

    if (m === 'GET' || m === 'HEAD') return serveStatic(pathname, res);
    throw new HttpError(405, 'Method not allowed');
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      await route(req, res, url);
    } catch (err) {
      if (err instanceof HttpError) {
        send(res, err.status, { error: err.message, ...err.extra });
      } else {
        log.error(`[app] ${req.method} ${url.pathname} failed: ${err.name}: ${err.message}`);
        send(res, 500, { error: 'Something went wrong.' });
      }
    }
    // Path only: never log query strings or headers.
    log.info?.(`${req.method} ${url.pathname} ${res.statusCode}`);
  });

  return server;
}
