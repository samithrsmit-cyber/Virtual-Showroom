import { DurableObject } from 'cloudflare:workers';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { createDrafter } from './src/drafter.js';
import { detectImage, mimeForExt } from './src/image.js';
import { validateApproval } from './src/validate.js';
import { createVoice, VoiceError } from './src/voice.js';

const silent = { warn() {}, error() {}, info() {} };
const headers = {
  'content-security-policy': "default-src 'self'; img-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self' wss://generativelanguage.googleapis.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'permissions-policy': 'microphone=(self), camera=(), geolocation=(), payment=()',
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
};
const sha = (s) => createHash('sha256').update(s).digest();
const json = (body, status = 200) => Response.json(body, {status, headers: {...headers, 'cache-control':'no-store'}});
const fail = (status, error, more = {}) => { throw {status, error, ...more}; };

async function body(req, limit) {
  if (+req.headers.get('content-length') > limit) fail(413, 'This demo accepts photos up to 1.5 MB.');
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const parts = [];
  let size = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) return Buffer.concat(parts);
      size += value.byteLength;
      if (size > limit) {
        reader.cancel().catch(() => {});
        fail(413, 'The uploaded file is too large.');
      }
      parts.push(Buffer.from(value));
    }
  } finally { reader.releaseLock(); }
}
async function jsonBody(req, limit) {
  const raw = await body(req, limit);
  try { return JSON.parse(raw.toString('utf8')); }
  catch { fail(400, 'Invalid JSON.'); }
}

export class ShowroomStore extends DurableObject {
  async save(listing, bytes) {
    await this.ctx.storage.setAlarm(Date.now() + 24 * 60 * 60 * 1000);
    await this.ctx.storage.put({listing, photo: new Uint8Array(bytes)});
  }
  get() { return this.ctx.storage.get('listing'); }
  photo() { return this.ctx.storage.get('photo'); }
  async approve(tokenHash, data) {
    return this.ctx.storage.transaction(async txn => {
      const listing = await txn.get('listing');
      if (!listing) return {status:404};
      if (!timingSafeEqual(Buffer.from(tokenHash,'hex'), Buffer.from(listing.editTokenHash,'hex'))) return {status:403};
      if (listing.status !== 'draft') return {status:409};
      const approved = {...listing, ...data, status:'approved', approvedAt: new Date().toISOString()};
      await txn.put('listing', approved);
      return {status:200, listing:approved};
    });
  }
  async allow(kind, user, clientLimit, totalLimit) {
    const window = Math.floor(Date.now() / 86400000);
    return this.ctx.storage.transaction(async txn => {
      const old = await txn.get('window');
      let counts = old?.window === window ? old.counts : {};
      const total = kind + ':all', client = kind + ':' + user;
      if ((counts[total] || 0) >= totalLimit || (counts[client] || 0) >= clientLimit) return false;
      counts[total] = (counts[total] || 0) + 1;
      counts[client] = (counts[client] || 0) + 1;
      await txn.put('window',{window, counts});
      return true;
    });
  }
  async alarm() { await this.ctx.storage.deleteAll(); }
}

const chairId = 'f342e742-3e94-45b9-8d30-f12aa145a021';
const chair = {id:chairId, status:'approved', title:'Wood Veneer Chair', category:'Furniture',
  colors:['Natural wood'], visibleFeatures:['Curved backrest'], condition:'Demonstration only',
  description:'Example showroom listing. Not for sale.', price:4499, currency:'INR',
  material:'Wood veneer', dimensions:null, draftSource:'sample', approvedAt:'2026-12-04T12:00:00.000Z'};
function publicListing(l) {
  const {id,title,category,colors,visibleFeatures,condition,description,price,currency,material,dimensions,draftSource,approvedAt} = l;
  return {id,title,category,colors,visibleFeatures,condition,description,price,currency,material,dimensions,draftSource,approvedAt,photoUrl:'/photos/'+id};
}
const slot = (env,id) => env.SHOWROOM.get(env.SHOWROOM.idFromName(id));

