import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  MAX_CALL_MS,
  MESSAGES,
  base64ToFloat32,
  createVoiceCall,
  pcm16ToBase64,
  toPcm16,
} from '../public/voice-client.js';

const tick = () => new Promise((r) => setImmediate(r));

class FakeSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closed = false;
  }
  send(s) { this.sent.push(JSON.parse(s)); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  async receive(obj, asBlob = false) {
    const text = JSON.stringify(obj);
    await this.onmessage?.({ data: asBlob ? new Blob([text]) : text });
  }
  drop() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
}

function harness({ session = { mode: 'gemini', token: 'auth_tokens/ek/1+2', wsUrl: 'wss://live.test/ws', model: 'live-test' }, fetchImpl, gum, lang = 'en' } = {}) {
  const h = {
    states: [], captions: [], requests: [], sockets: [], tracks: [], frames: null,
    player: { played: [], flushed: 0, closed: false },
    capture: { stopped: false },
    speech: null, timers: [],
  };
  const track = () => { const t = { stopped: false, stop() { t.stopped = true; } }; h.tracks.push(t); return t; };
  const deps = {
    fetch: fetchImpl ?? (async (url, init) => {
      h.requests.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => session };
    }),
    getUserMedia: gum === null ? null : gum ?? (async () => { const t = track(); return { getTracks: () => [t] }; }),
    openSocket: (url) => { const s = new FakeSocket(url); h.sockets.push(s); return s; },
    createPlayer: () => ({
      play: (b) => h.player.played.push(b),
      flush: () => h.player.flushed++,
      close: () => { h.player.closed = true; },
    }),
    startCapture: async (stream, onFrame) => { h.frames = onFrame; return { stop: () => { h.capture.stopped = true; } }; },
    speak: (text, l) => {
      let resolve;
      h.speech = { text, lang: l, cancelled: false, done: new Promise((r) => (resolve = r)) };
      h.speech.finish = resolve;
      return { done: h.speech.done, cancel: () => { h.speech.cancelled = true; } };
    },
    setTimeout: (fn, ms) => { h.timers.push({ fn, ms }); return h.timers.length; },
    clearTimeout: () => {},
  };
  h.call = createVoiceCall({
    listingId: 'abc-123',
    lang,
    deps,
    onState: (s, code) => h.states.push(code ? `${s}:${code}` : s),
    onCaption: (c) => h.captions.push(c),
  });
  h.track = track;
  return h;
}

describe('live call over the constrained socket (mocked transport)', () => {
  test('English: consent first, then token, setup, audio both ways, hang-up releases everything', async () => {
    const h = harness();
    await h.call.start();
    assert.deepEqual(h.states, ['requesting-mic', 'connecting']);
    assert.deepEqual(h.requests, [{ url: '/api/listings/abc-123/voice-session', body: { lang: 'en' } }]);

    const ws = h.sockets[0];
    assert.equal(ws.url, 'wss://live.test/ws?access_token=auth_tokens%2Fek%2F1%2B2');
    ws.open();
    assert.deepEqual(ws.sent, [{ setup: { model: 'models/live-test' } }]);
    assert.equal(h.frames, null, 'mic audio is not sent before setupComplete');

    await ws.receive({ setupComplete: {} });
    assert.deepEqual(h.states.at(-1), 'live');
    assert.equal(h.timers[0].ms, MAX_CALL_MS);

    h.frames('AAAA');
    assert.deepEqual(ws.sent.at(-1), { realtimeInput: { audio: { data: 'AAAA', mimeType: 'audio/pcm;rate=16000' } } });

    await ws.receive({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'QUJD' } }] } } });
    await ws.receive({ serverContent: { outputTranscription: { text: 'The price is ' } } }, true);
    await ws.receive({ serverContent: { outputTranscription: { text: '18.50 USD.' }, turnComplete: true } });
    assert.deepEqual(h.player.played, ['QUJD']);
    assert.deepEqual(h.captions, ['The price is ', 'The price is 18.50 USD.']);

    await ws.receive({ serverContent: { interrupted: true } });
    assert.equal(h.player.flushed, 1, 'barge-in stops playback');

    h.call.hangUp();
    assert.equal(h.states.at(-1), 'ended');
    assert.ok(h.tracks.every((t) => t.stopped), 'mic released');
    assert.ok(ws.closed && h.capture.stopped && h.player.closed);

    ws.drop(); // a late close event must not turn into an error
    h.frames('BBBB');
    assert.equal(h.states.at(-1), 'ended');
    assert.equal(ws.sent.filter((m) => m.realtimeInput).length, 1, 'nothing is sent after hang-up');
  });

  test('Hindi: requests a Hindi session', async () => {
    const h = harness({ lang: 'hi' });
    await h.call.start();
    assert.deepEqual(h.requests[0].body, { lang: 'hi' });
  });

  test('connection fails before setup → connect_failed; drops mid-call → connection_lost', async () => {
    const a = harness();
    await a.call.start();
    a.sockets[0].drop();
    assert.equal(a.states.at(-1), 'error:connect_failed');
    assert.ok(a.tracks.every((t) => t.stopped) && a.player.closed);

    const b = harness();
    await b.call.start();
    b.sockets[0].open();
    await b.sockets[0].receive({ setupComplete: {} });
    b.sockets[0].drop();
    assert.equal(b.states.at(-1), 'error:connection_lost');
    assert.ok(b.tracks.every((t) => t.stopped) && b.capture.stopped);
  });

  test('call ends at the 5-minute limit', async () => {
    const h = harness();
    await h.call.start();
    h.sockets[0].open();
    await h.sockets[0].receive({ setupComplete: {} });
    h.timers[0].fn();
    assert.equal(h.states.at(-1), 'ended:time_limit');
    assert.ok(h.sockets[0].closed);
  });

  test('hang-up while the consent prompt is open: mic released when granted, no token requested', async () => {
    let grant;
    const h = harness({ gum: () => new Promise((r) => (grant = r)) });
    const p = h.call.start();
    h.call.hangUp();
    const t = h.track();
    grant({ getTracks: () => [t] });
    await p;
    assert.equal(t.stopped, true);
    assert.equal(h.requests.length, 0);
    assert.deepEqual(h.states, ['requesting-mic', 'ended']);
  });
});

