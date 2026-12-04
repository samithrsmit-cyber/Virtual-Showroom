import { MESSAGES, createVoiceCall } from './voice-client.js';
import { browserDeps } from './voice-audio.js';

const $ = (id) => document.getElementById(id);
let call = null;

function setBusy(busy) {
  $('voice-en').hidden = busy;
  $('voice-hi').hidden = busy;
  $('voice-hangup').hidden = !busy;
}

function startCall(listingId, lang) {
  if (call && !['ended', 'error'].includes(call.state)) return;
  const status = $('voice-status');
  const caption = $('voice-caption');
  status.lang = lang;
  caption.lang = lang;
  caption.textContent = '';
  setBusy(true);
  call = createVoiceCall({
    listingId,
    lang,
    deps: browserDeps(),
    onState(state, code) {
      status.textContent = MESSAGES[lang][code ?? state] ?? '';
      status.dataset.state = state;
      if (state === 'ended' || state === 'error') setBusy(false);
    },
    onCaption(text) {
      caption.textContent = text;
    },
  });
  call.start();
}

document.addEventListener('listing:loaded', async ({ detail: listing }) => {
  let mode = 'sample';
  try {
    mode = (await (await fetch('/api/voice-config')).json()).mode;
  } catch {
    /* fall back to showing the sample label */
  }
  $('voice-sample').hidden = mode !== 'sample';
  $('voice-en').addEventListener('click', () => startCall(listing.id, 'en'));
  $('voice-hi').addEventListener('click', () => startCall(listing.id, 'hi'));
  $('voice-hangup').addEventListener('click', () => call?.hangUp());
  window.addEventListener('pagehide', () => call?.hangUp());
  $('voice').hidden = false;
});
