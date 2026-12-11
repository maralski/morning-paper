// Filling the archive with the past, and turning the archive into a time axis for the graphs.
import { parseFeed } from './sources.js';
import { pool } from './pool.js';

const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

// A post time that cannot be real (before 2000, or days in the future: a misread date or a wrong unit) is
// dropped, so the post falls back to when it was first seen.
const EARLIEST = Date.UTC(2000, 0, 1);
export function saneTime(t, nowMs = Date.now()) {
  const ms = Date.parse(t || '');
  return Number.isFinite(ms) && ms >= EARLIEST && ms <= nowMs + 2 * 864e5 ? t : undefined;
}
export const withSaneTime = (p, nowMs) => (p.time && !saneTime(p.time, nowMs) ? { ...p, time: undefined } : p);

// ---------- Backfill from the feeds themselves ----------

// Hacker News keeps its whole history in a public search API, so its front page can be filled in day by day.
// A story counts when it reached 100 points, close to what the front page shows.
async function hackerNews(feed, sinceMs, deps, say) {
  const posts = [];
  const end = Math.floor(Date.now() / 1000);
  const starts = [];
  for (let t = Math.floor(sinceMs / 1000); t < end; t += 86400) starts.push(t);
  // Four days at a time: each day is its own search request.
  let done = 0;
  await pool(starts, 4, async (t) => {
    const url = `https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=200&numericFilters=points%3E%3D100,created_at_i%3E%3D${t},created_at_i%3C${Math.min(end, t + 86400)}`;
    const r = await deps.fetchText(url, { timeoutMs: 20000 });
    say({ detail: `${feed.name}: ${++done} of ${starts.length} days` });
    if (!r.ok) return;
    let hits = [];
    try { hits = JSON.parse(r.text).hits || []; } catch {}
    for (const h of hits) {
      const item = `https://news.ycombinator.com/item?id=${h.objectID}`;
      const link = h.url || item;
      posts.push({ id: link, author: h.author || '', time: h.created_at, title: h.title || '', text: `${h.title || ''} (${h.points} points, ${h.num_comments ?? 0} comments)`, url: link, links: h.url ? [item] : [] });
    }
  });
  return posts;
}

