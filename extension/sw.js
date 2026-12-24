// Schedules editions and relays progress to chrome.storage so every open paper tab sees it. In Chrome the engine
// runs in the offscreen document and this worker owns the harvest windows. Safari has no offscreen documents, and on
// iPhone it unloads this background page about a minute after it wakes, even mid-fetch, so there a paper tab hosts
// the engine and does its own harvesting; this page only decides when a run starts and records its progress.
import { harvestTab } from './harvest.js';
import { writerOf, modelOf, setupProblem, writerProblem } from './writers.js';
import { PORT, direct, relay } from './harness.js';

const DEFAULTS = {
  key: '',
  time: '07:00',
  windowHours: 24,
  interests: '',
  feeds: [
    // Off until the user turns them on: reading them opens their signed-in timelines and sends what is there to the writer they chose.
    { id: 'x', name: 'X', kind: 'x', url: 'https://x.com/home', enabled: false },
    { id: 'linkedin', name: 'LinkedIn', kind: 'linkedin', url: 'https://www.linkedin.com/feed/', enabled: false },
    { id: 'hn', name: 'Hacker News', kind: 'rss', url: 'https://hnrss.org/frontpage', enabled: true },
  ],
};
const STALE_MS = 90_000;

const getSettings = async () => ({ ...DEFAULTS, ...(await chrome.storage.local.get('settings')).settings });
// Progress messages arrive close together; each write reads the last one, so they run one at a time.
let runWrites = Promise.resolve();
const setRun = (patch) => (runWrites = runWrites.then(() => chrome.storage.local.get('run')).then(({ run }) => chrome.storage.local.set({ run: { ...run, ...patch, updatedAt: Date.now() } })).catch(() => {}));
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function openPaper() {
  const url = chrome.runtime.getURL('paper.html');
  const [tab] = await chrome.tabs.query({ url });
  if (tab) { await chrome.tabs.update(tab.id, { active: true }); await chrome.windows?.update(tab.windowId, { focused: true }).catch(() => {}); }
  else await chrome.tabs.create({ url });
}

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['DOM_PARSER'],
    justification: 'Parses the HTML of the articles your feeds link to with DOMParser, to read their title and text for the paper.',
  });
}

// The checks before a run take a second or two, so a second click or an alarm in that time is turned away here.
let starting = false;
async function startRun(reason, inPage = false) {
  if (starting) return { ok: false, busy: true };
  starting = true;
  try { return await begin(reason, inPage); } finally { starting = false; }
}
// `inPage` says a paper tab asked and can host the run itself.
async function begin(reason, inPage) {
  const { run } = await chrome.storage.local.get('run');
  if (run?.state === 'running' && Date.now() - (run.updatedAt || 0) < STALE_MS) return { ok: false, busy: true };
  // Nothing runs on its own until the user has written a paper by hand, so the first read of their feeds is theirs.
  if (reason === 'manual') await chrome.storage.local.set({ manualRun: true });
  else if (!(await chrome.storage.local.get('manualRun')).manualRun) return { ok: false };
  const settings = await getSettings();
  // Asked before the feeds are read, so a helper that is missing or signed out is said at once, not minutes later.
  const problem = await writerProblem(settings, direct);
  if (problem) { await setRun({ state: 'error', error: problem }); return { ok: false }; }
  if (!chrome.offscreen && !inPage) {
    const url = chrome.runtime.getURL(`paper.html#print=${reason}`);
    const [tab] = await chrome.tabs.query({ url: chrome.runtime.getURL('paper.html') });
    await (tab ? chrome.tabs.update(tab.id, { url }) : chrome.tabs.create({ url, active: false }));
    return { ok: true };
  }
  await (runWrites = runWrites.then(() => chrome.storage.local.set({ run: { state: 'running', reason, startedAt: Date.now(), updatedAt: Date.now(), phase: 'starting' } })));
  const { key, feeds, interests, windowHours } = settings;
  const job = { key, writer: writerOf(settings), model: modelOf(settings), feeds, interests, windowHours };
  if (!chrome.offscreen) return { ok: true, host: 'page', settings: job };
  await ensureOffscreen();
  for (let i = 0; i < 10; i++) {
    const r = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'start', settings: job }).catch(() => null);
    if (r) return r;
    await new Promise((res) => setTimeout(res, 300));
  }
  await setRun({ state: 'error', error: 'The paper engine did not start. Reload the extension and try again.' });
  return { ok: false };
}

