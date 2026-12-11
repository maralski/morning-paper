// The engine runs here, not in the service worker: a trends read can stream for several minutes, longer than
// Chrome lets a worker sit on one fetch. Tab work goes back to the worker, which has the tabs API.
import { runEdition } from './engine.js';
import { callSavant } from './savant.js';
import { store } from './store.js';
import { fetchText } from './net.js';

const send = (m) => chrome.runtime.sendMessage(m).catch(() => {});

async function harvestTab(feed) {
  const r = await chrome.runtime.sendMessage({ type: 'harvestTab', feed });
  if (!r || r.error) throw new Error(r?.error || 'The harvest tab did not answer.');
  return r;
}

let running = false;
chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m.target !== 'offscreen') return;
  if (m.type === 'start') {
    if (running) { reply({ ok: false, busy: true }); return; }
    running = true;
    reply({ ok: true });
    const heartbeat = setInterval(() => send({ type: 'heartbeat' }), 20000);
    runEdition({
      ...m.settings,
      deps: { store, fetchText, harvestTab, savant: callSavant, progress: (p) => send({ type: 'progress', p }) },
    })
      .then((e) => send({ type: 'finished', day: e.day, error: e.front.status === 'done' ? null : e.front.error || 'Today\'s paper was not written.' }))
      .catch((e) => send({ type: 'finished', error: String(e.message || e) }))
      .finally(() => { running = false; clearInterval(heartbeat); });
  }
});
send({ type: 'offscreen-ready' });
