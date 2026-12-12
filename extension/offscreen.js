// The engine runs here, not in the service worker: a trends read can stream for several minutes, longer than
// Chrome lets a worker sit on one fetch. Tab work goes back to the worker, which has the tabs API.
import { createRunner } from './runner.js';

const send = (m) => chrome.runtime.sendMessage(m).catch(() => {});

async function harvestTab(feed) {
  const r = await chrome.runtime.sendMessage({ type: 'harvestTab', feed });
  if (!r || r.error) throw new Error(r?.error || 'The harvest tab did not answer.');
  return r;
}

const start = createRunner({ send, harvestTab });
chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m.target === 'offscreen' && m.type === 'start') reply(start(m.settings));
});
send({ type: 'offscreen-ready' });