// What the engine reports, from the offscreen document or a paper tab.
function onEngine(m) {
  if (m.type === 'progress') setRun({ state: 'running', ...m.p });
  else if (m.type === 'heartbeat') setRun({});
  else if (m.type === 'finished') {
    setRun({ state: m.error ? 'error' : 'done', error: m.error || null, day: m.day || localDay(), phase: 'done', finishedAt: Date.now() });
    chrome.notifications?.create(`paper-${Date.now()}`, { type: 'basic', iconUrl: 'icon.png', title: m.error ? 'Your morning paper could not be written' : 'Your morning paper is ready', message: m.error || 'Click to read it.' });
  }
}

chrome.runtime.onMessage.addListener((m, _sender, reply) => {
  if (m.target === 'offscreen') return;
  if (m.type === 'harvestTab') {
    harvestTab(m.feed).then(reply, (e) => reply({ error: String(e.message || e) }));
    return true;
  }
  if (m.type === 'run') {
    const r = m.reason === 'catch-up' ? catchUp(true) : startRun(m.reason === 'scheduled' ? 'scheduled' : 'manual', true);
    r.then((x) => reply(x || { ok: false }), (e) => reply({ ok: false, error: String(e.message || e) }));
    return true;
  }
  onEngine(m);
});

// Only the extension's own pages may reach the helper, not the scripts it runs inside web pages.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PORT) return;
  if (port.sender?.url?.startsWith(chrome.runtime.getURL(''))) relay(port); else port.disconnect();
});

chrome.notifications?.onClicked.addListener(openPaper);
chrome.action.onClicked.addListener(openPaper);

async function schedule() {
  const { time } = await getSettings();
  const [h, m] = time.split(':').map(Number);
  const next = new Date();
  next.setHours(h, m, 0, 0);
  if (next <= new Date()) next.setDate(next.getDate() + 1);
  // A one-off alarm, set again after each run, so the time stays right across daylight-saving changes.
  await chrome.alarms.create('edition', { when: next.getTime() });
  await chrome.alarms.create('catchup', { periodInMinutes: 30 });
}

// Alarms do not fire while Chrome is closed, so on start and every half hour: if today's scheduled time has
// passed and today's run has not finished, make it now. A run that died midway (Chrome quit, the extension
// updated) left state 'running' with no recent update, so it is started again.
async function catchUp(inPage = false) {
  const s = await getSettings();
  if (setupProblem(s)) return;
  const [h, m] = s.time.split(':').map(Number);
  const due = new Date();
  due.setHours(h, m, 0, 0);
  if (new Date() < due) return;
  const { run } = await chrome.storage.local.get('run');
  if (run?.state === 'running' && Date.now() - (run.updatedAt || 0) < STALE_MS) return;
  if (run?.day === localDay() && run.state !== 'running') return;
  return startRun('catch-up', inPage);
}

chrome.alarms.onAlarm.addListener((a) => (a.name === 'edition' ? startRun('scheduled').finally(schedule) : catchUp()));
// Safari on iPhone did not fire onInstalled for the extension in the simulator, so defaults and alarms are set on any
// wake that finds them missing.
const seeded = chrome.storage.local.get('settings').then(({ settings }) => settings || chrome.storage.local.set({ settings: DEFAULTS }));
seeded.then(() => chrome.alarms.get('catchup')).then((a) => a || schedule());
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await seeded;
  // An install updated from an earlier version has been writing papers already.
  if (reason === 'update') await chrome.storage.local.set({ manualRun: true });
  await schedule();
  if (reason === 'install') openPaper();
});
chrome.runtime.onStartup.addListener(() => { schedule(); catchUp(); });
chrome.storage.onChanged.addListener((c) => { if (c.settings && c.settings.oldValue?.time !== c.settings.newValue?.time) schedule(); });
