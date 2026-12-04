// Call controller for "Ask the Showroom". No DOM or audio APIs are touched directly:
// everything comes in through `deps`, so the same code runs in the browser and in tests.

export const MAX_CALL_MS = 5 * 60_000;
export const INPUT_RATE = 16_000;
export const OUTPUT_RATE = 24_000;

export const MESSAGES = {
  en: {
    'requesting-mic': 'Allow microphone access to ask your question.',
    connecting: 'Connecting…',
    live: 'Listening. Ask about this item.',
    sample: 'Sample mode: playing a fixed answer (not AI).',
    ended: 'Call ended.',
    time_limit: 'Call ended after 5 minutes.',
    mic_denied: 'Microphone access was blocked. Allow it in your browser settings to ask by voice.',
    no_mic: 'No microphone was found on this device.',
    mic_busy: 'The microphone is being used by another app. Close it and try again.',
    unsupported: 'This browser does not support voice questions.',
    network: 'Could not reach the showroom. Check your connection and try again.',
    token_failed: 'Voice is unavailable right now. Try again in a moment.',
    rate_limited: 'Too many voice calls. Wait a few minutes and try again.',
    not_found: 'This listing is no longer available.',
    connect_failed: 'Could not connect to the voice service. Try again.',
    connection_lost: 'The connection dropped. Tap to ask again.',
  },
  hi: {
    'requesting-mic': 'सवाल पूछने के लिए माइक्रोफ़ोन की अनुमति दें।',
    connecting: 'जुड़ रहे हैं…',
    live: 'सुन रहे हैं। इस सामान के बारे में पूछें।',
    sample: 'सैंपल मोड: एक तय उत्तर चल रहा है (AI नहीं)।',
    ended: 'कॉल समाप्त।',
    time_limit: '5 मिनट के बाद कॉल समाप्त हो गई।',
    mic_denied: 'माइक्रोफ़ोन की अनुमति नहीं मिली। आवाज़ से पूछने के लिए ब्राउज़र सेटिंग में अनुमति दें।',
    no_mic: 'इस डिवाइस पर कोई माइक्रोफ़ोन नहीं मिला।',
    mic_busy: 'माइक्रोफ़ोन किसी दूसरे ऐप में इस्तेमाल हो रहा है। उसे बंद करके फिर कोशिश करें।',
    unsupported: 'यह ब्राउज़र आवाज़ से सवाल पूछने की सुविधा नहीं देता।',
    network: 'शोरूम से संपर्क नहीं हो सका। इंटरनेट जाँचें और फिर कोशिश करें।',
    token_failed: 'अभी आवाज़ सेवा उपलब्ध नहीं है। थोड़ी देर बाद कोशिश करें।',
    rate_limited: 'बहुत ज़्यादा कॉल हो गईं। कुछ मिनट रुककर फिर कोशिश करें।',
    not_found: 'यह लिस्टिंग अब उपलब्ध नहीं है।',
    connect_failed: 'आवाज़ सेवा से जुड़ नहीं सके। फिर कोशिश करें।',
    connection_lost: 'कनेक्शन टूट गया। फिर से पूछने के लिए टैप करें।',
  },
};

export function micErrorCode(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'mic_denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'no_mic';
    case 'NotReadableError':
    case 'AbortError':
      return 'mic_busy';
    default:
      return 'mic_busy';
  }
}

// Float32 mic samples at `inRate` -> 16 kHz little-endian PCM16 (simple averaging decimation).
export function toPcm16(float32, inRate, outRate = INPUT_RATE) {
  const ratio = inRate / outRate;
  const outLen = Math.floor(float32.length / ratio);
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += float32[j];
    const s = Math.max(-1, Math.min(1, sum / (end - start)));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function pcm16ToBase64(int16) {
  return bytesToBase64(new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength));
}

// Base64 PCM16 (little-endian) -> Float32 samples for playback.
export function base64ToFloat32(b64) {
  const bin = atob(b64);
  const n = bin.length >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
    if (v >= 0x8000) v -= 0x10000;
    out[i] = v / 0x8000;
  }
  return out;
}

async function messageText(data) {
  if (typeof data === 'string') return data;
  return new Response(data).text(); // Blob or ArrayBuffer
}

/**
 * deps: {
 *   fetch, getUserMedia(constraints) -> MediaStream,
 *   openSocket(url) -> WebSocket-like, createPlayer() -> { play(b64), flush(), close() },
 *   startCapture(stream, onFrameBase64) -> Promise<{ stop() }>,
 *   speak(text, lang) -> { done: Promise, cancel() },
 *   setTimeout, clearTimeout
 * }
 * onState(state, code?) where state is requesting-mic | connecting | live | sample | ended | error
 */
