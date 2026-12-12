// Turning what a feed serves into posts. Everything here is plain string work so it runs the same in the
// extension and in Node tests. The harvest functions at the bottom are injected into signed-in tabs and must
// stay self-contained: chrome.scripting serializes them without their closure.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

export const decodeEntities = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

const unCdata = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');

export function htmlToText(html) {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|svg|template|iframe|head|nav|footer|form|button|select)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/blockquote)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/ *\n[\s]*/g, '\n')
    .trim();
}

const tagValue = (block, names) => {
  for (const n of names) {
    const m = new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)</${n}>`, 'i').exec(block);
    if (m && m[1].trim()) return unCdata(m[1]).trim();
  }
  return '';
};

const atomLink = (block) => {
  const links = [...block.matchAll(/<link\b([^>]*?)\/?>/gi)].map((m) => m[1]);
  const attr = (a, k) => (new RegExp(`${k}\\s*=\\s*["']([^"']*)["']`, 'i').exec(a) || [])[1] || '';
  const alt = links.find((a) => /href/i.test(a) && (!/rel=/i.test(a) || /rel\s*=\s*["']alternate["']/i.test(a)));
  return alt ? decodeEntities(attr(alt, 'href')) : '';
};

const isoOrNull = (s) => {
  if (!s) return null;
  const t = Date.parse(s.trim());
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

// RSS 2.0, RSS 1.0 and Atom. Returns null when the body is not a feed at all, so the caller can say so.
export function parseFeed(xml, feedUrl) {
  const head = xml.slice(0, 2000);
  if (!/<(rss|feed|rdf:RDF)\b/i.test(head) && !/<(rss|feed|rdf:RDF)\b/i.test(xml.slice(0, 20000))) return null;
  const blocks = [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map((m) => m[0]);
  const posts = [];
  for (const b of blocks) {
    const title = htmlToText(tagValue(b, ['title']));
    let url = tagValue(b, ['link']);
    url = url && !url.startsWith('<') ? decodeEntities(htmlToText(url)) : atomLink(b);
    if (!url) url = decodeEntities(tagValue(b, ['guid', 'id']));
    try { url = new URL(url, feedUrl).href; } catch { continue; }
    if (!/^https?:/.test(url)) continue;
    const body = tagValue(b, ['content:encoded', 'content', 'description', 'summary', 'media:description']);
    const bodyHtml = decodeEntities(body).includes('<') ? decodeEntities(body) : body;
    const text = htmlToText(bodyHtml).slice(0, 8000);
    const author = htmlToText(tagValue(b, ['dc:creator', 'name', 'author'])) || '';
    const time = isoOrNull(tagValue(b, ['pubDate', 'published', 'updated', 'dc:date', 'a10:updated']));
    const links = [...new Set([...bodyHtml.matchAll(/href\s*=\s*["'](https?:[^"']+)["']/gi)].map((m) => decodeEntities(m[1])))]
      .filter((l) => l !== url)
      .slice(0, 8);
    posts.push({ id: url, author, time, title, text, url, links });
  }
  return posts;
}

// Readable text of a linked article: og/title, then the <article> or <main> element when there is one.
// The article's title and main text. In the offscreen document the browser's own HTML parser reads the page; where
// there is none (Node, the tests) a regex reading does. The parser leaves out menus, asides and scripts, so its
// text is shorter; only when it finds under half the regex reading's text (text held in divs, not paragraphs) does
// the regex reading win.
export function extractArticle(html, url) {
  const byRegex = articleByRegex(html, url);
  if (typeof DOMParser !== 'function') return byRegex;
  const byDom = articleByDom(html, url);
  return byDom.text.length >= byRegex.text.length / 2 ? byDom : byRegex;
}

function articleByDom(html, url) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const meta = (p) => (doc.querySelector(`meta[property="${p}"], meta[name="${p}"]`)?.getAttribute('content') || '').trim();
  const title = meta('og:title') || doc.title.trim();
  for (const el of doc.querySelectorAll('script, style, noscript, template, svg, nav, header, footer, aside, form, iframe, button')) el.remove();
  const root = doc.querySelector('article') || doc.querySelector('main') || doc.body;
  const blocks = root ? [...root.querySelectorAll('p, h1, h2, h3, h4, li, blockquote, pre')].filter((el) => !el.querySelector('p, li')) : [];
  let text = blocks.map((el) => el.textContent.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 60 || /[.!?]$/.test(l)).join('\n');
  const description = meta('og:description') || meta('description');
  if (text.length < 400 && description) text = `${description}\n${text}`;
  return { url, title, text: text.slice(0, 16000) };
}

function articleByRegex(html, url) {
  const meta = (p) => {
    const m = new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]*content=["']([^"']*)["']`, 'i').exec(html)
      || new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${p}["']`, 'i').exec(html);
    return m ? decodeEntities(m[1]).trim() : '';
  };
  const title = meta('og:title') || htmlToText(tagValue(html, ['title']));
  const pick = /<article\b[\s\S]*<\/article>/i.exec(html) || /<main\b[\s\S]*<\/main>/i.exec(html) || /<body\b[\s\S]*<\/body>/i.exec(html);
  let text = htmlToText(pick ? pick[0] : html);
  const lines = text.split('\n').filter((l) => l.length > 60 || /[.!?]$/.test(l));
  text = lines.join('\n');
  const description = meta('og:description') || meta('description');
  if (text.length < 400 && description) text = `${description}\n${text}`;
  return { url, title, text: text.slice(0, 16000) };
}