// Older pages of an RSS or Atom feed: a rel="next" or rel="prev-archive" link (RFC 5005), or WordPress's ?paged=N.
export function olderPageOf(xml, url, page) {
  const m = /<(?:atom:)?link\b[^>]*rel=["'](?:next|prev-archive)["'][^>]*>/i.exec(xml);
  const href = m && /href=["']([^"']+)["']/i.exec(m[0]);
  if (href) { try { return new URL(href[1].replace(/&amp;/g, '&'), url).href; } catch {} }
  if (/<generator>[^<]*wordpress/i.test(xml) || /wordpress\.org/i.test(xml.slice(0, 3000))) {
    const u = new URL(url);
    u.searchParams.set('paged', String(page + 1));
    return u.href;
  }
  return null;
}

async function rssPages(feed, sinceMs, deps, say) {
  const all = [];
  const seen = new Set();
  let url = feed.url;
  // Older pages hold about a week each on a busy feed, so the cap grows with the period: 12 pages for a fortnight,
  // about 38 for six months.
  const maxPages = 12 + Math.ceil(Math.max(0, Date.now() - sinceMs - 14 * 864e5) / (7 * 864e5));
  for (let page = 1; url && page <= maxPages; page++) {
    say({ detail: `${feed.name}: page ${page}` });
    const r = await deps.fetchText(url, { timeoutMs: 20000 });
    if (!r.ok) break;
    const posts = parseFeed(r.text, url) || [];
    const fresh = posts.filter((p) => !seen.has(p.url));
    if (!fresh.length) break;
    fresh.forEach((p) => seen.add(p.url));
    all.push(...fresh);
    const oldest = Math.min(...fresh.map((p) => (p.time ? Date.parse(p.time) : Infinity)));
    if (oldest < sinceMs) break;
    url = olderPageOf(r.text, url, page);
  }
  return all;
}

const SESSION_SCROLLS = { x: 160, linkedin: 120 };

// Returns { posts, note } for one feed. Posts without a time are dropped: history needs a date.
export async function backfillFeed(feed, { sinceMs, includeSessions, deps, say }) {
  let posts = [];
  let note = '';
  if (feed.kind === 'rss') {
    const h = hostOf(feed.url);
    posts = h === 'hnrss.org' || h === 'news.ycombinator.com' ? await hackerNews(feed, sinceMs, deps, say) : await rssPages(feed, sinceMs, deps, say);
  } else if (feed.kind === 'web' && hostOf(feed.url) === 'news.ycombinator.com') {
    posts = await hackerNews(feed, sinceMs, deps, say);
  } else if (feed.kind === 'x' || feed.kind === 'linkedin') {
    if (!includeSessions) return { posts: [], note: 'skipped: tick "Include X and LinkedIn" to scroll back through it' };
    say({ detail: `${feed.name}: scrolling back` });
    const days = Math.ceil((Date.now() - sinceMs) / 864e5);
    posts = (await deps.harvestTab({ ...feed, windowHours: days * 24, maxScrolls: SESSION_SCROLLS[feed.kind] })).posts;
  } else {
    note = 'a web page shows only what is on it now, so it has no history to fill in';
  }
  const dated = posts.filter((p) => saneTime(p.time) && Date.parse(p.time) >= sinceMs);
  if (!note && posts.length && !dated.length) note = 'found posts, but none inside the period';
  if (!note && !posts.length) note = 'the feed offers no older pages';
  return { posts: dated, note };
}

export async function runBackfill({ feeds, days, includeSessions, deps }) {
  const sinceMs = Date.now() - days * 864e5;
  const enabled = feeds.filter((f) => f.enabled !== false);
  const report = [];
  // As in the daily run: feeds read over the network six at a time, and X and LinkedIn each in its own window at
  // the same time. `open` is what each feed still running is doing, for the progress line.
  const open = new Map();
  let done = 0;
  const say = (o) => deps.progress?.({ phase: 'backfill', done, total: enabled.length, open: [...open.values()], ...o });
  const fill = async (feed) => {
    const k = enabled.indexOf(feed);
    open.set(feed, feed.name);
    say({});
    try {
      const { posts, note } = await backfillFeed(feed, { sinceMs, includeSessions, deps, say: (o) => { if (o.detail) open.set(feed, o.detail); say({}); } });
      const fresh = await deps.store.putPosts(posts.map((p) => ({ ...p, feed: feed.id, key: `${feed.id}:${p.id}`, seen: p.time, backfilled: true })));
      report[k] = { feed: feed.name, found: posts.length, added: fresh.length, note };
    } catch (e) {
      report[k] = { feed: feed.name, found: 0, added: 0, note: String(e.message || e) };
    }
    open.delete(feed);
    done++;
    say({});
  };
  const windowed = (f) => (f.kind === 'x' || f.kind === 'linkedin') && includeSessions;
  await Promise.all([pool(enabled.filter((f) => !windowed(f)), 6, fill), pool(enabled.filter(windowed), 2, fill)]);
  say({ phase: 'backfill-done', report });
  return report;
}

// ---------- The time axis ----------

const DAY = 864e5;
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const startOfWeek = (t) => { const d = new Date(startOfDay(t)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
const startOfMonth = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); };

// The bucket size follows how much of the timeline holds posts: a few days read best in 6-hour steps, a few weeks
// by day, a few months by week, and anything longer by month.
export const UNITS = {
  sixHours: { start: (t) => startOfDay(t) + Math.floor((t - startOfDay(t)) / (6 * 36e5)) * 6 * 36e5, next: (t) => t + 6 * 36e5 },
  day: { start: startOfDay, next: (t) => { const d = new Date(t); d.setDate(d.getDate() + 1); return d.getTime(); } },
  week: { start: startOfWeek, next: (t) => { const d = new Date(t); d.setDate(d.getDate() + 7); return d.getTime(); } },
  month: { start: startOfMonth, next: (t) => { const d = new Date(t); d.setMonth(d.getMonth() + 1); return d.getTime(); } },
};
export const unitFor = (spanDays) => (spanDays <= 4 ? 'sixHours' : spanDays <= 60 ? 'day' : spanDays <= 300 ? 'week' : 'month');

const wordRe = (s) => new RegExp(`(?<![\\p{L}\\p{N}])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u');

// Where the history really begins: walk back from the newest day through days that hold a fair share of posts,
// and stop at the first gap longer than four days and three times the usual gap between days. A few stray old items (an RSS entry from last year, an old
// repost) then do not stretch the axis over months of nothing.
const MAX_GAP_DAYS = 4;
export function historyStart(times) {
  const perDay = new Map();
  for (const t of times) { const d = startOfDay(t); perDay.set(d, (perDay.get(d) || 0) + 1); }
  const counts = [...perDay.values()].sort((a, b) => a - b);
  const floor = Math.max(1, Math.ceil(counts[counts.length >> 1] * 0.05));
  const days = [...perDay].filter(([, n]) => n >= floor).map(([d]) => d).sort((a, b) => b - a);
  const gaps = days.slice(1).map((d, i) => (days[i] - d) / DAY).sort((a, b) => a - b);
  const limit = Math.max(MAX_GAP_DAYS, 3 * (gaps[gaps.length >> 1] || 1)) + 0.5;
  let first = days[0];
  for (const d of days.slice(1)) {
    if ((first - d) / DAY > limit) break;
    first = d;
  }
  return first;
}

// posts: the archive. endMs: the end of the edition's day. Returns the buckets, the volume per bucket and, for each
// trend label, its count per bucket (posts whose text contains one of its terms as a whole word).
export function buildTimeline(trendsData, posts, endMs) {
  const timeOf = (p) => Date.parse(p.time || p.seen || '');
  const inRange = posts.map((p) => ({ p, t: timeOf(p) })).filter(({ t }) => Number.isFinite(t) && t <= endMs);
  if (!inRange.length) return null;
  const first = historyStart(inRange.map((x) => x.t));
  const spanDays = (endMs - first) / DAY;
  const unit = unitFor(spanDays);
  const U = UNITS[unit];
  const starts = [];
  for (let s = U.start(first); s < endMs; s = U.next(s)) starts.push(s);
  if (starts.length < 2) starts.unshift(U.start(starts[0] - 1));
  const index = (t) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= t) lo = mid; else hi = mid - 1; } return lo; };
  const volume = starts.map(() => 0);
  const hay = inRange.filter(({ t }) => t >= starts[0]).map(({ p, t }) => ({ i: index(t), feed: p.feed, text: `${p.title || ''} ${p.text || ''}`.toLowerCase() }));
  for (const h of hay) volume[h.i]++;
  const feedTimes = new Map();
  for (const { p, t } of inRange) (feedTimes.get(p.feed) || feedTimes.set(p.feed, []).get(p.feed)).push(t);
  const feedStart = new Map([...feedTimes].map(([f, ts]) => [f, historyStart(ts)]));
  // series: raw matches per bucket, for the stacked chart. checks: for each trend, its line and whether it bears out
  // the heading the trends desk filed it under (see checkTrend).
  const series = {};
  const checks = {};
  for (const [claim, list] of [['up', trendsData?.rising], ['down', trendsData?.fading]]) {
    for (const t of list || []) {
      const res = (t.terms || []).map((s) => s.toLowerCase().trim()).filter((s) => s.length > 1).map(wordRe);
      const hit = hay.map((h) => res.length > 0 && res.some((re) => re.test(h.text)));
      const v = starts.map(() => 0);
      hay.forEach((h, k) => { if (hit[k]) v[h.i]++; });
      series[t.label] = v;
      checks[t.label] = checkTrend(claim, hay, hit, starts, feedStart, index);
    }
  }
  return { unit, starts, endMs, volume, series, checks, first, spanDays };
}

// Does a trend's own line bear out its heading? Only the feeds that carry the trend count, and only from the day the
// last of them starts having posts: before that a zero means "not collected yet", not "nobody wrote about it", and
// counting it made anything a newly added feed carries look like it shot up. The line is the share of those feeds'
// posts that mention the trend, so more feeds or a busier day do not move it. The recent third of the covered
// buckets is compared with the rest: 'agrees' (draw it), 'contradicts' (the line goes the other way: leave the trend
// out, since its why was written for the heading), or 'unclear' (too little to tell: show it without a line).
export const TREND_MIN = { buckets: 4, matches: 3, posts: 5, ratio: 1.25 };
function checkTrend(claim, hay, hit, starts, feedStart, index) {
  const rate = starts.map(() => null);
  const carriers = [...new Set(hay.filter((_, k) => hit[k]).map((h) => h.feed))].map((f) => ({ f, from: index(feedStart.get(f)) })).sort((a, b) => a.from - b.from);
  if (!carriers.length) return { verdict: 'unclear', rate };
  // The longest history wins: start at the earliest feed that carries the trend, and add later feeds only while the
  // ones so far hold too few matches to judge. A feed added yesterday then cannot cut months of history to a day.
  const upTo = (from) => new Set(carriers.filter((c) => c.from <= from).map((c) => c.f));
  const hits = (from) => { const fs = upTo(from); return hay.filter((h, k) => hit[k] && fs.has(h.feed) && h.i >= from).length; };
  const from = (carriers.find((c) => hits(c.from) >= TREND_MIN.matches) || carriers.at(-1)).from;
  const feeds = upTo(from);
  const base = starts.map(() => 0);
  const match = starts.map(() => 0);
  hay.forEach((h, k) => { if (feeds.has(h.feed) && h.i >= from) { base[h.i]++; if (hit[k]) match[h.i]++; } });
  const covered = starts.length - from;
  // The line is drawn as a trailing share over a few buckets, the same kind of measure the verdict uses, so a quiet
  // last day does not pull a rising line to the floor.
  const w = Math.max(2, Math.ceil(covered / 5));
  for (let i = from; i < starts.length; i++) {
    const lo = Math.max(from, i - w + 1);
    const b = base.slice(lo, i + 1).reduce((a, x) => a + x, 0);
    rate[i] = b ? match.slice(lo, i + 1).reduce((a, x) => a + x, 0) / b : null;
  }
  const total = match.reduce((a, b) => a + b, 0);
  if (covered < TREND_MIN.buckets || total < TREND_MIN.matches) return { verdict: 'unclear', rate };
  const cut = starts.length - Math.max(1, Math.round(covered / 3));
  const sum = (arr, lo, hi) => arr.slice(lo, hi).reduce((a, b) => a + b, 0);
  const [b0, b1] = [sum(base, from, cut), sum(base, cut)];
  if (b0 < TREND_MIN.posts || b1 < TREND_MIN.posts) return { verdict: 'unclear', rate };
  const [r0, r1] = [sum(match, from, cut) / b0, sum(match, cut) / b1];
  const moved = r1 > r0 * TREND_MIN.ratio ? 'up' : r1 * TREND_MIN.ratio < r0 ? 'down' : 'flat';
  // Leaving a trend out takes twice the evidence that drawing its line does.
  const verdict = moved === claim ? 'agrees' : moved === 'flat' || total < 2 * TREND_MIN.matches ? 'unclear' : 'contradicts';
  return { verdict, rate, before: r0, after: r1 };
}

const fmt = (t, o) => new Date(t).toLocaleString(undefined, o);
export function tickLabel(unit, t, isLast) {
  if (isLast) return unit === 'sixHours' ? 'Now' : unit === 'day' ? 'Today' : unit === 'week' ? 'This week' : 'This month';
  if (unit === 'sixHours') return new Date(t).getHours() === 0 ? fmt(t, { weekday: 'short', day: 'numeric' }) : fmt(t, { hour: 'numeric' });
  if (unit === 'month') return fmt(t, { month: 'short', year: 'numeric' });
  return fmt(t, { day: 'numeric', month: 'short' });
}
export const UNIT_WORD = { sixHours: 'six hours', day: 'day', week: 'week', month: 'month' };