export function createVoiceCall({ listingId, lang, deps, onState = () => {}, onCaption = () => {} }) {
  let state = 'idle';
  let stream, socket, player, capture, speech, timer;
  let caption = '';
  let finished = false;

  const set = (s, code) => {
    state = s;
    onState(s, code);
  };

  function cleanup() {
    if (timer) deps.clearTimeout(timer);
    timer = null;
    try { capture?.stop(); } catch {}
    stream?.getTracks?.().forEach((t) => t.stop());
    try { speech?.cancel(); } catch {}
    try { player?.close(); } catch {}
    if (socket && socket.readyState <= 1) {
      try { socket.close(1000, 'hang up'); } catch {}
    }
    capture = stream = speech = player = socket = null;
  }

  function finish(s, code) {
    if (finished) return;
    finished = true;
    cleanup();
    set(s, code);
  }

  async function requestSession() {
    let res;
    try {
      res = await deps.fetch(`/api/listings/${encodeURIComponent(listingId)}/voice-session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lang }),
      });
    } catch {
      throw Object.assign(new Error(), { code: 'network' });
    }
    if (res.status === 429) throw Object.assign(new Error(), { code: 'rate_limited' });
    if (res.status === 404) throw Object.assign(new Error(), { code: 'not_found' });
    if (!res.ok) throw Object.assign(new Error(), { code: 'token_failed' });
    return res.json();
  }

  function runSample(session) {
    // Mic consent was checked; a sample call never listens, so release the mic now.
    stream?.getTracks?.().forEach((t) => t.stop());
    stream = null;
    set('sample');
    onCaption(session.sampleScript);
    speech = deps.speak(session.sampleScript, lang);
    speech.done.then(() => finish('ended'), () => finish('ended'));
  }

  function runLive(session) {
    let ready = false;
    try {
      socket = deps.openSocket(`${session.wsUrl}?access_token=${encodeURIComponent(session.token)}`);
    } catch {
      return finish('error', 'connect_failed');
    }
    socket.onopen = () => socket.send(JSON.stringify({ setup: { model: `models/${session.model}` } }));
    socket.onerror = () => {}; // a close event always follows; handle it there
    socket.onclose = () => finish('error', ready ? 'connection_lost' : 'connect_failed');
    socket.onmessage = async (ev) => {
      let msg;
      try {
        msg = JSON.parse(await messageText(ev.data));
      } catch {
        return;
      }
      if (finished) return;
      if (msg.setupComplete && !ready) {
        ready = true;
        set('live');
        timer = deps.setTimeout(() => finish('ended', 'time_limit'), MAX_CALL_MS);
        try {
          capture = await deps.startCapture(stream, (b64) => {
            if (socket?.readyState === 1) {
              socket.send(JSON.stringify({ realtimeInput: { audio: { data: b64, mimeType: `audio/pcm;rate=${INPUT_RATE}` } } }));
            }
          });
          if (finished) capture.stop();
        } catch {
          finish('error', 'unsupported');
        }
        return;
      }
      const sc = msg.serverContent;
      if (!sc) return;
      if (sc.interrupted) player?.flush();
      for (const part of sc.modelTurn?.parts ?? []) {
        if (part.inlineData?.data) player?.play(part.inlineData.data);
      }
      if (sc.outputTranscription?.text) {
        caption += sc.outputTranscription.text;
        onCaption(caption);
      }
      if (sc.turnComplete) caption = '';
    };
  }

  async function start() {
    if (state !== 'idle') return;
    if (!deps.getUserMedia) return finish('error', 'unsupported');
    set('requesting-mic');
    // Create the player inside the tap so browsers allow audio output.
    try { player = deps.createPlayer(); } catch { player = null; }
    try {
      stream = await deps.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    } catch (err) {
      return finish('error', micErrorCode(err));
    }
    if (finished) return cleanup(); // hung up while the consent prompt was open
    set('connecting');
    let session;
    try {
      session = await requestSession();
    } catch (err) {
      return finish('error', err.code ?? 'token_failed');
    }
    if (finished) return cleanup();
    if (session.mode === 'sample') return runSample(session);
    if (!player) return finish('error', 'unsupported');
    runLive(session);
  }

  function hangUp() {
    finish('ended');
  }

  return { start, hangUp, get state() { return state; } };
}