export default { async fetch(req, env) {
  try {
    const url = new URL(req.url), path = url.pathname, method = req.method;
    const sampleMode = env.ENABLE_REAL_GEMINI !== 'true' || !env.GEMINI_API_KEY;
    const mode = sampleMode ? 'sample' : 'gemini';
    const limit = async (kind, client, total) => {
      const u = sha(req.headers.get('cf-connecting-ip') || 'local').toString('hex').slice(0,24);
      if (!await slot(env,'quota').allow(kind,u,client,total)) fail(429,'The public demo limit has been reached. Please try later.', {code:'rate_limited'});
    };
    if (method === 'GET' && (path === '/api/config' || path === '/api/voice-config')) return json({mode});
    if (method === 'POST' && path === '/api/drafts') {
      const photo = await body(req, 1536 * 1024);
      const type = detectImage(photo);
      if (!type) fail(415, 'Use a JPEG, PNG, or WebP photo.');
      await limit('draft', sampleMode ? 30 : 4, sampleMode ? 300 : 15);
      const id = randomUUID(), editToken = randomBytes(24).toString('base64url');
      const drafter = createDrafter({sampleMode, apiKey:env.GEMINI_API_KEY, model:env.GEMINI_MODEL, log:silent});
      const result = await drafter.draft(photo, type.mime);
      await slot(env,id).save({id,status:'draft',photoExt:type.ext,draftSource:result.mode,
        editTokenHash:sha(editToken).toString('hex')}, photo);
      return json({id,editToken,...result},201);
    }
    const listingPath = path.match(/^\/(api\/listings|photos)\/([a-f0-9-]{36})(?:\/(approve|voice-session))?$/);
    if (listingPath) {
      const [, family, id, action] = listingPath;
      const db = slot(env,id);
      if (family === 'api/listings' && action === 'approve' && method === 'POST') {
        if (!req.headers.get('content-type')?.startsWith('application/json')) fail(415,'Expected JSON.');
        const v = validateApproval(await jsonBody(req,32768));
        if (!v.ok) fail(422,'Some fields need attention.',{errors:v.errors});
        if (id === chairId) fail(403,'The starter listing cannot be edited.');
        const result = await db.approve(sha(req.headers.get('x-edit-token') || '').toString('hex'), v.listing);
        if (result.status !== 200) fail(result.status,{403:'Only the device that created the draft can approve it.',404:'Draft not found.',409:'This draft is already approved.'}[result.status]);
        return json(publicListing(result.listing));
      }
      const l = id === chairId ? chair : await db.get();
      if (!l || l.status !== 'approved') fail(404,'Listing not found.');
      if (method === 'GET' && family === 'api/listings' && !action) return json(publicListing(l));
      if (method === 'GET' && family === 'photos' && !action) {
        if (id === chairId) return staticAsset(req,env,'/sample-chair.jpg');
        return new Response(await db.photo(), {headers:{...headers,'content-type':mimeForExt(l.photoExt),'cache-control':'no-store'}});
      }
      if (method === 'POST' && family === 'api/listings' && action === 'voice-session') {
        const input = await jsonBody(req,1024);
        if (!['en','hi'].includes(input?.lang)) fail(400,'Choose English or Hindi.',{code:'bad_lang'});
        await limit('voice',sampleMode ? 60 : 6,sampleMode ? 600 : 20);
        const voice = createVoice({sampleMode,apiKey:env.GEMINI_API_KEY,model:env.GEMINI_LIVE_MODEL, log:silent});
        return json(await voice.startSession(l,input.lang));
      }
    }
    if (path.startsWith('/api/') || path.startsWith('/photos/')) fail(404,'Not found.');
    if (method === 'GET' || method === 'HEAD') return staticAsset(req,env,path === '/' ? '/index.html' : path);
    fail(405,'Method not allowed.');
  } catch (caught) {
    if (caught instanceof VoiceError) return json({error:'Voice is unavailable right now. Try again in a moment.',code:caught.code},caught.status || 500);
    if (caught?.status && caught?.error) {
      const {status,...message} = caught;
      return json(message,status);
    }
    return json({error:'Something went wrong.'},500);
  }
}};
async function staticAsset(req,env,path) {
  const url = new URL(req.url);
  url.pathname = path;
  const upstream = await env.ASSETS.fetch(new Request(url,{method:req.method}));
  const out = new Response(upstream.body,upstream);
  for (const [key,value] of Object.entries(headers)) out.headers.set(key,value);
  return out;
}
