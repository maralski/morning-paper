// Runs one edition at a time and reports on it through `send`: the offscreen document hosts it in Chrome, a paper tab
// in Safari, which has no offscreen documents and unloads its background page mid-run on iPhone.
import { runEdition } from './engine.js';
import { callWriter } from './writers.js';
import { store } from './store.js';
import { fetchText } from './net.js';

export function createRunner({ send, harvestTab }) {
  let running = false;
  return function start(settings) {
    if (running) return { ok: false, busy: true };
    running = true;
    const heartbeat = setInterval(() => send({ type: 'heartbeat' }), 20000);
    runEdition({
      ...settings,
      deps: { store, fetchText, harvestTab, savant: callWriter, progress: (p) => send({ type: 'progress', p }) },
    })
      .then((e) => send({ type: 'finished', day: e.day, error: e.front.status === 'done' ? null : e.front.error || 'Today\'s paper was not written.' }))
      .catch((e) => send({ type: 'finished', error: String(e.message || e) }))
      .finally(() => { running = false; clearInterval(heartbeat); });
    return { ok: true };
  };
}
