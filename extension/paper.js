// The paper page. Renders an edition, shows the press room while one is being written, answers questions
// against the whole archive, and holds the settings. Opened as a plain web page (no chrome.runtime), it loads
// dev/demo-api.js, which serves a fixture edition so the layout can be checked without loading the extension.
import { guessKind, askArchive } from './engine.js';
import { WRITERS, writerOf, modelOf, setupProblem, toolProblem, canUsePlans, callWriter } from './writers.js';
import { helperStatus } from './harness.js';
import { buildTimeline, tickLabel, UNIT_WORD, runBackfill, historyStart, saneTime, withSaneTime } from './history.js';
import { SUGGESTED_FEEDS, SUGGESTED_GROUPS } from './suggestions.js';
import { topicPages, FIRST_TOPIC_PAGE } from './pages.js';
import { buildScript, ID_GROUP, BARE_ID, stripIds, minutesOf, voicesReady, pickVoice, Narrator, tokens, sentenceSpan } from './narrate.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : '#'; } catch { return '#'; } };
const num = (n) => Number(n || 0).toLocaleString('en-US');
const count = (k, one) => `${num(k)} ${one}${k === 1 ? '' : 's'}`;
const fmtDay = (d, opts = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, opts);
const ago = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');

// ---------- Data: the extension, or the fixture when opened as a plain page ----------
const EXT = !!globalThis.chrome?.runtime?.id;
// Safari has no offscreen documents and unloads its background page within a minute, so there this tab writes the
// paper itself, harvesting included, when the background page hands it a run.
const HOSTS_RUNS = EXT && !globalThis.chrome.offscreen;
let hostStart;
async function host(r) {
  if (r?.host !== 'page') return r;
  if (!hostStart) {
    const [{ createRunner }, { harvestTab }] = await Promise.all([import('./runner.js'), import('./harvest.js')]);
    hostStart = createRunner({ send: (m) => chrome.runtime.sendMessage(m).catch(() => {}), harvestTab });
  }
  return hostStart(r.settings);
}
const api = await (async () => {
  if (EXT) {
    const { store } = await import('./store.js');
    return {
      getSettings: async () => (await chrome.storage.local.get('settings')).settings || {},
      saveSettings: async (patch) => { const s = await api.getSettings(); await chrome.storage.local.set({ settings: { ...s, ...patch } }); },
      getRun: async () => (await chrome.storage.local.get('run')).run || null,
      onRun: (cb) => chrome.storage.onChanged.addListener((c) => c.run && cb(c.run.newValue)),
      listEditions: () => store.listEditions(),
      getEdition: (d) => store.getEdition(d),
      runNow: async () => host(await chrome.runtime.sendMessage({ type: 'run' })),
      counts: () => store.counts(),
      allPosts: () => store.allPosts(),
      putPosts: (posts) => store.putPosts(posts),
      backfill: async (opts, progress) => {
        const { fetchText } = await import('./net.js');
        const harvestTab = HOSTS_RUNS ? (await import('./harvest.js')).harvestTab : async (feed) => {
          const r = await chrome.runtime.sendMessage({ type: 'harvestTab', feed });
          if (!r || r.error) throw new Error(r?.error || 'The harvest window did not answer.');
          return r;
        };
        return runBackfill({ ...opts, deps: { store, fetchText, harvestTab, progress } });
      },
      clear: () => store.clear(),
      helper: () => helperStatus(),
      ask: async (question, onEvent) => {
        const s = await api.getSettings();
        const problem = setupProblem(s);
        if (problem) throw new Error(problem);
        return askArchive({ question, feeds: s.feeds || [], key: s.key, writer: writerOf(s), model: modelOf(s), deps: { store, savant: callWriter, onEvent } });
      },
    };
  }
  // Opened as a plain page for layout checks: the demo data lives in dev/, which is not part of the extension.
  return (await import('../dev/demo-api.js')).demoApi();
})();

// ---------- Small renderers ----------
// ---------- References ----------
// Every source the paper cites gets one number, in reading order, and is listed on the References page at the end.
// The text carries only superscripts that link there.
const REFS = { list: [], byKey: new Map(), page: 1 };
function resetRefs() { REFS.list = []; REFS.byKey = new Map(); REFS.page = 1; }
function refNo(r) {
  const key = r.key || r.url;
  let e = REFS.byKey.get(key);
  if (!e) { e = { n: REFS.list.length + 1, ref: r, pages: new Set() }; REFS.byKey.set(key, e); REFS.list.push(e); }
  e.pages.add(REFS.page);
  return e.n;
}
const sup = (nums, href = (n) => `#ref-${n}`) => (nums.length ? `<sup class="ref">${[...new Set(nums)].sort((x, y) => x - y).map((n) => `<a href="${href(n)}" aria-label="Reference ${n}">${n}</a>`).join('<span class="sep">,</span>')}</sup>` : '');

// Ids the model wrote into the text become numbers at that spot (as \u0001n,m\u0002 until the text is escaped);
// sources it cited without placing them go at the end. Ids that match no source are dropped.
const SUP_MARK = /\u0001([\d,]+)\u0002/g;
function placeRefs(text, list, number) {
  const byId = new Map((list || []).filter((c) => c?.id).map((c) => [c.id.toLowerCase(), c]));
  const used = new Set();
  const swap = (m) => {
    const nums = (m.match(/[pa]\d{1,5}/gi) || []).map((id) => byId.get(id.toLowerCase())).filter(Boolean).map((c) => { used.add(c); return number(c); });
    return nums.length ? `\u0001${nums.join(',')}\u0002` : '';
  };
  const t = stripIds(String(text || '').replace(ID_GROUP, swap).replace(BARE_ID, swap));
  const rest = (list || []).filter((c) => c && !used.has(c)).map(number);
  return { text: t, rest };
}
const withSups = (html, href) => html.replace(/\u0002\s*\u0001/g, ',').replace(SUP_MARK, (_, n) => sup(n.split(',').map(Number), href));

// Wraps the first occurrence of `phrase` in <mark>. Works on escaped text so nothing from the model becomes markup.
const marked = (text, phrase) => {
  const t = esc(text);
  const p = esc(phrase || '').trim();
  if (p.length < 4) return t;
  const i = t.toLowerCase().indexOf(p.toLowerCase());
  return i < 0 ? t : `${t.slice(0, i)}<mark>${t.slice(i, i + p.length)}</mark>${t.slice(i + p.length)}`;
};
const paras = (text, phrase, sources) => {
  const { text: t, rest } = placeRefs(text, sources, refNo);
  const ps = t.split(/\n\s*\n/).map((p) => withSups(marked(p.trim(), phrase)));
  ps[ps.length - 1] += sup(rest);
  return ps.map((p) => `<p>${p}</p>`).join('');
};
// A short model sentence (a trend's why, a voice's pattern) with its sources as superscripts.
const line = (text, sources) => {
  const { text: t, rest } = placeRefs(text, sources, refNo);
  return withSups(esc(t)) + sup(rest);
};

// Catmull-Rom through the points, as cubic Béziers.
const smooth = (pts) => {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
};

// A null in the series is a bucket with nothing measured: the line skips it, and starts at the first measured one.
const spark = (series) => {
  const from = series?.findIndex((v) => v != null) ?? -1;
  const s = from < 0 ? [] : series.slice(from);
  if (s.filter((v) => v != null).length < 2) return '';
  const max = Math.max(1e-9, ...s.filter((v) => v != null));
  const pts = s.map((v, i) => (v == null ? null : [2 + (i * 88) / (s.length - 1), 27 - (v / max) * 23])).filter(Boolean);
  const line = smooth(pts);
  const last = pts.at(-1);
  return `<svg class="spark" viewBox="0 0 92 30" aria-hidden="true"><path class="area" d="${line} L${last[0]},29 L2,29 Z"/><path d="${line}"/><circle cx="${last[0]}" cy="${last[1]}" r="2.4" fill="currentColor" style="color:var(--rise)"/></svg>`;
};

