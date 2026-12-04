// Browser-only adapters for voice-client.js: mic capture, audio playback, sample speech.
import { OUTPUT_RATE, base64ToFloat32, pcm16ToBase64, toPcm16 } from './voice-client.js';

const FRAME_MS = 100;

export async function startCapture(stream, onFrame) {
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule('/pcm-worklet.js');
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'pcm-capture');
  const mute = ctx.createGain();
  mute.gain.value = 0; // keep the graph running without echoing the mic to the speaker
  source.connect(node).connect(mute).connect(ctx.destination);

  const perFrame = Math.round((ctx.sampleRate * FRAME_MS) / 1000);
  let buf = new Float32Array(perFrame);
  let n = 0;
  node.port.onmessage = ({ data }) => {
    for (let i = 0; i < data.length; i++) {
      buf[n++] = data[i];
      if (n === perFrame) {
        onFrame(pcm16ToBase64(toPcm16(buf, ctx.sampleRate)));
        buf = new Float32Array(perFrame);
        n = 0;
      }
    }
  };
  return {
    stop() {
      node.port.onmessage = null;
      source.disconnect();
      node.disconnect();
      ctx.close();
    },
  };
}

export function createPlayer() {
  const ctx = new AudioContext({ sampleRate: OUTPUT_RATE });
  ctx.resume?.();
  let nextAt = 0;
  const playing = new Set();
  return {
    play(b64) {
      const samples = base64ToFloat32(b64);
      if (!samples.length) return;
      const buffer = ctx.createBuffer(1, samples.length, OUTPUT_RATE);
      buffer.copyToChannel(samples, 0);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      nextAt = Math.max(nextAt, ctx.currentTime + 0.05);
      src.start(nextAt);
      nextAt += buffer.duration;
      playing.add(src);
      src.onended = () => playing.delete(src);
    },
    flush() {
      for (const src of playing) {
        try { src.stop(); } catch {}
      }
      playing.clear();
      nextAt = 0;
    },
    close() {
      this.flush();
      ctx.close();
    },
  };
}

const VOICE_LANG = { en: 'en-IN', hi: 'hi-IN' };

export function speak(text, lang) {
  const synth = globalThis.speechSynthesis;
  if (!synth) return { done: Promise.resolve(), cancel() {} }; // caption still shows the text
  const u = new SpeechSynthesisUtterance(text);
  u.lang = VOICE_LANG[lang] ?? 'en-IN';
  const done = new Promise((resolve) => {
    u.onend = resolve;
    u.onerror = resolve;
  });
  synth.cancel();
  synth.speak(u);
  return { done, cancel: () => synth.cancel() };
}

export function browserDeps() {
  const md = globalThis.navigator?.mediaDevices;
  return {
    fetch: (...a) => fetch(...a),
    getUserMedia: md?.getUserMedia ? (c) => md.getUserMedia(c) : null,
    openSocket: (url) => new WebSocket(url),
    createPlayer,
    startCapture,
    speak,
    setTimeout: (...a) => setTimeout(...a),
    clearTimeout: (t) => clearTimeout(t),
  };
}
