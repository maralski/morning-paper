// Schedules editions, owns the harvest windows, and relays progress to chrome.storage so every open paper tab
// sees it. The engine itself runs in the offscreen document.
import { harvestTimeline, harvestHeadlines, LOGGED_OUT, LOGIN_COOKIE } from './sources.js';

const DEFAULTS = {
  key: '',
  time: '07:00',
  windowHours: 24,
  interests: '',
  feeds: [
    // Off until the user turns them on: reading them opens their signed-in timelines and sends what is there to SubQ.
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
  if (tab) { await chrome.tabs.update(tab.id, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); }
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

async function startRun(reason) {
  const { run } = await chrome.storage.local.get('run');
  if (run?.state === 'running' && Date.now() - (run.updatedAt || 0) < STALE_MS) return { ok: false, busy: true };
  // Nothing runs on its own until the user has written a paper by hand, so the first read of their feeds is theirs.
  if (reason === 'manual') await chrome.storage.local.set({ manualRun: true });
  else if (!(await chrome.storage.local.get('manualRun')).manualRun) return { ok: false };
  const settings = await getSettings();
  if (!settings.key) { await setRun({ state: 'error', error: 'Add your SubQ API key in Settings first.' }); return { ok: false }; }
  await (runWrites = runWrites.then(() => chrome.storage.local.set({ run: { state: 'running', reason, startedAt: Date.now(), updatedAt: Date.now(), phase: 'starting' } })));
  await ensureOffscreen();
  const { key, feeds, interests, windowHours } = settings;
  for (let i = 0; i < 10; i++) {
    const r = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'start', settings: { key, feeds, interests, windowHours } }).catch(() => null);
    if (r) return r;
    await new Promise((res) => setTimeout(res, 300));
  }
  await setRun({ state: 'error', error: 'The paper engine did not start. Reload the extension and try again.' });
  return { ok: false };
}

// ---- Harvesting a signed-in page in a window of its own ----

const waitForLoad = (tabId) => new Promise((resolve) => {
  const done = () => { chrome.tabs.onUpdated.removeListener(on); clearTimeout(t); resolve(); };
  const on = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
  const t = setTimeout(done, 30000);
  chrome.tabs.onUpdated.addListener(on);
  chrome.tabs.get(tabId).then((t) => t.status === 'complete' && done(), done);
});

const signedOut = (feed) => new Error(`Not signed in to ${feed.name} in this Chrome profile. Open ${new URL(feed.url).host} in this profile, sign in, then write the paper again.`);

async function harvestTab(feed) {
  const cookie = LOGIN_COOKIE[feed.kind];
  if (cookie && !(await chrome.cookies.get(cookie))) throw signedOut(feed);
  // An unfocused window rather than a background tab: Chrome throttles timers and pauses rendering in hidden
  // tabs, and infinite scroll stalls there.
  // Several feeds are read at once, each in its own window. Chrome stops rendering a window that is wholly covered,
  // so each sits a step down and to the right of the last and keeps a strip of itself in view.
  const slot = [0, 1, 2, 3, 4, 5].find((k) => !slots.has(k)) ?? 0;
  slots.add(slot);
  let win;
  try {
    win = await chrome.windows.create({ url: feed.url, focused: false, type: 'popup', width: 760, height: 1100, top: 40 + slot * 48, left: 40 + slot * 96 });
    const tabId = win.tabs[0].id;
    await waitForLoad(tabId);
    let tab = await chrome.tabs.get(tabId);
    // LinkedIn sometimes answers a fresh visit to /feed/ with its /404/ page; its home page leads to the feed.
    if (feed.kind === 'linkedin' && new URL(tab.url).pathname.startsWith('/404')) {
      await chrome.tabs.update(tabId, { url: 'https://www.linkedin.com/' });
      await waitForLoad(tabId);
      tab = await chrome.tabs.get(tabId);
    }
    const markers = LOGGED_OUT[feed.kind] || [];
    if (markers.some((re) => re.test(new URL(tab.url).pathname))) throw signedOut(feed);
    const [res] = await chrome.scripting.executeScript(
      feed.kind === 'web'
        ? { target: { tabId }, func: harvestHeadlines }
        : { target: { tabId }, func: harvestTimeline, args: [feed.kind, feed.windowHours || 24, feed.maxScrolls || 25] },
    );
    const out = res?.result;
    if (!out) throw new Error(`Could not read ${feed.name}: the page did not answer.`);
    if (markers.some((re) => re.test(new URL(out.finalUrl).pathname)) || out.diag?.loginButton) throw signedOut(feed);
    if (!out.posts.length) {
      const d = out.diag;
      const seen = !d ? '' : d.kind === 'linkedin'
        ? ` (page ${d.path}, "${d.title}", ${d.urns} post ids, ${d.cards} update cards, ${d.listitems} list items, ${d.activities} activity links, ${d.textChars} characters of text, page ${d.scrollHeight} px tall, window ${d.visibility})`
        : ` (page ${d.path}, "${d.title}", ${d.tweets} posts and ${d.articles} articles in the page, ${d.cells} timeline cells, ${d.blocks} post blocks, window ${d.visibility})`;
      throw new Error(`${feed.name} loaded but no posts were found on the page${seen}. If you are signed in, the site's layout may have changed.`);
    }
    return { posts: out.posts };
  } finally {
    slots.delete(slot);
    if (win) chrome.windows.remove(win.id).catch(() => {});
  }
}
const slots = new Set();

chrome.runtime.onMessage.addListener((m, _sender, reply) => {
  if (m.target === 'offscreen') return;
  if (m.type === 'harvestTab') {
    harvestTab(m.feed).then(reply, (e) => reply({ error: String(e.message || e) }));
    return true;
  }
  if (m.type === 'progress') { setRun({ state: 'running', ...m.p }); return; }
  if (m.type === 'heartbeat') { setRun({}); return; }
  if (m.type === 'finished') {
    setRun({ state: m.error ? 'error' : 'done', error: m.error || null, day: m.day || localDay(), phase: 'done', finishedAt: Date.now() });
    chrome.notifications?.create(`paper-${Date.now()}`, { type: 'basic', iconUrl: 'icon.png', title: m.error ? 'Your morning paper could not be written' : 'Your morning paper is ready', message: m.error || 'Click to read it.' });
    return;
  }
  if (m.type === 'run') { startRun('manual').then(reply, (e) => reply({ ok: false, error: String(e.message || e) })); return true; }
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
async function catchUp() {
  const s = await getSettings();
  if (!s.key) return;
  const [h, m] = s.time.split(':').map(Number);
  const due = new Date();
  due.setHours(h, m, 0, 0);
  if (new Date() < due) return;
  const { run } = await chrome.storage.local.get('run');
  if (run?.state === 'running' && Date.now() - (run.updatedAt || 0) < STALE_MS) return;
  if (run?.day === localDay() && run.state !== 'running') return;
  await startRun('catch-up');
}

chrome.alarms.onAlarm.addListener((a) => (a.name === 'edition' ? startRun('scheduled').finally(schedule) : catchUp()));
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  const { settings } = await chrome.storage.local.get('settings');
  if (!settings) await chrome.storage.local.set({ settings: DEFAULTS });
  // An install updated from an earlier version has been writing papers already.
  if (reason === 'update') await chrome.storage.local.set({ manualRun: true });
  await schedule();
  if (reason === 'install') openPaper();
});
chrome.runtime.onStartup.addListener(() => { schedule(); catchUp(); });
chrome.storage.onChanged.addListener((c) => { if (c.settings && c.settings.oldValue?.time !== c.settings.newValue?.time) schedule(); });