describe('mic errors (no network call is made)', () => {
  for (const [name, code] of [
    ['NotAllowedError', 'mic_denied'],
    ['SecurityError', 'mic_denied'],
    ['NotFoundError', 'no_mic'],
    ['NotReadableError', 'mic_busy'],
  ]) {
    test(`${name} → ${code}`, async () => {
      const h = harness({ gum: async () => { throw Object.assign(new Error('x'), { name }); } });
      await h.call.start();
      assert.equal(h.states.at(-1), `error:${code}`);
      assert.equal(h.requests.length, 0);
      assert.equal(h.player.closed, true);
    });
  }

  test('no getUserMedia → unsupported', async () => {
    const h = harness({ gum: null });
    await h.call.start();
    assert.deepEqual(h.states, ['error:unsupported']);
  });
});

describe('network errors from the voice-session request', () => {
  const cases = [
    ['fetch throws (offline)', async () => { throw new TypeError('Failed to fetch'); }, 'network'],
    ['429', async () => ({ ok: false, status: 429 }), 'rate_limited'],
    ['404', async () => ({ ok: false, status: 404 }), 'not_found'],
    ['502', async () => ({ ok: false, status: 502 }), 'token_failed'],
  ];
  for (const [label, fetchImpl, code] of cases) {
    test(`${label} → ${code}, mic released`, async () => {
      const h = harness({ fetchImpl });
      await h.call.start();
      assert.equal(h.states.at(-1), `error:${code}`);
      assert.ok(h.tracks.length === 1 && h.tracks[0].stopped);
      assert.equal(h.sockets.length, 0);
    });
  }
});

describe('sample mode (no Gemini)', () => {
  const script = 'Sample mode. This is a fixed answer, not AI. The price is 18.50 USD.';

  test('checks consent, releases the mic at once, speaks the labeled script, never opens a socket', async () => {
    const h = harness({ session: { mode: 'sample', lang: 'hi', sampleScript: script }, lang: 'hi' });
    await h.call.start();
    assert.deepEqual(h.states, ['requesting-mic', 'connecting', 'sample']);
    assert.ok(h.tracks[0].stopped, 'sample mode never listens');
    assert.deepEqual([h.speech.text, h.speech.lang], [script, 'hi']);
    assert.deepEqual(h.captions, [script]);
    assert.equal(h.sockets.length, 0);
    h.speech.finish();
    await tick();
    assert.equal(h.states.at(-1), 'ended');
  });

  test('hang-up cancels the sample speech', async () => {
    const h = harness({ session: { mode: 'sample', sampleScript: script } });
    await h.call.start();
    h.call.hangUp();
    assert.equal(h.speech.cancelled, true);
    assert.equal(h.states.at(-1), 'ended');
  });
});

describe('messages and audio helpers', () => {
  test('every state and error has an English and a Hindi message', () => {
    const en = Object.keys(MESSAGES.en).sort();
    assert.deepEqual(Object.keys(MESSAGES.hi).sort(), en);
    for (const k of en) {
      assert.ok(MESSAGES.en[k] && MESSAGES.hi[k], k);
      assert.match(MESSAGES.hi[k], /[\u0900-\u097F]/, `Hindi text for ${k} should be Devanagari`);
    }
  });

  test('48 kHz float → 16 kHz PCM16, clipped, and base64 round-trips', () => {
    const f = new Float32Array(4800).fill(0.5);
    f[0] = f[1] = f[2] = 2; // over-range samples are clipped
    const pcm = toPcm16(f, 48_000);
    assert.equal(pcm.length, 1600);
    assert.equal(pcm[0], 0x7fff);
    assert.equal(pcm[1], Math.trunc(0.5 * 0x7fff));
    const back = base64ToFloat32(pcm16ToBase64(Int16Array.from([0, 16384, -32768])));
    assert.deepEqual(Array.from(back), [0, 0.5, -1]);
  });
});