// Signed out, x.com/home redirects to the bare landing page, so "/" counts as signed out for X.
export const LOGGED_OUT = {
  x: [/^\/$/, /\/i\/flow\/login/, /\/login/, /\/account\/access/],
  linkedin: [/\/login/, /\/authwall/, /\/checkpoint/, /\/uas\//, /^\/$/],
};

// The cookie that proves a session. Missing means signed out in this browser.
export const LOGIN_COOKIE = {
  x: { url: 'https://x.com/', name: 'auth_token' },
  linkedin: { url: 'https://www.linkedin.com/', name: 'li_at' },
};

// ---- Injected harvesters. Self-contained: no references outside the function body. ----

// Scrolls a signed-in timeline and keeps extracting until it passes the window, stops growing, or hits the cap.
// `kind` picks the extractor. Scroll distance and pause vary, to read like a person.
export async function harvestTimeline(kind, windowHours, maxScrolls) {
  globalThis.__morningPaperHarvest = null;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (lo, hi) => lo + Math.random() * (hi - lo);
  const labelled = (root, label, skip) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (label.test(n.textContent.trim()) && !(skip && n.parentElement && n.parentElement.closest(skip))) return true;
    }
    return false;
  };
  const host = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };

  const extractX = () => {
    const out = [];
    const own = (h) => /(^|\.)(x\.com|twitter\.com)$/.test(h);
    for (const art of document.querySelectorAll('article[data-testid="tweet"]')) {
      const tracking = [...art.querySelectorAll('[data-testid="placementTracking"]')];
      if (tracking.some((t) => !t.querySelector('[data-testid="videoPlayer"]'))) continue;
      if (labelled(art, /^(Ad|Promoted)$/, '[data-testid="tweetText"], [data-testid="card.wrapper"]')) continue;
      const quote = [...art.querySelectorAll('div[role="link"]')].find((d) => d.querySelector('[data-testid="User-Name"]')) || null;
      const outside = (e) => !(quote && quote.contains(e));
      const time = [...art.querySelectorAll('time[datetime]')].find(outside);
      if (!time) continue;
      const a = time.closest('a[href]');
      const href = a ? a.getAttribute('href').split('?')[0] : '';
      const m = href.match(/\/status\/(\d+)/);
      if (!m) continue;
      const nameEl = [...art.querySelectorAll('[data-testid="User-Name"]')].find(outside);
      const nameLines = nameEl ? nameEl.innerText.split('\n').map((s) => s.trim()).filter(Boolean) : [];
      const handle = (nameLines.find((s) => s.startsWith('@')) || '');
      const texts = [...art.querySelectorAll('[data-testid="tweetText"]')].filter(outside).map((e) => e.innerText.trim()).filter(Boolean);
      const url = href.startsWith('http') ? href : 'https://x.com' + href;
      const links = [];
      for (const l of art.querySelectorAll('a[href]')) {
        let target = l.href;
        if (!/^https?:/i.test(target)) continue;
        const shown = (l.textContent || '').trim().replace(/…$/, '');
        if (host(target) === 't.co' && /^https?:\/\/\S+$/i.test(shown)) target = shown;
        if (own(host(target))) continue;
        if (target !== url && !links.includes(target)) links.push(target);
      }
      let text = texts.join('\n\n');
      if (quote) {
        const qn = quote.querySelector('[data-testid="User-Name"]');
        const qt = quote.querySelector('[data-testid="tweetText"]');
        text += `\n[quoting ${qn ? qn.innerText.split('\n')[0] : 'a post'}: ${qt ? qt.innerText.trim() : ''}]`;
      }
      const social = art.querySelector('[data-testid="socialContext"]');
      if (social && /reposted/i.test(social.innerText)) text = `[${social.innerText.trim()}] ${text}`;
      out.push({ id: m[1], author: `${nameLines[0] || 'unknown'} ${handle}`.trim(), time: time.getAttribute('datetime'), text, url, links });
    }
    return out;
  };

  // X's layout from December 2026: each post is a [data-navigation-stop] block whose data-href names the status,
  // with no data-testid="tweet".
  const POST = '[data-navigation-stop][data-href*="/status/"]';
  const FRAME = '[data-slot="embedded-tweet-frame"]';
  const extractXBlocks = () => {
    const out = [];
    const http = (v) => { try { const u = new URL(v, location.href); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } };
    const mine = (root, q) => [...root.querySelectorAll(q)].filter((el) => el.closest(POST) === root);
    const permalink = (root) => mine(root, 'a[href]').find((a) => /^\/[^/]+\/status\/\d+\/?$/.test(new URL(a.href).pathname)) || null;
    const words = (root) => {
      const c = mine(root, '[data-testid="tweetText"], [lang][dir="auto"]');
      return c.filter((el) => !c.some((o) => o !== el && o.contains(el))).map((el) => {
        const copy = el.cloneNode(true);
        copy.querySelectorAll(`button, ${FRAME}`).forEach((n) => n.remove());
        copy.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
        return copy.textContent.trim();
      }).filter(Boolean).join('\n').slice(0, 20000);
    };
    const author = (root) => {
      const header = mine(root, '[data-anchor-to-hovered-child], [data-testid="User-Name"]')[0];
      const a = header && [...header.querySelectorAll('a')].find((x) => x.querySelector('[dir="auto"]') && x.textContent.trim());
      const handle = header && [...header.querySelectorAll('a[href]')].map((x) => new URL(x.href).pathname).find((p) => /^\/[A-Za-z0-9_]+$/.test(p));
      return `${a ? a.textContent.trim() : 'unknown'}${handle ? ` @${handle.slice(1)}` : ''}`;
    };
    const when = (root, url) => {
      for (const el of mine(root, 'time[datetime], [data-timestamp], [data-time], [data-created-at]')) {
        const raw = el.getAttribute('datetime') || el.getAttribute('data-created-at') || el.getAttribute('data-timestamp') || el.getAttribute('data-time');
        if (!raw) continue;
        const d = new Date(/^\d+(\.\d+)?$/.test(raw) ? Number(raw) * (Number(raw) < 1e12 ? 1000 : 1) : raw);
        if (Number.isFinite(d.getTime())) return d.toISOString();
      }
      for (const a of mine(root, 'a[href]')) {
        if (http(a.href) !== url) continue;
        const m = a.textContent.trim().match(/^(\d+(?:\.\d+)?)\s*(s|m|h|d|w)\w*(?:\s+ago)?$/i);
        if (m) return new Date(Date.now() - Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[m[2].toLowerCase()] * 1000).toISOString();
      }
      return null;
    };
    const destination = (a) => {
      let v = http(a.href);
      for (let i = 0; v && i < 5; i++) {
        const u = new URL(v);
        if (!/(^|\.)(x\.com|twitter\.com)$/.test(u.hostname)) break;
        const next = http(u.searchParams.get('url'));
        if (!next || next === v) break;
        v = next;
      }
      return v;
    };
    for (const root of document.querySelectorAll(`main ${POST}`)) {
      if (root.closest(FRAME) || root.parentElement?.closest(POST)) continue;
      const a = permalink(root);
      const url = a && http(a.href).split('?')[0];
      const m = url && url.match(/\/status\/(\d+)/);
      if (!m) continue;
      if (root.querySelector('[data-testid="placementTracking"]') || mine(root, 'a, span, div').some((el) => !el.children.length && /^(ad|ad from .+|sponsored|promoted|advertisement)$/i.test(el.textContent.trim()))) continue;
      const time = when(root, http(a.href));
      if (!time) continue;
      let text = words(root);
      const frame = root.querySelector(FRAME);
      const embedded = frame && (frame.querySelector(POST) || frame);
      if (embedded) text += `\n[quoting ${author(embedded)}: ${words(embedded)}]`;
      const links = [];
      for (const l of root.querySelectorAll('a[href]')) {
        if (l.closest('[data-engagement-action], [role="group"], button, nav')) continue;
        const v = destination(l);
        if (!v || v.split('?')[0] === url || /(^|\.)(x\.com|twitter\.com)$/.test(host(v)) || host(v) === location.hostname) continue;
        if (!links.includes(v)) links.push(v);
      }
      out.push({ id: m[1], author: author(root), time, text, url, links: links.slice(0, 8) });
    }
    return out;
  };

  const extractLinkedIn = () => {
    const out = [];
    const own = (h) => /(^|\.)linkedin\.com$/.test(h);
    const unwrap = (href) => {
      try {
        const u = new URL(href);
        const inner = u.searchParams.get('url');
        if (inner && own(u.hostname.toLowerCase()) && /^\/(redir\/redirect|safety\/go)/.test(u.pathname)) return inner;
      } catch {}
      return href;
    };
    const externalLinks = (root, self) => {
      const links = [];
      for (const a of root.querySelectorAll('a[href]')) {
        const t = unwrap(a.href);
        if (!/^https?:/i.test(t) || own(host(t)) || t === self || links.includes(t)) continue;
        links.push(t);
      }
      return links.slice(0, 8);
    };
    const activityTime = (id) => new Date(Number(BigInt(id) >> 23n)).toISOString();
    const relative = (s) => {
      // LinkedIn writes the age with a trailing bullet, and sometimes more after it: "4h •", "12h • Edited •".
      const m = /^(\d+)\s*(mo|yr|m|h|d|w|y)\b(?:\s*•.*)?$/.exec(s);
      if (!m) return null;
      const unit = { m: 6e4, h: 36e5, d: 864e5, w: 6048e5, mo: 2592e6, yr: 31536e6, y: 31536e6 }[m[2]];
      return new Date(Date.now() - Number(m[1]) * unit - (unit >= 864e5 ? 36e5 : 0)).toISOString();
    };
    const firstText = (root, pick) => {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) { const v = pick(n.textContent.trim()); if (v) return v; }
      return null;
    };
    const seen = new Set();
    for (const el of document.querySelectorAll('div[data-id^="urn:li:"], div[data-urn^="urn:li:"]')) {
      const urns = (el.getAttribute('data-id') || '') + ' ' + (el.getAttribute('data-urn') || '');
      const m = urns.match(/urn:li:activity:(\d+)/);
      if (!m || seen.has(m[1])) continue;
      seen.add(m[1]);
      if (labelled(el, /^(Promoted|Sponsored)$/, '.update-components-text')) continue;
      const url = `https://www.linkedin.com/feed/update/urn:li:activity:${m[1]}/`;
      const texts = [...el.querySelectorAll('.update-components-text')].map((e) => e.innerText.trim()).filter(Boolean);
      const actor = el.querySelector('.update-components-actor__title, .update-components-actor__name');
      out.push({ id: m[1], author: actor ? actor.innerText.split('\n')[0].trim() : 'unknown', time: activityTime(m[1]), text: texts.join('\n') || el.innerText.trim().slice(0, 6000), url, links: externalLinks(el, url) });
    }
    for (const card of document.querySelectorAll('div[role="listitem"][componentkey^="update-card"]')) {
      const key = (card.getAttribute('componentkey') || '').replace(/^update-card-?[a-z]*/, '');
      if (!key || seen.has(key)) continue;
      const header = card.innerText.split('\n').slice(0, 12).map((s) => s.trim());
      if (header.includes('Promoted')) continue;
      const menu = card.querySelector('[aria-label^="Open control menu for post by "]');
      const author = menu ? menu.getAttribute('aria-label').replace('Open control menu for post by ', '').trim() : '';
      const profile = card.querySelector('a[href*="linkedin.com/in/"], a[href*="linkedin.com/company/"]');
      const act = /activity:(\d{15,})/.exec(card.innerHTML);
      const url = act ? `https://www.linkedin.com/feed/update/urn:li:activity:${act[1]}/` : (profile ? profile.href.split('?')[0] : '');
      const iso = firstText(card, relative) || (act ? activityTime(act[1]) : null);
      if (!url || !iso) continue;
      seen.add(key);
      const boxes = [...card.querySelectorAll('[data-testid="expandable-text-box"]')].filter((b) => !b.closest('[componentkey*="Comment"]'));
      const text = (boxes.length ? boxes.map((b) => b.innerText.replace(/…\s*more$/, '').trim()).join('\n\n') : card.innerText.trim()).slice(0, 6000);
      out.push({ id: key, author: author || (profile ? profile.innerText.split('\n')[0].trim() : 'unknown'), time: iso, text, url, links: externalLinks(card, url) });
    }
    return out;
  };

  if (kind === 'x') {
    const ready = () => document.querySelector(`article[data-testid="tweet"], main ${POST} [lang][dir="auto"]`);
    for (let i = 0; i < 40 && !ready(); i++) await sleep(500);
    const following = [...document.querySelectorAll('[role="tab"], main a[href="/home"], main button')].find((t) => /^Following$/.test(t.innerText.trim()));
    if (following && following.getAttribute('aria-selected') !== 'true') { following.click(); await sleep(2500); }
  } else {
    for (let i = 0; i < 20 && !document.querySelector('div[data-id^="urn:li:"], div[data-urn^="urn:li:"], div[role="listitem"][componentkey^="update-card"]'); i++) await sleep(500);
  }

  const extract = kind === 'x' ? () => [...extractXBlocks(), ...extractX()] : extractLinkedIn;
  const scroller = () => {
    const post = document.querySelector(kind === 'x' ? `article[data-testid="tweet"], main ${POST}` : 'div[role="listitem"][componentkey^="update-card"], div[data-id^="urn:li:"], div[data-urn^="urn:li:"]');
    for (let e = post && post.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 50) return e;
    }
    return null;
  };
  const byId = new Map();
  const cutoff = Date.now() - windowHours * 36e5;
  let stale = 0;
  for (let s = 0; s <= maxScrolls; s++) {
    if (kind === 'x') for (const b of document.querySelectorAll('[data-testid="tweet-text-show-more-link"]')) { try { b.click(); } catch {} }
    const before = byId.size;
    let older = 0;
    for (const p of extract()) {
      if (!byId.has(p.id)) byId.set(p.id, p);
      if (p.time && Date.parse(p.time) < cutoff) older++;
    }
    stale = byId.size === before ? stale + 1 : 0;
    // X's Following tab is newest first, so posts older than the window mean the rest are too. LinkedIn's default
    // sort is not chronological, so there only the scroll cap and a feed that stops growing end the harvest.
    if (stale >= 4 || (kind === 'x' && older >= 6)) break;
    // LinkedIn's feed (from December 2026) scrolls inside <main id="workspace">, not the window, so scroll the
    // nearest box around the posts that can scroll, and the window when there is none.
    const box = scroller();
    if (box) box.scrollBy({ top: box.clientHeight * jitter(0.7, 1.1), behavior: 'instant' });
    else window.scrollBy({ top: window.innerHeight * jitter(0.7, 1.1), behavior: 'instant' });
    (box || window).dispatchEvent(new Event('scroll'));
    await sleep(jitter(1300, 2600));
  }
  // When nothing was found, say what the page showed, so the error can tell a changed layout from a sign-in wall.
  const diag = byId.size ? null : {
    kind,
    path: location.pathname,
    title: document.title.slice(0, 80),
    visibility: document.visibilityState,
    articles: document.querySelectorAll('article').length,
    tweets: document.querySelectorAll('article[data-testid="tweet"]').length,
    cells: document.querySelectorAll('[data-testid="cellInnerDiv"]').length,
    blocks: document.querySelectorAll(`[data-navigation-stop][data-href*="/status/"]`).length,
    loginButton: !!document.querySelector('[data-testid="loginButton"], a[href="/login"], a[href*="/i/flow/login"]'),
    // LinkedIn: the three post markers the reader knows, then what the page has instead.
    urns: document.querySelectorAll('[data-id^="urn:li:"], [data-urn^="urn:li:"]').length,
    cards: document.querySelectorAll('[componentkey^="update-card"]').length,
    listitems: document.querySelectorAll('[role="listitem"]').length,
    activities: (document.body.innerHTML.match(/urn:li:activity:\d+/g) || []).length,
    textChars: (document.querySelector('main') || document.body).innerText.length,
    scrollHeight: document.documentElement.scrollHeight,
  };
  return (globalThis.__morningPaperHarvest = { posts: [...byId.values()], finalUrl: location.href, scrolled: true, diag });
}