// The archive as a streamgraph: one layer per tracked trend, counted per day in code from the trend's terms,
// stacked around a centre line, with everything else as a faint ground layer. Labels sit at each layer's widest point.
// Text on a coloured tag: white or navy, whichever contrasts more with the tag (WCAG relative luminance).
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const inkOn = (hex) => (contrast(luminance(hex), 1) >= contrast(luminance(hex), luminance('#14213d')) ? '#ffffff' : '#14213d');
const STREAM_COLORS = ['#2b59c3', '#1f9e9a', '#7a5af8', '#5aa9e6', '#e0a106', '#d9577a', '#3f8f4f', '#8a6bd1'];
function streamgraph(trends) {
  const tl = TL;
  const layers = [...(trends?.data?.rising || []).map((t) => ({ ...t, fading: false })), ...(trends?.data?.fading || []).map((t) => ({ ...t, fading: true }))]
    .map((t) => ({ ...t, series: tl?.series[t.label] || [] }))
    .filter((t) => t.series.some((v) => v > 0)).slice(0, 8);
  // Without a trend to draw there is no scale either: the graph would be an empty box.
  if (!tl || tl.starts.length < 2 || !layers.length) return '';
  tl.days = tl.starts;
  const n = tl.days.length;
  const tracked = tl.days.map((_, i) => layers.reduce((s, l) => s + (l.series[i] || 0), 0));
  // The ground is context, not the story: never taller than the tracked layers at their peak.
  const other = tl.volume.map((v, i) => Math.max(0, v - tracked[i]));
  const gk = Math.min(0.3, (0.6 * Math.max(...tracked)) / Math.max(1, ...other));
  const ground = other.map((v) => v * gk);
  const all = [...layers, { label: '', series: ground, ground: true }];
  const totals = tl.days.map((_, i) => all.reduce((s, l) => s + (l.series[i] || 0), 0));
  const W = 1200, H = 260, maxT = Math.max(1, ...totals);
  const x = (i) => (i * W) / (n - 1);
  const k = (H * 0.9) / maxT;
  const base = totals.map((t) => H / 2 - (t * k) / 2);
  const acc = [...base];
  const shapes = [], labels = [], candidates = [];
  all.forEach((l, li) => {
    const top = tl.days.map((_, i) => [x(i), acc[i]]);
    const bottom = tl.days.map((_, i) => [x(i), (acc[i] += (l.series[i] || 0) * k)]);
    const color = l.ground ? 'var(--ground)' : l.fading ? ['#9aa3b2', '#b7bfcc', '#7f8899', '#c5cbd6'][li % 4] : STREAM_COLORS[li % STREAM_COLORS.length];
    const d = `${smooth(top)} L${bottom.at(-1)[0]},${bottom.at(-1)[1]} ${smooth([...bottom].reverse()).replace(/^M/, 'L')} Z`;
    shapes.push(`<path class="layer" d="${d}" fill="${color}"><title>${esc(l.label || 'Everything else')}: ${l.ground ? tl.volume.join(', ') : l.series.join(', ')} posts per ${UNIT_WORD[tl.unit]}</title></path>`);
    if (!l.ground) {
      let best = 0;
      l.series.forEach((v, i) => { if (v > l.series[best] || (v === l.series[best] && i > best)) best = i; });
      if (l.series[best] * k >= 20) {
        const cx = Math.min(W - 110, Math.max(110, x(best)));
        candidates.push({ color, edge: x(best) > W * 0.8 ? 'end' : x(best) < W * 0.2 ? 'start' : '', x: (cx / W) * 100, y: ((top[best][1] + bottom[best][1]) / 2 / H) * 100, text: l.label, fading: l.fading, weight: l.series[best] });
      }
    }
  });
  // Biggest layers claim their spot first; a label too close to one already placed is left to the hover title.
  for (const c of candidates.sort((a, b) => b.weight - a.weight)) {
    if (labels.some((p) => Math.abs(p.x - c.x) < 18 && Math.abs(p.y - c.y) < 9)) continue;
    labels.push(c);
  }
  const ticks = tl.days.map((d, i) => ({ d, i })).filter(({ i }) => i === 0 || i === n - 1 || (n > 6 && i % Math.ceil(n / 6) === 0 && i < n - 2));
  return `<div class="stream-wrap">
    <svg class="stream" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Topics in your archive per ${UNIT_WORD[tl.unit]}, ${esc(tickLabel(tl.unit, tl.starts[0]))} to now">
      <g class="layers">${shapes.join('')}</g>
      <line class="today" x1="${W - 1}" x2="${W - 1}" y1="0" y2="${H}" vector-effect="non-scaling-stroke"/>
    </svg>
    ${labels.map((l) => `<span class="stream-label${l.edge ? ` at-${l.edge}` : ''}" style="background:${l.color};color:${inkOn(l.color)};left:${(l.edge === 'end' ? 97 : l.edge === 'start' ? 3 : l.x).toFixed(2)}%;top:${l.y.toFixed(2)}%">${esc(l.text)}</span>`).join('')}
  </div>
  <div class="stream-legend">${layers.map((l) => `<span${labels.some((p) => p.text === l.label) ? ' class="labelled"' : ''}><i style="background:${l.fading ? '#9aa3b2' : STREAM_COLORS[all.indexOf(l) % STREAM_COLORS.length]}"></i>${esc(l.label)}</span>`).join('')}<span><i style="background:var(--ground)"></i>Everything else</span></div>
  <div class="stream-ticks">${ticks.map(({ d, i }) => `<span class="stream-tick${i === 0 ? ' first' : i === n - 1 ? ' last' : x(i) / W > 0.7 ? ' near-end' : ''}" style="left:${((x(i) / W) * 100).toFixed(2)}%">${esc(tickLabel(tl.unit, d, i === n - 1))}</span>`).join('')}</div>
  <p class="stream-scale">${esc(spanWords(tl))}</p>`;
}

// The timeline is counted from the archive each time the paper opens, so history filled in after an edition
// shows at once. A page with no archive (the demo) falls back to the counts saved with the edition.
let TL = null;
const localDayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const endOfDay = (day) => new Date(day + 'T23:59:59.999').getTime();
async function timelineFor(e) {
  if (e?.trends?.status !== 'done') return null;
  const s = await api.getSettings();
  const on = new Set((s.feeds || []).filter((f) => f.enabled !== false).map((f) => f.id));
  const posts = (await api.allPosts()).filter((p) => on.has(p.feed)).map((p) => withSaneTime(p));
  const built = posts.length ? buildTimeline(e.trends.data, posts, endOfDay(e.day)) : null;
  if (built) return built;
  const old = e.trends.timeline;
  if (!old?.days?.length) return null;
  const series = {};
  for (const t of [...(e.trends.data.rising || []), ...(e.trends.data.fading || [])]) series[t.label] = t.series || [];
  return { unit: 'day', starts: old.days.map((d) => new Date(d + 'T00:00:00').getTime()), volume: old.volume, series, spanDays: old.days.length };
}
// A trend whose own line runs against its heading is left out: its why was written for that heading.
function withCheckedTrends(e) {
  const d = e?.trends?.data;
  if (!d || !TL?.checks) return e;
  const keep = (x) => TL.checks[x.label]?.verdict !== 'contradicts';
  return { ...e, trends: { ...e.trends, data: { ...d, rising: (d.rising || []).filter(keep), fading: (d.fading || []).filter(keep) } } };
}
function spanWords(tl) {
  const d = Math.max(1, Math.round(tl.spanDays));
  const span = d < 14 ? `${d} ${d === 1 ? 'day' : 'days'}` : d < 90 ? `${Math.round(d / 7)} weeks` : `${Math.round(d / 30)} months`;
  return `${span} of archive, counted per ${UNIT_WORD[tl.unit]}`;
}

// ---------- Sections ----------
// The writer of an edition, or of a run. Editions from before there was a choice were all written by Savant.
const writtenBy = (id) => WRITERS[id] || WRITERS.subq;

function memoryStrip(e) {
  const who = writtenBy(e.writer?.id);
  const s = e.stats || {};
  const front = e.front?.usage?.prompt_tokens || e.front?.tokens || 0;
  const archive = e.trends?.usage?.prompt_tokens || s.archiveTokens || 0;
  // Codex limits a prompt by its characters, so its gauge shows the share of that limit, not of a token window.
  const filled = who.calibrated ? archive : e.trends?.tokens || s.archiveTokens || 0;
  const of = who.calibrated ? ` of ${num(who.window)} tokens` : ` tokens, ${Math.round((filled / who.window) * 100)}% of the longest prompt ${who.name} takes`;
  const pct = (v) => Math.min(100, (v / who.window) * 100).toFixed(2);
  // Counted from where the history really starts, as the graph is, so a misdated post cannot inflate it.
  const memDays = TL ? Math.max(1, Math.round(TL.spanDays)) : s.archiveDays;
  return `<div class="memory">
    <div>Today <strong>${count(s.todayPosts, 'post')}</strong> and <strong>${count(s.todayArticles, 'article')}</strong> from ${count(e.feeds?.filter((f) => f.status === 'ok').length, 'feed')}.</div>
    <div>Memory <strong>${count(memDays, 'day')}</strong>, ${count(s.archivePosts, 'post')}, ${count(s.archiveArticles, 'article')}.</div>
    <div class="gauge" title="How much of what ${who.name} can read at once the trends desk used">
      <div class="gauge-bar"><span class="used" style="width:${pct(filled)}%"></span></div>
      <div>${e.trends?.status === 'done' ? `The trends desk read <strong>${num(archive)}</strong>${of}${s.archiveDroppedPosts ? `, leaving out the oldest ${num(s.archiveDroppedPosts)} posts to fit` : ''}.` : `The archive is about <strong>${num(archive)}</strong>${of}.`}${e.front?.status === 'done' ? ` Today's paper read ${num(front)}${s.frontDroppedPosts ? `, leaving out the day's oldest ${num(s.frontDroppedPosts)} posts to fit` : ''}.` : ''}</div>
    </div>
  </div>`;
}

function askBlock(prev) {
  return `<section class="ask" id="ask">
    <form id="ask-form"><input id="ask-input" name="q" autocomplete="off" placeholder="Ask your archive, e.g. what changed in how people talk about AI agents?" aria-label="Ask a question about your whole feed archive"><button>Ask</button></form>
    <div id="ask-out">${prev ? answerHtml(prev) : ''}</div>
  </section>`;
}
function answerHtml(r, live = false) {
  // While streaming, a half-written id like "[p1" is hidden until its closing bracket arrives.
  const text = live ? r.answer.replace(/\[[pa]?\d*$/, '') : r.answer;
  const local = [];
  const number = (c) => { let k = local.indexOf(c); if (k < 0) k = local.push(c) - 1; return k + 1; };
  const refs = Object.entries(r.refs || {}).map(([id, ref]) => ({ id, ...ref }));
  const { text: t } = placeRefs(text, refs, number);
  const href = (n) => `#ask-ref-${n}`;
  const body = t.split(/\n\s*\n/).map((p) => `<p>${withSups(esc(p).replace(/\n/g, '<br>'), href)}</p>`).join('');
  const list = !live && local.length ? `<ol class="references ask-refs">${local.map((c, k) => refItem(c, k + 1, 'ask-ref')).join('')}</ol>` : '';
  return `<div class="answer${live ? ' live' : ''}"><div class="q">${esc(r.question)}</div>${body}${list}</div>`;
}

