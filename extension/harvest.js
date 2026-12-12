// Reads a signed-in page (X, LinkedIn, any web page) in a window of its own, or in a background tab where there are
// no windows to create (Safari on iPhone and iPad). The Chrome service worker calls it; in Safari the paper tab does,
// since that is where the engine runs there.
import { harvestTimeline, harvestHeadlines, LOGGED_OUT, LOGIN_COOKIE } from './sources.js';

const waitForLoad = (tabId) => new Promise((resolve) => {
  const done = () => { chrome.tabs.onUpdated.removeListener(on); clearTimeout(t); resolve(); };
  const on = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
  const t = setTimeout(done, 30000);
  chrome.tabs.onUpdated.addListener(on);
  chrome.tabs.get(tabId).then((t) => t.status === 'complete' && done(), done);
});

const signedOut = (feed) => new Error(`Not signed in to ${feed.name} in this browser. Open ${new URL(feed.url).host} here, sign in, then write the paper again.`);

// Safari's executeScript does not wait for a returned promise, so harvestTimeline also leaves its result on the
// page, and it is collected from there when the call came back empty.
async function runInTab(tabId, injection) {
  const [first] = await chrome.scripting.executeScript({ target: { tabId }, ...injection });
  if (first?.result) return first.result;
  for (let waited = 0; waited < 600_000; waited += 1000) {
    await new Promise((res) => setTimeout(res, 1000));
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: () => ('__morningPaperHarvest' in globalThis ? globalThis.__morningPaperHarvest : 'absent') });
    if (r?.result === 'absent') return null;
    if (r?.result) return r.result;
  }
  return null;
}

export async function harvestTab(feed) {
  const cookie = LOGIN_COOKIE[feed.kind];
  if (cookie && chrome.cookies && !(await chrome.cookies.get(cookie))) throw signedOut(feed);
  // An unfocused window rather than a background tab: Chrome throttles timers and pauses rendering in hidden
  // tabs, and infinite scroll stalls there.
  // Several feeds are read at once, each in its own window. Chrome stops rendering a window that is wholly covered,
  // so each sits a step down and to the right of the last and keeps a strip of itself in view.
  // Safari on iPhone and iPad has no windows to create; there a background tab loads, scrolls and runs timers.
  const slot = [0, 1, 2, 3, 4, 5].find((k) => !slots.has(k)) ?? 0;
  slots.add(slot);
  let win, tabId;
  try {
    if (chrome.windows?.create) {
      win = await chrome.windows.create({ url: feed.url, focused: false, type: 'popup', width: 760, height: 1100, top: 40 + slot * 48, left: 40 + slot * 96 });
      tabId = win.tabs[0].id;
    } else {
      tabId = (await chrome.tabs.create({ url: feed.url, active: false })).id;
    }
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
    const out = await runInTab(tabId,
      feed.kind === 'web'
        ? { func: harvestHeadlines }
        : { func: harvestTimeline, args: [feed.kind, feed.windowHours || 24, feed.maxScrolls || 25] },
    );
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
    else if (tabId) chrome.tabs.remove(tabId).catch(() => {});
  }
}
const slots = new Set();