// Any other web page: headline links. A link counts when it sits in a heading or an article and its text reads
// like a headline. Times are rarely on the page, so these posts are dated by when they were first seen.
export function harvestHeadlines() {
  const out = [];
  const seen = new Set();
  const here = location.hostname.replace(/^www\./, '');
  const structured = [...document.querySelectorAll('h1 a[href], h2 a[href], h3 a[href], h4 a[href], article a[href], a[href] h2, a[href] h3, [role="article"] a[href]')];
  // Link-list pages (Hacker News, many forums) have no headings or articles: then any headline-like link
  // outside navigation and footers counts.
  const anchors = structured.length >= 5 ? structured
    : [...document.querySelectorAll('a[href]')].filter((a) => !a.closest('nav, header, footer, aside, [role="navigation"]'));
  for (const node of anchors) {
    const a = node.tagName === 'A' ? node : node.closest('a[href]');
    if (!a) continue;
    let url;
    try { url = new URL(a.href); } catch { continue; }
    if (!/^https?:$/.test(url.protocol)) continue;
    url.hash = '';
    const title = (a.innerText || '').replace(/\s+/g, ' ').trim();
    if (title.length < 25 || title.split(' ').length < 4 || seen.has(url.href)) continue;
    seen.add(url.href);
    const box = a.closest('article, li, [role="article"]') || a.parentElement;
    const time = box && box.querySelector('time[datetime]');
    const blurb = box ? (box.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 600) : '';
    out.push({ id: url.href, author: here, time: time ? time.getAttribute('datetime') : null, title, text: blurb, url: url.href, links: [] });
    if (out.length >= 120) break;
  }
  return { posts: out, finalUrl: location.href };
}