// The sources in number order, under the name of the page that first cites each. Numbers follow reading order, so
// each heading covers one run of numbers.
function referencesHtml(pages) {
  const nameOf = new Map([[1, 'Front page'], ...pages.map((p) => [p.no, p.name])]);
  const runs = [];
  for (const r of REFS.list) {
    const name = nameOf.get(Math.min(...r.pages)) || 'Front page';
    if (runs.at(-1)?.name !== name) runs.push({ name, refs: [] });
    runs.at(-1).refs.push(r);
  }
  return `<div class="references">${runs.map((g) => `<section class="ref-group"><h2 class="desk">${esc(g.name)}</h2><ol>${g.refs.map((r) => refItem(r.ref, r.n, 'ref', r.pages)).join('')}</ol></section>`).join('')}</div>`;
}

function refItem(c, n, prefix = 'ref', pages = null) {
  const what = c.kind === 'article' ? c.title : c.title || c.snippet || c.url;
  const who = [c.feed === 'Linked article' ? 'Linked article' : c.feed, c.kind === 'article' ? '' : c.author, c.time ? fmtDay(String(c.time).slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' }) : ''].filter(Boolean).join(', ');
  const on = pages ? `<span class="ref-on">${[...pages].sort((x, y) => x - y).map((p) => `<a href="#page-${p}">p.${p}</a>`).join(' ')}</span>` : '';
  return `<li id="${prefix}-${n}"><span class="ref-n">${n}</span><span class="ref-body"><a class="ref-title" href="${esc(safeUrl(c.url))}" target="_blank" rel="noopener">${esc(what || c.url)}</a><span class="ref-src">${esc(who)}</span>${on}</span></li>`;
}

function frontHtml(e) {
  const f = e.front;
  if (f?.status === 'writing' || f?.status === 'pending') return `<p class="notice" style="border-color:var(--cobalt)">The editor is reading ${num(e.stats?.todayPosts)} posts. The paper appears here when it is written.</p>`;
  if (f?.status !== 'done') return `<p class="notice">Today's paper could not be written: ${esc(f?.error || 'unknown error')}</p>`;
  const d = f.data;
  return `
    <article class="lead" id="say-lead">
      <h2 class="story-title">${esc(d.lead.title)}</h2>
      <div class="body">${paras(d.lead.body, d.lead.highlight, d.lead.cites)}</div>
    </article>
  `;
}

function story({ story: s, i, kicker }, top) {
  return `<article class="story${top ? ' top' : ''}" id="say-story-${i}">${kicker ? `<p class="kicker">${esc(kicker)}</p>` : ''}<h2 class="story-title">${esc(s.title)}</h2><div class="body">${paras(s.body, s.highlight, s.cites)}</div></article>`;
}

function pageHead(p, e) {
  const more = p.parts > 1 ? `<small>${p.part < p.parts ? `continues on page ${p.no + 1}` : `continued from page ${p.no - 1}`}</small>` : '';
  const byline = p.part === 1 && p.byline ? `<p class="page-byline">${esc(p.byline)}</p>` : '';
  return `<header class="page-head"><span>Page ${p.no}</span><h2 class="page-name">${esc(p.name)}${more}</h2><span>${esc(fmtDay(e.day, { weekday: 'long', day: 'numeric', month: 'long' }))}</span></header>${byline}`;
}

// The index on page 2: each topic with its byline and the pages it fills. An edition written before topics had
// bylines shows its headlines in the byline's place.
function indexHtml(topics, extras) {
  const byTopic = [];
  for (const p of topics) {
    if (byTopic.at(-1)?.name !== p.topic) byTopic.push({ name: p.topic, byline: p.byline, pages: [], count: 0 });
    byTopic.at(-1).pages.push(p);
    byTopic.at(-1).count += p.stories.length;
  }
  const range = (ps) => (ps.length > 1 ? `pages ${ps[0].no}–${ps.at(-1).no}` : `page ${ps[0].no}`);
  const entry = (no, name, byline, meta) => `<a class="topic-entry" href="#page-${no}"><span class="pg">${no}</span><span class="topic-text"><strong>${esc(name)}</strong><span class="byline">${esc(byline)}</span>${meta ? `<span class="meta">${esc(meta)}</span>` : ''}</span></a>`;
  return `<div class="contents">
    ${byTopic.map((t) => entry(t.pages[0].no, t.name, t.byline || t.pages.flatMap((p) => p.stories.map(({ story }) => story.title)).join(' · '), `${t.count} ${t.count === 1 ? 'story' : 'stories'}, ${range(t.pages)}`)).join('')}
    ${extras.map((p) => entry(p.no, p.name, p.blurb, '')).join('')}
  </div>`;
}

// The paper after the front page, as numbered pages: the index, each topic over as many pages as it needs, then
// the long view and the feeds.
function book(e) {
  const d = e.front?.status === 'done' ? e.front.data : null;
  const topics = d ? topicPages(d) : [];
  // Pages are written front to back so sources are numbered in reading order, and each source knows its pages.
  const pages = topics.map((p) => {
    REFS.page = p.no;
    return { no: p.no, name: p.topic, topic: p.topic, byline: p.byline, part: p.part, parts: p.parts, html: `<div class="page-stories">${p.stories.map((s, k) => story(s, k === 0)).join('')}</div>` };
  });
  let no = topics.length ? FIRST_TOPIC_PAGE + topics.length : 2;
  const extras = [];
  REFS.page = no;
  const trends = trendsPage(e).trim();
  if (trends) extras.push({ no: no++, name: 'Trends', topic: 'Trends', blurb: 'What is rising, what is new today and what is going quiet across your feeds.', html: trends });
  REFS.page = no;
  const long = longDesk(e).trim();
  if (long) extras.push({ no: no++, name: 'The long view', topic: 'The long view', blurb: 'Stories that kept developing, today against the past, voices to watch, and what your feeds are missing.', html: long });
  REFS.page = no;
  const conflicts = disagreementsHtml(d);
  if (conflicts) extras.push({ no: no++, name: 'Where sources disagree', topic: 'Where sources disagree', blurb: 'Stories your sources tell differently: the numbers, causes and verdicts that do not match.', html: conflicts });
  REFS.page = no;
  extras.push({ no: no++, name: 'Your feeds', topic: 'Your feeds', blurb: 'What each feed carried today, feed by feed.', html: feedsDesk(e) });
  if (REFS.list.length) extras.push({ no: no++, name: 'References', topic: 'References', blurb: `The ${num(REFS.list.length)} posts and articles the paper cites, numbered as they appear.`, html: referencesHtml([...pages, ...extras]) });
  const index = topics.length ? [{ no: 2, name: 'Inside today', topic: 'Index', html: indexHtml(topics, extras) }] : [];
  return [...index, ...pages, ...extras].map((x) => ({ part: 1, parts: 1, ...x }));
}

// Where the sources contradict each other on the same story: the point at issue, then each side with its sources.
function disagreementsHtml(d) {
  const list = (d?.disagreements || []).filter((x) => x.sides?.length >= 2);
  if (!list.length) return '';
  return `<p class="page-byline">Read from every post and article your feeds carried today. Each side is what that source reports, with the posts it rests on.</p>
    ${list.map((x, i) => `<section class="conflict" id="say-conflict-${i}"><p class="kicker">${esc(x.story)}</p><h3 class="conflict-point">${esc(x.point)}</h3>
      <div class="sides">${x.sides.map((s) => `<div class="side"><strong>${esc(s.source)}</strong><p>${line(s.says, s.cites)}</p></div>`).join('')}</div></section>`).join('')}`;
}

// A trend's line is drawn only when it bears out its heading (see checkTrend in history.js).
const lineOf = (x) => (TL?.checks?.[x.label]?.verdict === 'agrees' ? TL.checks[x.label].rate : null);
const TREND_KINDS = [['rising', 'rising', 'Rising', 'say-rising'], ['new_today', 'newtoday', 'New today', 'say-new'], ['fading', 'fading', 'Going quiet', 'say-fading']];

function trendsPage(e) {
  const t = e.trends;
  if (t?.status !== 'done') return '';
  const d = t.data;
  const trend = (x, cls) => `<div class="trend ${cls}"><div class="name">${esc(x.label)}</div>${cls === 'newtoday' ? '' : spark(lineOf(x))}<div class="why">${line(x.why, x.cites)}</div></div>`;
  const cols = TREND_KINDS.filter(([k]) => d[k]?.length).map(([k, cls, title, id]) => `<section id="${id}"><h2 class="desk">${title}</h2>${d[k].map((x) => trend(x, cls)).join('')}</section>`);
  if (!cols.length) return '';
  const span = TL ? `${spanWords(TL).replace(/, counted per .*/, '')}` : 'your archive';
  return `<p class="page-byline">What is rising, what is new today and what is going quiet, read across ${esc(span)}. Each line is the share of posts that mention the trend, counted only in the feeds that carry it and only from when they began; a trend too thin to measure has no line.</p>
    <div class="trend-cols">${cols.join('')}</div>
    ${d.memory_note ? `<p class="hint">${esc(d.memory_note)}</p>` : ''}`;
}

// The front page's strip: the first trend of each kind, one line each, pointing to the trends page.
function teasers(e, pageNo) {
  const d = e.trends?.status === 'done' ? e.trends.data : null;
  if (!d || !pageNo) return '';
  const items = TREND_KINDS.filter(([k]) => d[k]?.length).map(([k, cls, title]) => {
    const x = d[k].find((t) => lineOf(t)) || d[k][0];
    return `<a class="teaser ${cls}" href="#page-${pageNo}"><span class="t-kind">${title}</span><span class="t-name">${esc(x.label)}</span>${cls === 'newtoday' ? '' : spark(lineOf(x))}<span class="t-pg">p.&thinsp;${pageNo}</span></a>`;
  });
  return items.length ? `<nav class="teasers" aria-label="Trends inside">${items.join('')}</nav>` : '';
}

function longDesk(e) {
  const t = e.trends;
  if (t?.status !== 'done') return '';
  const d = t.data;
  const end = (r, cls) => (r ? `<a class="end ${cls}" href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener"><span class="when">${esc(r.feed)}, ${esc(ago(r.time))}</span>${esc(r.title || r.snippet)}</a>` : '<span class="end"></span>');
  return `<div class="long-cols">
    ${d.arcs.length ? `<h2 class="desk">Stories that kept developing</h2><p class="desk-note">Read across the whole archive, so each step is dated by when your feeds carried it.</p>
      ${d.arcs.map((a, i) => `<div class="arc" id="say-arc-${i}"><h4>${esc(a.label)}</h4><p class="summary">${esc(a.summary)}</p><ol class="beats">${a.beats.map((b) => `<li><span class="day">${esc(/^\d{4}-\d\d-\d\d$/.test(b.day) ? fmtDay(b.day, { weekday: 'short', day: 'numeric', month: 'short' }) : b.day)}</span>${b.cite ? `<a href="${esc(safeUrl(b.cite.url))}" target="_blank" rel="noopener">${esc(b.what)}</a>` : esc(b.what)}</li>`).join('')}</ol></div>`).join('')}` : ''}
    ${d.callbacks.length ? `<h2 class="desk">Today, and what came before</h2><p class="desk-note">Posts from today that answer, repeat or contradict something from earlier in the archive.</p>
      <div class="callbacks">${d.callbacks.filter((c) => c.today && c.past).map((c) => `<div class="callback">${end(c.past, 'past')}<span class="link" aria-hidden="true"></span>${end(c.today, 'now')}<p class="connection">${esc(c.connection)}</p></div>`).join('')}</div>` : ''}
    ${d.voices.length ? `<h2 class="desk">Voices to watch</h2><ul class="voices">${d.voices.map((v) => `<li><strong>${esc(v.author)}</strong>. ${line(v.pattern, v.cites)}</li>`).join('')}</ul>` : ''}
    ${d.blind_spots.length ? `<h2 class="desk" id="say-blind">What your feeds are missing</h2><ul class="blind">${d.blind_spots.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
  </div>`;
}

function feedsDesk(e) {
  const f = e.front?.data;
  const themes = new Map((f?.feeds || []).map((x) => [x.feed.toLowerCase(), x.themes]));
  return `
    <p class="page-byline">What each feed carried today, and the themes the editor read in it.</p>
    <div class="feeds">${(e.feeds || []).map((x) => `<div class="feed ${x.status === 'error' ? 'err' : ''}"><h4>${esc(x.name)}</h4><p class="feed-meta">${x.status === 'error' ? esc(x.error) : `${num(x.count)} read, ${num(x.fresh)} new`}</p>${themes.get(x.name.toLowerCase()) ? `<ul class="themes">${themes.get(x.name.toLowerCase()).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</div>`).join('')}</div>
  `;
}

function colophon(e) {
  const cost = (u) => (u ? ((u.prompt_tokens - (u.prompt_tokens_details?.cached_tokens || 0)) * 0.1 + (u.prompt_tokens_details?.cached_tokens || 0) * 0.01 + u.completion_tokens * 0.5) / 1e6 : 0);
  const who = writtenBy(e.writer?.id);
  const total = cost(e.front?.usage) + cost(e.trends?.usage);
  const dropped = (e.front?.dropped || 0) + (e.trends?.dropped || 0);
  return `<footer class="colophon">Written by ${esc(e.writer?.model && e.writer.model !== 'default' ? e.writer.model : who.harness ? who.name : 'subq-savant-1.4')}${e.finishedAt ? ` and finished ${esc(ago(e.finishedAt))}` : ''}. Today's paper took ${num(e.front?.seconds)} s to write and the trends desk ${num(e.trends?.seconds)} s. ${who.harness ? `It was written on your ${who.plan}, with no API key.` : `At list prices this edition cost about $${total.toFixed(3)}.`}
    Every link comes from your feeds: the model cites posts by id and the page looks the id up.${dropped ? ` ${dropped} citation${dropped === 1 ? '' : 's'} pointed at no post and ${dropped === 1 ? 'was' : 'were'} dropped.` : ''} Each trend line is the share of posts that mention the trend, in the feeds that carry it, from the day those feeds began; a trend whose line runs against its heading is left out.</footer>`;
}

function renderEdition(e, lastAsk) {
  const d = e.front?.data;
  resetRefs();
  const front = frontHtml(e);
  const later = book(e);
  const strip = teasers(e, later.find((p) => p.topic === 'Trends')?.no);
  const graph = streamgraph(e.trends);
  const nav = [{ no: 1, name: 'Front page', topic: 'Front page' }, ...later.filter((p) => p.part === 1).map((p) => ({ no: p.no, name: p.topic === 'Index' ? 'Index' : p.name, topic: p.topic }))];
  $('paper').innerHTML = `
    <nav class="pager" aria-label="Pages">
      <button type="button" class="turn" id="turn-back" aria-label="Previous page">‹</button>
      <div class="page-nav">${nav.map((t) => `<a href="#page-${t.no}" data-topic="${esc(t.topic)}">${esc(t.name)}</a>`).join('')}</div>
      <span class="folio" id="folio" aria-live="polite"></span>
      <button type="button" class="turn" id="turn-next" aria-label="Next page">›</button>
    </nav>
    <div class="book" id="book">
    <section class="page page-front" id="page-1" data-topic="Front page">
    <section class="hero">
      <div class="hero-text" id="say-hero">
        <p class="dateline">${esc(fmtDay(e.day))}</p>
        <h1 class="headline">${esc(d?.headline || 'Today in your feeds')}</h1>
        ${d?.dek ? `<p class="dek">${esc(d.dek)}</p>` : ''}
        <div id="listen-slot"></div>
      </div>
      ${graph ? `<figure class="stream-figure">${graph}</figure>` : ''}
    </section>
    ${strip}
    ${memoryStrip(e)}
    ${askBlock(lastAsk)}
    <div class="front-lead">${front}</div>
    <footer class="page-foot"><a href="#page-2">${later[0]?.topic === 'Index' ? 'Inside today: the index is on page 2' : 'Turn to page 2'} ›</a></footer>
    </section>
    ${later.map((p) => `<section class="page" id="page-${p.no}" data-topic="${esc(p.topic)}">${pageHead(p, e)}${p.html}<footer class="page-foot">${p.no <= later.length ? `<a href="#page-${p.no + 1}">Turn to page ${p.no + 1} ›</a>` : '<a href="#page-1">Back to the front page ›</a>'}</footer></section>`).join('')}
    </div>
    ${colophon(e)}
  `;
  PAGES = later.length + 1;
  shown = 0;
  showPage(Math.min(pageFromHash() || 1, PAGES));
  openRef();
  $('turn-back').addEventListener('click', () => turnTo(shown - 1));
  $('turn-next').addEventListener('click', () => turnTo(shown + 1));
  wireEdition(e);
  setupNarration(e);
}

// ---------- Turning pages ----------
// One page shows at a time. The address keeps the page (#page-3), so links, the back button and a reload land on
// it; the buttons, the arrow keys and a sideways swipe turn it.
let PAGES = 1;
let shown = 0;
const pageFromHash = () => { const m = /^#page-(\d+)$/.exec(location.hash); return m ? Number(m[1]) : 0; };
function showPage(n) {
  n = Math.max(1, Math.min(PAGES, n));
  const dir = shown ? Math.sign(n - shown) : 0;
  const cur = document.getElementById(`page-${n}`);
  if (!cur) return;
  for (const p of document.querySelectorAll('#book > .page')) {
    p.classList.toggle('current', p === cur);
    p.classList.remove('turn-next', 'turn-back');
  }
  if (dir) { void cur.offsetWidth; cur.classList.add(dir > 0 ? 'turn-next' : 'turn-back'); }
  for (const a of document.querySelectorAll('.page-nav a')) {
    const on = a.dataset.topic === cur.dataset.topic;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  document.querySelector('.page-nav a.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  $('folio').textContent = `Page ${n} of ${PAGES}`;
  $('turn-back').disabled = n === 1;
  $('turn-next').disabled = n === PAGES;
  if (dir && scrollY > $('book').offsetTop) scrollTo({ top: $('book').offsetTop - 60 });
  shown = n;
}
function turnTo(n) {
  n = Math.max(1, Math.min(PAGES, n));
  if (n === shown) return;
  history.pushState(null, '', `#page-${n}`);
  showPage(n);
}
addEventListener('hashchange', () => { const n = pageFromHash(); if (n) showPage(n); else openRef(); });
// A superscript links to #ref-N: open the References page there. The back button returns to the page it came from.
function openRef() {
  const m = /^#ref-(\d+)$/.exec(location.hash);
  const li = m && document.getElementById(`ref-${m[1]}`);
  const page = li?.closest('#book > .page');
  if (!page) return;
  showPage(Number(page.id.slice(5)));
  li.scrollIntoView({ block: 'center' });
}
addEventListener('popstate', () => { const n = pageFromHash(); if (n) showPage(n); else if (/^#ref-/.test(location.hash)) openRef(); else if (!location.hash) showPage(1); });
addEventListener('keydown', (ev) => {
  if (ev.altKey || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.target.closest?.('input, textarea, select, dialog[open]')) return;
  if (ev.key === 'ArrowRight') turnTo(shown + 1);
  else if (ev.key === 'ArrowLeft') turnTo(shown - 1);
});
{
  let x0 = null, y0 = 0;
  addEventListener('touchstart', (ev) => {
    x0 = ev.target.closest('#book') && !ev.target.closest('.stream-figure') ? ev.touches[0].clientX : null;
    y0 = ev.touches[0].clientY;
  }, { passive: true });
  addEventListener('touchend', (ev) => {
    if (x0 === null) return;
    const dx = ev.changedTouches[0].clientX - x0, dy = ev.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) turnTo(shown + (dx < 0 ? 1 : -1));
    x0 = null;
  }, { passive: true });
}

// ---------- Read aloud ----------
let narrator = null;
async function setupNarration(e) {
  narrator?.pause();
  narrator = null;
  const slot = $('listen-slot');
  const script = buildScript(e);
  if (!globalThis.speechSynthesis || !script.length || !slot) { $('player').hidden = true; return; }
  slot.innerHTML = `<button class="listen-btn" id="listen" aria-describedby="listen-len"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4.5v11l9-5.5z"/></svg>Listen to today's paper</button><span class="listen-len" id="listen-len">about ${minutesOf(script)} min</span>`;
  const voices = await voicesReady();
  const n = new Narrator(script, { onChange: renderPlayer, onSentence: followSentence });
  n.voice = pickVoice(voices, localStorage.getItem('voice'));
  n.rate = Number(localStorage.getItem('rate')) || 1;
  narrator = n;
  $('voice').innerHTML = voices
    .filter((v) => v.lang.split('-')[0] === (n.voice?.lang || 'en').split('-')[0])
    .map((v) => `<option value="${esc(v.voiceURI)}" ${v === n.voice ? 'selected' : ''}>${esc(v.name.replace(/\s*\(.*\)$/, ''))}${v.localService ? '' : ' (online)'}</option>`).join('');
  $('rate').value = String(n.rate);
  $('listen').addEventListener('click', () => { $('player').hidden = false; n.play(); });
  renderPlayer(n);
}

// The sentence being spoken is highlighted on the page, found by lining the spoken text up with the story's text.
const spoken = globalThis.Highlight && globalThis.CSS?.highlights ? new Highlight() : null;
if (spoken) CSS.highlights.set('spoken', spoken);
let follow = null;
function textIndex(el) {
  const nodes = [];
  let text = '';
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (t) => (t.parentElement.closest('.cites, sup.ref, svg, button, details, #listen-slot, .spark') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let t; (t = walker.nextNode()); ) { nodes.push({ node: t, start: text.length }); text += t.textContent + "\n"; }
  return { nodes, text };
}
function pointAt(idx, pos) {
  let lo = 0, hi = idx.nodes.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (idx.nodes[mid].start <= pos) lo = mid; else hi = mid - 1; }
  return [idx.nodes[lo].node, pos - idx.nodes[lo].start];
}
function followSentence(n, at, text) {
  if (n !== narrator || !spoken) return;
  const anchor = n.script[at.part]?.anchor;
  if (follow?.anchor !== anchor || follow.part !== at.part) {
    const el = $(anchor);
    if (!el) { follow = null; spoken.clear(); return; }
    // Reading moves through the paper, so the page under the voice turns with it.
    const page = el.closest('#book > .page');
    if (page && !page.classList.contains('current')) turnTo(Number(page.id.slice(5)));
    const idx = textIndex(el);
    follow = { anchor, part: at.part, idx, dTok: tokens(idx.text), from: 0, spans: {} };
  }
  // A sentence spoken again (after a speed or voice change) keeps the place it found the first time.
  const span = (follow.spans[at.sentence] ??= sentenceSpan(text, follow.dTok, follow.from));
  spoken.clear();
  if (!span) return;
  follow.from = span[1] + 1;
  const range = document.createRange();
  range.setStart(...pointAt(follow.idx, follow.dTok[span[0]].start));
  range.setEnd(...pointAt(follow.idx, follow.dTok[span[1]].end));
  spoken.add(range);
  const r = range.getBoundingClientRect();
  const bottom = innerHeight - ($('player').offsetHeight + 40);
  if (r.bottom > bottom || r.top < 70) scrollBy({ top: r.top - innerHeight * 0.35, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

let lastAnchor = null;
function renderPlayer(n) {
  if (n !== narrator) return;
  const part = n.current;
  $('player-toggle').setAttribute('aria-label', n.playing ? 'Pause' : 'Play');
  $('player-toggle').dataset.state = n.playing ? 'playing' : 'paused';
  $('player-now').textContent = part ? part.title : '';
  $('player-pos').textContent = `${n.part + 1} of ${n.script.length}`;
  $('player-bar').style.width = `${((n.part + n.sentence / Math.max(1, part?.sentences.length || 1)) / n.script.length) * 100}%`;
  const anchor = part && (n.playing || n.part > 0 || n.sentence > 0) ? part.anchor : null;
  if (!n.playing || anchor !== lastAnchor) spoken?.clear();
  if (anchor !== lastAnchor) {
    document.querySelector('.speaking')?.classList.remove('speaking');
    if (anchor) {
      const el = $(anchor);
      el?.classList.add('speaking');
      el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    }
    lastAnchor = anchor;
  }
}

function wirePlayer() {
  $('player-toggle').addEventListener('click', () => narrator?.toggle());
  $('player-prev').addEventListener('click', () => narrator?.jump(-1));
  $('player-next').addEventListener('click', () => narrator?.jump(1));
  $('player-close').addEventListener('click', () => { narrator?.stop(); $('player').hidden = true; });
  $('rate').addEventListener('change', () => { localStorage.setItem('rate', $('rate').value); narrator?.setRate(Number($('rate').value)); });
  $('voice').addEventListener('change', async () => {
    localStorage.setItem('voice', $('voice').value);
    narrator?.setVoice((await voicesReady()).find((v) => v.voiceURI === $('voice').value) || null);
  });
  document.addEventListener('keydown', (ev) => {
    if ($('player').hidden || ev.target.closest('input, textarea, select, button, [contenteditable]')) return;
    if (ev.key === ' ') { ev.preventDefault(); narrator?.toggle(); }
    else if (ev.key === 'ArrowRight' && ev.altKey) narrator?.jump(1);
    else if (ev.key === 'ArrowLeft' && ev.altKey) narrator?.jump(-1);
  });
  addEventListener('pagehide', () => speechSynthesis?.cancel());
}

function wireEdition(e) {
  $('ask-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = $('ask-input').value.trim();
    if (!q) return;
    const out = $('ask-out');
    const who = writtenBy(writerOf(await api.getSettings()));
    const btn = ev.submitter || $('ask-form').querySelector('button');
    btn.disabled = true;
    out.innerHTML = `<p class="working">${who.name} is reading your archive to answer…</p>`;
    try {
      let streaming = false;
      const r = await api.ask(q, (ev2) => {
        if (ev2.answer !== undefined) {
          streaming = true;
          out.innerHTML = answerHtml({ question: q, answer: ev2.answer, refs: ev2.refs }, true);
          return;
        }
        if (streaming) return;
        if (ev2.reasoned) out.innerHTML = `<p class="working">Reading the archive. ${num(ev2.reasoned)} characters of reasoning so far…</p>`;
        if (ev2.waiting) out.innerHTML = `<p class="working">${who.service} is busy (${esc(ev2.waiting)}). Retrying…</p>`;
      });
      sessionStorage.setItem(`ask:${e.day}`, JSON.stringify(r));
      out.innerHTML = answerHtml(r);
    } catch (err) {
      out.innerHTML = `<p class="notice">${esc(err.message || err)}</p>`;
    } finally { btn.disabled = false; }
  });
}

// ---------- Press room ----------
// The card shown while a paper is written: what is happening now in one caption, a bar per step, and the last
// steps finished. The engine sends counts and desk stages; the clocks tick here, between its messages.
const DESK = {
  front: { name: "Today's paper", reads: "today's news", thinks: "today's stories and how to lay them out over the pages", writes: "today's paper (front page, index and topic pages)", done: "Today's paper written" },
  trends: { name: 'Trends and long view', reads: 'your whole archive', thinks: 'what is rising and fading', writes: 'the trends and the long view', done: 'Trends and the long view written' },
};
const shortTok = (t) => (t >= 1e6 ? `${(t / 1e6).toFixed(1)}M` : t >= 1000 ? `${Math.round(t / 1000)}k` : num(t));
const clock = (since) => { const s = Math.max(0, Math.floor((Date.now() - since) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
function deskLine(k, d, run) {
  const w = DESK[k];
  if (!d) return '';
  const who = writtenBy(run.writer);
  return {
    sending: `${who.name} is reading ${shortTok(d.tokens)} tokens of ${w.reads}`,
    reasoning: `${who.name} is thinking about ${w.thinks}: ${num(d.reasoned)} characters of reasoning so far`,
    writing: `${who.name} is writing ${w.writes}: ${num(d.written)} characters so far`,
    retrying: `${who.service} is busy${run.waiting ? ` (it answered ${run.waiting})` : ''}; trying ${w.thinks} again`,
    done: w.done,
    failed: `${w.name} could not be written`,
  }[d.stage] || '';
}
function captionOf(run) {
  if (run.phase === 'done') return 'The paper is ready';
  if (run.phase !== 'savant') return run.caption || 'Getting ready';
  const desks = run.desks || {};
  const live = ['front', 'trends'].filter((k) => desks[k] && !['done', 'failed'].includes(desks[k].stage));
  // Follow one desk at a time (today's paper first) so the caption does not swap between the two as each streams.
  const k = live[0];
  return k ? deskLine(k, desks[k], run) : 'Laying out the pages';
}
// The card is built once per run and then patched in place, so the bars, the dots and the pulse keep moving and a
// count that grows only changes its digits. The caption fades in only when the action changes, not its numbers; the
// screen-reader line is told only then too.
const shapeOf = (text) => text.replace(/[\d,.]+[kM]?/g, '#');
let pressShape = '';
let pressLogTop = 0;
function pressSkeleton(el) {
  el.dataset.mode = 'live';
  el.innerHTML = `<div class="press-card live">
    <div class="press-top"><span class="press-dot" aria-hidden="true"></span><strong>On the press</strong><span class="tick" data-k="clock"></span><span class="hint">${HOSTS_RUNS ? 'Keep this tab open until the paper is printed.' : 'You can close this tab; the paper keeps printing without it.'}</span></div>
    <p class="caption"><span data-k="caption"></span><span class="dots" aria-hidden="true"></span></p>
    <span class="sr-only" aria-live="polite" data-k="said"></span>
    <div class="steps">${[0, 1, 2, 3].map((i) => `<div class="step wait" data-step="${i}"><span class="label"></span><span class="bar bar-empty"><i></i></span><span class="n"><span data-k="detail"></span> <span class="tick" data-k="tick"></span></span></div>`).join('')}</div>
    <ol class="press-log" hidden></ol>
  </div>`;
}
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const replay = (node, cls) => { node.classList.remove(cls); void node.offsetWidth; node.classList.add(cls); };
function renderPress(run) {
  const el = $('press');
  const live = run && run.state === 'running' && Date.now() - (run.updatedAt || 0) < 120000;
  $('run-now').disabled = !!live;
  if (run?.state === 'error' && run.error) {
    el.hidden = false;
    el.dataset.mode = 'error';
    el.innerHTML = `<div class="press-card"><div class="error">The last run stopped: ${esc(run.error)}</div></div>`;
    return;
  }
  if (!live) { el.hidden = true; el.dataset.mode = ''; pressShape = ''; pressLogTop = 0; return; }
  if (el.dataset.mode !== 'live') pressSkeleton(el);
  el.hidden = false;
  const order = ['harvest', 'articles', 'savant', 'done'];
  const at = Math.max(0, order.indexOf(run.phase));
  const c = run.counts || {};
  const desks = run.desks || {};
  const k = (root, key) => root.querySelector(`[data-k="${key}"]`);

  const clockEl = k(el, 'clock');
  if (run.startedAt) { clockEl.dataset.since = run.startedAt; setText(clockEl, clock(run.startedAt)); }

  const caption = captionOf(run);
  setText(k(el, 'caption'), caption);
  if (shapeOf(caption) !== pressShape) {
    pressShape = shapeOf(caption);
    replay(el.querySelector('.caption'), 'fresh');
    setText(k(el, 'said'), caption);
  }

  // Each step: its state, its bar (a fraction, or 'run' for a read whose length is unknown), its words and a clock.
  const steps = [
    { label: 'Reading feeds', state: at > 0 ? 'ok' : at === 0 ? 'on' : 'wait', pct: run.phase === 'harvest' && run.total ? run.done / run.total : 0,
      detail: at === 0 ? `${num(run.done || 0)} of ${num(run.total || 0)} feeds, ${num(c.posts || 0)} posts, ${num(c.fresh || 0)} new` : `${num(c.posts || 0)} posts, ${num(c.fresh || 0)} new` },
    { label: 'Opening linked articles', state: at > 1 ? 'ok' : at === 1 ? 'on' : 'wait', pct: run.phase === 'articles' && run.total ? run.done / run.total : 0,
      detail: at === 1 ? `${num(run.done || 0)} of ${num(run.total || 0)}, ${num(c.articles || 0)} readable` : at > 1 ? `${num(c.articles || 0)} readable` : 'Waiting' },
    ...['front', 'trends'].map((key) => {
      const d = desks[key];
      const state = !d ? 'wait' : d.stage === 'done' ? 'ok' : d.stage === 'failed' ? 'bad' : 'on';
      const detail = !d ? 'Waiting' : d.stage === 'done' ? 'Done' : d.stage === 'failed' ? 'Failed'
        : { sending: `Reading ${shortTok(d.tokens)} tokens`, reasoning: `Thinking, ${num(d.reasoned)} characters`, writing: `Writing, ${num(d.written)} characters`, retrying: 'Retrying' }[d.stage] || '';
      return { label: DESK[key].name, state, pct: 0, run: state === 'on', detail, since: state === 'on' ? d.startedAt : null };
    }),
  ];
  steps.forEach((st, i) => {
    const node = el.querySelector(`[data-step="${i}"]`);
    const cls = `step ${st.state}`;
    if (node.className !== cls) node.className = cls;
    setText(node.querySelector('.label'), st.label);
    const barState = st.state === 'ok' ? 'full' : st.state === 'on' ? (st.run ? 'run' : 'fill') : 'empty';
    const bar = node.querySelector('.bar');
    if (bar.className !== `bar bar-${barState}`) bar.className = `bar bar-${barState}`;
    bar.firstElementChild.style.width = barState === 'fill' ? `${Math.round(st.pct * 100)}%` : '';
    setText(k(node, 'detail'), st.detail);
    const tick = k(node, 'tick');
    if (st.since) { tick.dataset.since = st.since; setText(tick, clock(st.since)); } else { delete tick.dataset.since; setText(tick, ''); }
  });

  // The log changes only when a step finishes; then the newest line fades in and the rest stay still.
  const top = run.log?.at(-1)?.at || 0;
  if (top !== pressLogTop) {
    pressLogTop = top;
    const ol = el.querySelector('.press-log');
    ol.hidden = !run.log?.length;
    ol.innerHTML = (run.log || []).slice(-5).reverse().map((l, i) => `<li${i === 0 ? ' class="fresh"' : ''}>${esc(l.line)}</li>`).join('');
  }
}
setInterval(() => { for (const t of document.querySelectorAll('#press .tick[data-since]')) t.textContent = clock(Number(t.dataset.since)); }, 1000);

// ---------- Empty state ----------
async function renderEmpty() {
  const s = await api.getSettings();
  const w = writerOf(s);
  const ready = !setupProblem(s);
  $('paper').innerHTML = `<section class="empty">
    <h1>Your first paper is one click away.</h1>
    <p>${w ? WRITERS[w].name : 'Your chosen writer'} reads every feed you follow, then reads your whole archive again each morning to spot what is rising, fading and new.</p>
    <ol>
      <li>${ready ? (w === 'subq' ? 'Your SubQ API key is saved.' : `Your ${WRITERS[w].plan} writes the paper, through ${WRITERS[w].tool}.`) : w === 'subq' ? 'Add your SubQ API key in Settings.' : 'Choose who writes the paper in Settings: your Claude or ChatGPT plan, or a SubQ API key.'}</li>
      <li>Check the feed list in Settings. X and LinkedIn are off until you tick them; sign in to them in this browser first.</li>
      <li>Write the first paper. It takes a few minutes. After that, a new paper is written every morning.</li>
    </ol>
    <button class="cta" id="first-run">${ready ? 'Write the first paper' : 'Open settings'}</button>
  </section>`;
  $('first-run').addEventListener('click', () => (ready ? runNow() : openSettings()));
}

// ---------- Settings ----------
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'feed';
const KIND_LABEL = { rss: 'RSS', x: 'X timeline', linkedin: 'LinkedIn', web: 'Web page' };

async function renderFeedList() {
  const s = await api.getSettings();
  $('feed-list').innerHTML = (s.feeds || []).map((f, i) => `<li>
    <input type="checkbox" data-on="${i}" ${f.enabled !== false ? 'checked' : ''} aria-label="Read ${esc(f.name)}">
    <div class="meta">${esc(f.name)}<span>${esc(f.url)}</span></div>
    <span class="kind">${esc(KIND_LABEL[f.kind] || f.kind)}</span>
    <button type="button" data-del="${i}">Remove</button></li>`).join('') || '<li>No feeds yet.</li>';
  for (const b of $('feed-list').querySelectorAll('[data-del]')) b.addEventListener('click', async () => { const feeds = [...(await api.getSettings()).feeds]; feeds.splice(Number(b.dataset.del), 1); await api.saveSettings({ feeds }); renderFeedList(); renderSuggestions(); });
  for (const b of $('feed-list').querySelectorAll('[data-on]')) b.addEventListener('change', async () => { const feeds = (await api.getSettings()).feeds.map((f, i) => (i === Number(b.dataset.on) ? { ...f, enabled: b.checked } : f)); await api.saveSettings({ feeds }); });
}

// One tab per group; the tab shown survives re-rendering after an add.
let suggestTab = SUGGESTED_GROUPS[0];
async function renderSuggestions() {
  const have = new Set(((await api.getSettings()).feeds || []).map((f) => f.url.replace(/\/$/, '')));
  const added = (f) => have.has(f.url.replace(/\/$/, ''));
  const tabs = SUGGESTED_GROUPS.map((g) => {
    const n = SUGGESTED_FEEDS.filter((f) => f.group === g && added(f)).length;
    return `<button type="button" role="tab" id="suggest-tab-${slug(g)}" aria-controls="suggest-panel" aria-selected="${g === suggestTab}" tabindex="${g === suggestTab ? 0 : -1}" data-tab="${esc(g)}">${esc(g)}${n ? ` <span class="n">${n}</span>` : ''}</button>`;
  }).join('');
  const items = SUGGESTED_FEEDS.map((f, i) => [f, i]).filter(([f]) => f.group === suggestTab).map(([f, i]) => {
    const on = added(f);
    return `<li><div class="meta">${esc(f.name)} <small>${esc(f.size)}</small><span>${esc(f.why)}</span></div><button type="button" data-suggest="${i}" ${on ? 'disabled' : ''}>${on ? 'Added' : 'Add'}</button></li>`;
  }).join('');
  const note = suggestTab === 'Web pages'
    ? 'Pages without a feed. Each is opened in a background tab when the paper is written and read for its headlines.'
    : 'Sizes are what each feed adds a day, before the articles it links to.';
  $('suggested').innerHTML = `<div class="suggest-tabs" role="tablist" aria-label="Suggestion groups">${tabs}</div>
    <div id="suggest-panel" role="tabpanel" aria-labelledby="suggest-tab-${slug(suggestTab)}"><p class="hint">${esc(note)}</p><ul class="suggest-list">${items}</ul></div>`;
  const tabButtons = [...$('suggested').querySelectorAll('[role="tab"]')];
  for (const t of tabButtons) {
    t.addEventListener('click', () => { suggestTab = t.dataset.tab; renderSuggestions().then(() => $('suggested').querySelector('[aria-selected="true"]').focus()); });
    t.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      tabButtons[(tabButtons.indexOf(t) + step + tabButtons.length) % tabButtons.length].click();
    });
  }
  for (const b of $('suggested').querySelectorAll('[data-suggest]')) b.addEventListener('click', async () => {
    const f = SUGGESTED_FEEDS[Number(b.dataset.suggest)];
    await addFeeds([{ name: f.name, url: f.url, kind: f.kind }]);
  });
}

// The writer section shows only what the chosen writer needs: a key for Savant, or the helper, the tool it runs and
// your sign-in for a plan.
let helperSeen = null;
async function renderWriter() {
  const s = await api.getSettings();
  const w = writerOf(s);
  $('plan-choices').hidden = !canUsePlans();
  $('safari-note').hidden = canUsePlans();
  for (const r of document.querySelectorAll('input[name="writer"]')) r.checked = r.value === w;
  $('writer-key').hidden = w !== 'subq';
  $('writer-plan').hidden = !WRITERS[w]?.harness;
  if (!WRITERS[w]?.harness) return;
  const who = WRITERS[w];
  $('plan-hint').textContent = `${who.tool} must be installed on this computer and signed in with your ${who.plan}. Morning Paper runs it with its tools switched off and never sees your sign-in. The text of your feeds goes to ${who.service}, and each paper counts towards your plan's limits.`;
  const found = (w === 'codex' && helperSeen?.codex?.models) || [];
  const usual = found.find((m) => m.id === helperSeen.codex.usual)?.name;
  const listed = [...who.models.map((m) => (m.id === 'default' && usual ? { ...m, name: `${usual} (default)` } : m)), ...found.filter((m) => m.id !== helperSeen.codex.usual || m.id === modelOf(s))];
  const model = modelOf(s);
  if (!listed.some((m) => m.id === model)) listed.push({ id: model, name: model });
  $('model').innerHTML = listed.map((m) => `<option value="${esc(m.id)}" ${m.id === model ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  // Named by version, so a download from before an update is never the one the command runs.
  const file = `morning-paper-helper-${EXT ? chrome.runtime.getManifest().version : '<version>'}.mjs`;
  $('helper-download').download = file;
  $('helper-install').textContent = `node ~/Downloads/${file} --install ${EXT ? chrome.runtime.id : '<extension id>'}`;
  const st = $('helper-status');
  if (!helperSeen) { st.className = 'hint'; st.textContent = `Looking for the helper and ${who.tool}…`; $('helper-setup').hidden = true; return; }
  const problem = toolProblem(w, helperSeen);
  const t = helperSeen[w];
  st.className = problem ? 'notice' : 'hint ready';
  st.textContent = problem?.replace(/ Open Settings.*/, ' Follow the steps below.') || `Ready: ${who.tool} ${t.version}, signed in with your ${who.plan}${t.plan ? ` (${t.plan})` : ''}.`;
  $('helper-setup').hidden = !helperSeen.problem;
}
async function checkHelper() {
  helperSeen = null;
  await renderWriter();
  if (!WRITERS[writerOf(await api.getSettings())]?.harness) return;
  helperSeen = (await api.helper?.()) ?? { problem: 'This is the demo page, which has no helper.' };
  await renderWriter();
}

async function openSettings() {
  const s = await api.getSettings();
  $('key').value = s.key || '';
  renderWriter();
  $('interests').value = s.interests || '';
  $('time').value = s.time || '07:00';
  const c = await api.counts();
  $('archive-size').textContent = `${num(c.posts)} posts, ${num(c.articles)} articles and ${num(c.editions)} editions are stored in this browser. Older material is left out of a read only when it no longer fits the writer's window.`;
  await renderFeedList();
  await renderSuggestions();
  await renderHistorySpan();
  $('settings').showModal();
  checkHelper();
}

async function addFeeds(list) {
  const s = await api.getSettings();
  const feeds = [...(s.feeds || [])];
  for (const f of list) {
    if (feeds.some((x) => x.url === f.url)) continue;
    let id = slug(f.name);
    while (feeds.some((x) => x.id === id)) id += '-2';
    feeds.push({ id, enabled: true, ...f });
  }
  await api.saveSettings({ feeds });
  renderFeedList();
  renderSuggestions();
}

// Counted as the front page counts memory: posts of the feeds that are on, from where the history really starts.
// Posts with an impossible date are left out of the count and named, so their source can be found.
async function renderHistorySpan() {
  const s = await api.getSettings();
  const on = new Set((s.feeds || []).filter((f) => f.enabled !== false).map((f) => f.id));
  const posts = (await api.allPosts()).filter((p) => on.has(p.feed));
  const bad = posts.filter((p) => p.time && !saneTime(p.time));
  const times = posts.map((p) => withSaneTime(p)).map((p) => Date.parse(p.time || p.seen || '')).filter(Number.isFinite);
  if (!times.length) { $('history-span').textContent = 'The archive is empty.'; return; }
  const first = historyStart(times);
  const days = Math.max(1, Math.round((endOfDay(localDayOf(new Date())) - first) / 864e5));
  const name = (id) => s.feeds.find((f) => f.id === id)?.name || id;
  const badFeeds = [...new Set(bad.map((p) => name(p.feed)))];
  $('history-span').innerHTML = `The archive reaches back <strong>${num(days)} ${days === 1 ? 'day' : 'days'}</strong>, to ${esc(new Date(first).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }))}.`
    + (bad.length ? ` ${num(bad.length)} ${bad.length === 1 ? 'post carries' : 'posts carry'} an impossible date (from ${esc(badFeeds.join(', '))}); ${bad.length === 1 ? 'it is' : 'they are'} counted on the day ${bad.length === 1 ? 'it was' : 'they were'} collected.` : '');
}

const historyLog = (html) => { $('history-log').innerHTML = html; };
const reportHtml = (rows) => `<ul>${rows.map((r) => `<li><strong>${esc(r.feed)}</strong>: ${r.added ? `${num(r.added)} new posts` : 'nothing new'}${r.found > r.added ? ` (${num(r.found - r.added)} already stored)` : ''}${r.note ? `. ${esc(r.note.replace(/^./, (c) => c.toUpperCase()))}` : ''}.</li>`).join('')}</ul>`;

async function fillHistory() {
  if (!EXT) { historyLog('<p>This is the demo page. Load the extension to fill in history.</p>'); return; }
  const btn = $('history-run');
  btn.disabled = true;
  const s = await api.getSettings();
  try {
    const report = await api.backfill(
      { feeds: s.feeds || [], days: Number($('history-days').value), includeSessions: $('history-sessions').checked },
      (p) => { if (p.phase === 'backfill') historyLog(`<p>${p.done} of ${p.total} feeds done.${p.open.length ? ` Now: ${esc(p.open.join('; '))}…` : ''}</p>`); },
    );
    historyLog(reportHtml(report));
  } catch (e) {
    historyLog(`<p class="notice">${esc(e.message || e)}</p>`);
  } finally {
    btn.disabled = false;
    await renderHistorySpan();
  }
}

function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  localStorage.setItem('theme', t);
}

function wireSettings() {
  const theme = localStorage.getItem('theme') || 'system';
  for (const r of document.querySelectorAll('input[name="theme"]')) {
    r.checked = r.value === theme;
    r.addEventListener('change', () => r.checked && applyTheme(r.value));
  }
  $('history-run').addEventListener('click', fillHistory);
  $('open-settings').addEventListener('click', openSettings);
  $('save-key').addEventListener('click', async () => { await api.saveSettings({ key: $('key').value.trim() }); $('save-key').textContent = 'Saved'; setTimeout(() => ($('save-key').textContent = 'Save key'), 1500); });
  for (const r of document.querySelectorAll('input[name="writer"]')) r.addEventListener('change', async () => { await api.saveSettings({ writer: r.value }); await (helperSeen ? renderWriter() : checkHelper()); });
  $('model').addEventListener('change', async () => { const s = await api.getSettings(); await api.saveSettings({ models: { ...s.models, [writerOf(s)]: $('model').value } }); });
  $('helper-check').addEventListener('click', checkHelper);
  $('helper-copy').addEventListener('click', async () => { await navigator.clipboard.writeText($('helper-install').textContent); $('helper-copy').textContent = 'Copied'; setTimeout(() => ($('helper-copy').textContent = 'Copy'), 1500); });
  $('interests').addEventListener('change', () => api.saveSettings({ interests: $('interests').value.trim() }));
  $('time').addEventListener('change', () => api.saveSettings({ time: $('time').value || '07:00' }));
  $('add-feed').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const url = String(fd.get('url')).trim();
    const kind = String(fd.get('kind')) || guessKind(url);
    const name = String(fd.get('name')).trim() || new URL(url).hostname.replace(/^www\./, '');
    await addFeeds([{ name, url, kind }]);
    ev.target.reset();
  });
  $('opml').addEventListener('change', async () => {
    const file = $('opml').files[0];
    if (!file) return;
    const xml = await file.text();
    const list = [...xml.matchAll(/<outline\b[^>]*>/gi)].map((m) => {
      const attr = (k) => (new RegExp(`${k}\\s*=\\s*"([^"]*)"`, 'i').exec(m[0]) || [])[1];
      const url = attr('xmlUrl');
      return url ? { name: (attr('title') || attr('text') || url).replace(/&amp;/g, '&'), url: url.replace(/&amp;/g, '&'), kind: 'rss' } : null;
    }).filter(Boolean);
    await addFeeds(list);
  });
  $('clear-archive').addEventListener('click', async () => {
    if (!confirm('Delete every stored post, article and edition? The trends desk starts from nothing again. This cannot be undone.')) return;
    await api.clear();
    location.reload();
  });
  $('settings').addEventListener('close', () => boot());
}

async function runNow() {
  const r = await api.runNow();
  if (r && r.ok === false && !r.busy && EXT) renderPress(await api.getRun());
  if (!EXT) alert('This is the demo page. Load the extension in Chrome or Safari to write a real paper.');
}

// ---------- Boot ----------
let current = null;
async function boot() {
  const eds = (await api.listEditions()).sort((a, b) => b.day.localeCompare(a.day));
  const want = new URLSearchParams(location.search).get('day');
  const day = eds.some((e) => e.day === want) ? want : eds[0]?.day;
  $('edition-pick').innerHTML = eds.map((e) => `<option value="${esc(e.day)}" ${e.day === day ? 'selected' : ''}>${esc(fmtDay(e.day, { weekday: 'short', day: 'numeric', month: 'short' }))}</option>`).join('') || '<option>No editions yet</option>';
  if (!day) { current = null; await renderEmpty(); return; }
  current = await api.getEdition(day);
  TL = await timelineFor(current);
  renderEdition(withCheckedTrends(current), JSON.parse(sessionStorage.getItem(`ask:${day}`) || 'null') || (EXT ? null : current.ask));
  document.title = `${fmtDay(day, { day: 'numeric', month: 'short' })}: ${current.front?.data?.headline || 'Morning Paper'}`;
}

$('edition-pick').addEventListener('change', (ev) => { history.replaceState(null, '', `?day=${ev.target.value}`); boot(); });
$('run-now').addEventListener('click', runNow);
wireSettings();
wirePlayer();
renderPress(await api.getRun());
let lastPhase = null;
api.onRun((run) => {
  renderPress(run);
  // Re-read the edition when a desk finishes, so the front page shows before the slower trends read is done.
  const key = `${run?.phase}:${run?.state}:${run?.deskDone}`;
  if (key !== lastPhase && (run?.deskDone || run?.phase === 'done')) { lastPhase = key; boot(); }
});
await boot();
// The background page asks for a scheduled run through the address, in a new tab or an open one; any tab that loads
// offers to catch up.
async function print() {
  const reason = location.hash.match(/print=(scheduled|catch-up)/)?.[1] || 'catch-up';
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  host(await chrome.runtime.sendMessage({ type: 'run', reason }));
}
if (HOSTS_RUNS) { addEventListener('hashchange', print); print(); }
