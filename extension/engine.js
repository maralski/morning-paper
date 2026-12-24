// One edition, start to finish: harvest every feed, keep the posts in the archive, read the linked articles,
// then two calls to the writer you chose. The front page reads only the last day; the trends desk reads the whole
// archive, or as much of it as the writer's window holds. Everything the engine touches comes in through `deps`, so Node tests run
// the same code against real feeds and the real API.
import { pool } from './pool.js';
import { parseFeed, extractArticle } from './sources.js';
import { withSaneTime, historyStart } from './history.js';
import { localStamp, renderCorpus, frontPrompt, trendsPrompt, askPrompt, resolveCites, FRONT_SCHEMA, TRENDS_SCHEMA, measureFor, calibrate, tokensOf } from './prompts.js';
import { WRITERS } from './writers.js';

export const localDay = (d = new Date()) => {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
};

// A link to this machine or the local network is never fetched: a post could point it at a router or a dev server.
export const LOCAL_HOST = /^(localhost|.*\.(local|localhost|internal|lan|home\.arpa)|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|\[.*\])$/i;
const SKIP_ARTICLE = /(^|\.)(x\.com|twitter\.com|t\.co|linkedin\.com|lnkd\.in|youtube\.com|youtu\.be|instagram\.com|facebook\.com|tiktok\.com|bsky\.app)$/;
const MEDIA = /\.(png|jpe?g|gif|webp|mp4|mov|pdf|zip|mp3)(\?|$)/i;
const ACTION = /(log-?out|sign-?out|unsubscribe|opt-?out|confirm|verify|delete|cancel|token=|auth)/i;


// The per-kind table. Adding a kind is adding a row.
export const KINDS = {
  rss: {
    label: 'RSS or Atom',
    async harvest(feed, deps) {
      const r = await deps.fetchText(feed.url, { credentials: true });
      if (!r.ok) throw new Error(`The feed answered HTTP ${r.status}.`);
      const posts = parseFeed(r.text, feed.url);
      if (!posts) throw new Error('That URL did not return an RSS or Atom feed.');
      return posts;
    },
  },
  x: { label: 'X timeline', session: true, async harvest(feed, deps) { return (await deps.harvestTab(feed)).posts; } },
  linkedin: { label: 'LinkedIn feed', session: true, async harvest(feed, deps) { return (await deps.harvestTab(feed)).posts; } },
  web: { label: 'Web page', session: true, async harvest(feed, deps) { return (await deps.harvestTab(feed)).posts; } },
};

export function guessKind(url) {
  const h = (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } })();
  if (/^(x|twitter)\.com$/.test(h)) return 'x';
  if (/linkedin\.com$/.test(h)) return 'linkedin';
  if (/(rss|atom|feed|\.xml)/i.test(url)) return 'rss';
  return 'web';
}

const feedNamesOf = (feeds) => Object.fromEntries(feeds.map((f) => [f.id, f.name]));

function seriesFor(trends, posts, firstDay, lastDay) {
  const days = [];
  for (let d = new Date(firstDay + 'T12:00:00'); localDay(d) <= lastDay; d.setDate(d.getDate() + 1)) days.push(localDay(d));
  const idx = new Map(days.map((d, i) => [d, i]));
  const volume = days.map(() => 0);
  const dayOf = (p) => (p.time ? localDay(new Date(p.time)) : (p.seen || '').slice(0, 10));
  const hay = posts.map((p) => ({ i: idx.get(dayOf(p)), text: `${p.title || ''} ${p.text || ''}`.toLowerCase() })).filter((x) => x.i !== undefined);
  for (const h of hay) volume[h.i]++;
  const count = (terms) => {
    // Whole words only, so a term like "ai" does not count "said".
    const t = terms.map((s) => s.toLowerCase().trim()).filter((s) => s.length > 1)
      .map((s) => new RegExp(`(?<![\\p{L}\\p{N}])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u'));
    const v = days.map(() => 0);
    for (const h of hay) if (t.some((re) => re.test(h.text))) v[h.i]++;
    return v;
  };
  for (const list of [trends.rising, trends.fading]) for (const t of list || []) t.series = count(t.terms || []);
  return { days, volume };
}

export const DESK_EFFORT = { front: 'low', trends: 'high' };

// Why a front desk answer cannot be laid out as a paper, or null. The prompt asks for at least six stories, which
// a day of a hundred posts or more always has material for.
export function incompleteFront(r, todayPosts = Infinity) {
  const d = r?.data;
  if (r?.finish === 'length') return 'the answer was cut off';
  if (!d?.lead?.body) return 'no lead story';
  const stories = d.sections || [];
  const blank = stories.filter((x) => !x.title || !String(x.body || '').trim()).length;
  if (blank) return `${blank} of ${stories.length} stories left blank`;
  if (stories.length < 6 && todayPosts >= 100) return `only ${stories.length} ${stories.length === 1 ? 'story' : 'stories'}`;
  return null;
}

export async function runEdition({ feeds, key, writer = 'subq', model, interests = '', windowHours = 24, deps }) {
  const who = WRITERS[writer];
  measureFor(writer, who);
  const now = deps.now ? deps.now() : new Date();
  const day = localDay(now);
  const nowIso = now.toISOString();
  // Progress for the press card: `caption` says what is happening now, `log` the last steps finished, `counts` the
  // running totals, `desks` where each read stands. Streamed deltas arrive many times a second; they are
  // passed on at most once a second unless a desk changed stage.
  const log = [];
  const counts = { posts: 0, fresh: 0, articles: 0, unreadable: 0 };
  const desks = {};
  let lastSaid = 0;
  let lastStages = '';
  const n = (k, one, many = `${one}s`) => `${k.toLocaleString('en')} ${k === 1 ? one : many}`;
  const note = (line) => { log.push({ at: Date.now(), line }); if (log.length > 8) log.shift(); };
  const say = (o) => {
    const stages = Object.values(desks).map((d) => d.stage).join();
    const routine = o.phase === 'savant' && !o.deskDone && !o.waiting && stages === lastStages;
    if (routine && Date.now() - lastSaid < 1000) return;
    lastSaid = Date.now();
    lastStages = stages;
    deps.progress?.({ day, writer, ...o, counts: { ...counts }, desks: structuredClone(desks), log: [...log] });
  };
  const enabled = feeds.filter((f) => f.enabled !== false);
  const names = feedNamesOf(feeds);
  const prior = (await deps.store.listEditions()).filter((e) => e.day < day).sort((a, b) => b.day.localeCompare(a.day))[0];
  const priorEdition = prior ? await deps.store.getEdition(prior.day) : null;

  const edition = {
    day, startedAt: nowIso, writer: { id: writer, model }, feeds: [], stats: {},
    front: { status: 'pending' }, trends: { status: 'pending' },
  };
  // A second run the same day (a click, or the alarm after an early run) must not wipe a paper already written:
  // it saves only once its own front page is written.
  const kept = (await deps.store.getEdition(day))?.front?.status === 'done';
  const save = async () => { if (!kept || edition.front.status === 'done') await deps.store.putEdition(edition); };

  // 1. Harvest. One feed failing never stops the others.
  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  const reading = {
    rss: (f) => `Fetching the feed from ${f.name}`,
    x: () => 'Scrolling your X timeline in a background window',
    linkedin: () => 'Scrolling your LinkedIn feed in a background window',
    web: (f) => `Opening ${hostOf(f.url)} in a background window and reading its headlines`,
  };
  // RSS is plain fetches, six at a time. X, LinkedIn and web pages each need a window: up to three at once, and never
  // two on one site, so a signed-in timeline is not scrolled twice in parallel. The two lanes run side by side.
  const rows = [];
  let done = 0;
  const open = new Set();
  const harvestCaption = () => (open.size === 1 ? (reading[[...open][0].kind] || reading.rss)([...open][0]) : `Reading ${n(enabled.length, 'feed')} at once: ${done} done, ${open.size} open`);
  const harvestOne = async (feed) => {
    open.add(feed);
    say({ phase: 'harvest', done, total: enabled.length, caption: harvestCaption() });
    const row = { id: feed.id, name: feed.name, kind: feed.kind, status: 'ok', count: 0, fresh: 0 };
    try {
      const got = await KINDS[feed.kind].harvest(feed, deps);
      const posts = got.map((p) => withSaneTime({ ...p, feed: feed.id, key: `${feed.id}:${p.id}`, seen: nowIso }));
      row.count = posts.length;
      row.fresh = (await deps.store.putPosts(posts)).length;
      counts.posts += row.count;
      counts.fresh += row.fresh;
      note(`${feed.name}: ${n(row.count, 'post')}, ${row.fresh} new`);
    } catch (e) {
      row.status = 'error';
      row.error = String(e.message || e);
      note(`${feed.name} could not be read: ${row.error}`);
    }
    open.delete(feed);
    done++;
    rows[enabled.indexOf(feed)] = row;
    edition.feeds = rows.filter(Boolean);
    say({ phase: 'harvest', done, total: enabled.length, caption: harvestCaption() });
    await save();
  };
  const siteOf = (f) => (f.kind === 'web' ? hostOf(f.url) : f.kind);
  const bySite = [...Map.groupBy(enabled.filter((f) => KINDS[f.kind]?.session), siteOf).values()];
  say({ phase: 'harvest', done: 0, total: enabled.length, caption: `Reading ${n(enabled.length, 'feed')}` });
  await Promise.all([
    pool(enabled.filter((f) => !KINDS[f.kind]?.session), 6, harvestOne),
    pool(bySite, deps.windows ?? 3, async (site) => { for (const f of site) await harvestOne(f); }),
  ]);

  const all = (await deps.store.allPosts()).map((p) => withSaneTime(p));
  const cutoff = now.getTime() - windowHours * 36e5;
  const enabledIds = new Set(enabled.map((f) => f.id));
  // An undated post (most web-page headlines) belongs to the run that first saw it, so a second run that day does not repeat it.
  const today = all.filter((p) => enabledIds.has(p.feed) && (p.time ? Date.parse(p.time) >= cutoff && Date.parse(p.time) <= now.getTime() + 36e5 : p.seen === nowIso));

  // 2. Read what today's posts link to. Cookies go only to the hosts of your own feeds: a timeline can link to
  // logout, unsubscribe or confirm URLs, and a signed-in GET on those would act on your account.
  const have = new Set((await deps.store.allArticles()).map((a) => a.url));
  const kindOf = Object.fromEntries(feeds.map((f) => [f.id, f.kind]));
  const feedHosts = new Set(enabled.filter((f) => f.kind === 'rss' || f.kind === 'web').map((f) => { try { return new URL(f.url).hostname.replace(/^www\./, ''); } catch { return ''; } }));
  const links = [...new Set(today.flatMap((p) => [...(kindOf[p.feed] === 'rss' || kindOf[p.feed] === 'web' ? [p.url] : []), ...(p.links || [])]))]
    .filter((u) => { try { const h = new URL(u).hostname.replace(/^www\./, ''); return !SKIP_ARTICLE.test(h) && !LOCAL_HOST.test(h) && !MEDIA.test(u) && !ACTION.test(u) && !have.has(u); } catch { return false; } })
    .slice(0, deps.maxArticles ?? 80);
  note(`Found ${n(today.length, 'post')} from the last ${windowHours} hours across ${n(enabled.length, 'feed')}`);
  say({ phase: 'articles', done: 0, total: links.length, caption: links.length ? `Opening ${n(links.length, 'linked article')}, six at a time` : 'No new linked articles to open' });
  let read = 0;
  const opened = (u, ok) => {
    if (ok) counts.articles++; else counts.unreadable++;
    say({ phase: 'articles', done: ++read, total: links.length, caption: `Reading linked articles: ${read} of ${links.length}` });
  };
  const arts = (await pool(links, 6, async (u) => {
    try {
      const r = await deps.fetchText(u, { credentials: feedHosts.has(new URL(u).hostname.replace(/^www\./, '')), timeoutMs: 15000 });
      const a = r.ok && /html/i.test(r.type || 'html') ? extractArticle(r.text, u) : null;
      const keep = a && a.text.length >= 300 ? { ...a, finalUrl: r.finalUrl || u, fetched: nowIso } : null;
      opened(u, !!keep);
      return keep;
    } catch { opened(u, false); return null; }
  })).filter(Boolean);
  if (links.length) note(`Read ${arts.length} of ${n(links.length, 'linked article')}${counts.unreadable ? `; ${counts.unreadable} ${counts.unreadable === 1 ? 'was' : 'were'} paywalled, empty or did not answer` : ''}`);
  await deps.store.putArticles(arts);
  const allArticles = await deps.store.allArticles();
  const todayLinks = new Set(today.flatMap((p) => [p.url, ...(p.links || [])]));
  const todayArticles = allArticles.filter((a) => todayLinks.has(a.url));

  edition.stats = { todayPosts: today.length, todayArticles: todayArticles.length, archivePosts: all.length, archiveArticles: allArticles.length };
  if (!today.length) {
    edition.front = { status: 'error', error: 'No feed published anything in the last day, so there is nothing to write about. Check the feed list in Settings.' };
    edition.trends = { status: 'skipped' };
    edition.finishedAt = new Date().toISOString();
    await save();
    say({ phase: 'done' });
    return edition;
  }

  // 3. Two reads in parallel: today's paper (the last day) and the trends desk (everything).
  const render = (o) => renderCorpus({ feedNames: names, tight: who.tight, ...o });
  const front = render({ posts: today, articles: todayArticles, budget: who.front });
  const archive = render({ posts: all.filter((p) => enabledIds.has(p.feed)), articles: allArticles, budget: who.input });
  edition.stats.archiveTokens = archive.tokens;
  edition.stats.archiveFirstDay = archive.firstDay;
  const times = all.filter((p) => enabledIds.has(p.feed)).map((p) => Date.parse(p.time || p.seen || '')).filter(Number.isFinite);
  edition.stats.archiveDays = times.length ? Math.max(1, Math.round((Date.parse(day + 'T23:59:59') - historyStart(times)) / 864e5)) : 1;
  edition.stats.archiveDroppedPosts = archive.droppedPosts;
  edition.stats.frontDroppedPosts = front.droppedPosts;
  edition.front.status = 'writing';
  edition.trends.status = 'writing';
  await save();
  const tok = (t) => (t >= 1e6 ? `${(t / 1e6).toFixed(1)}M` : t >= 1000 ? `${Math.round(t / 1000)}k` : t.toLocaleString('en'));
  note(`Packed today's ${n(front.postCount, 'post')} and ${n(front.articleCount, 'article')} into ${tok(front.tokens)} tokens for today's paper`);
  note(`Packed ${n(edition.stats.archiveDays, 'day')} of archive into ${tok(archive.tokens)} tokens for the trends desk`);
  desks.front = { stage: 'sending', tokens: front.tokens, reasoned: 0, written: 0, startedAt: Date.now() };
  desks.trends = { stage: 'sending', tokens: archive.tokens, reasoned: 0, written: 0, startedAt: Date.now() };
  say({ phase: 'savant', caption: `Sending both reads to ${who.name}` });

  const reasoning = { front: 0, trends: 0 };
  // build(budget) returns { corpus, messages }. If the request is refused as too long (our token estimate is a
  // ratio, not a tokenizer), it is built once more at three quarters of the size.
  const call = async (desk, schema, build, budget) => {
    let { corpus, messages } = build(budget);
    try { return await callOnce(desk, messages, schema, corpus); } catch (e) {
      if (!/context|too long|too many tokens|maximum.*tokens|length/i.test(String(e.message))) throw e;
      ({ corpus, messages } = build(Math.floor(budget * 0.75)));
      return callOnce(desk, messages, schema, corpus);
    }
  };
  // On a long read the model sometimes stops early and still returns valid JSON: topics named, stories left blank (a
  // 601k-token read on 2026-12-11 came back after 237 s with one blank story). Such a front page is written once
  // more. Effort is not the cause: the same 85 feeds gave 24 complete stories at high and at low (dev/front-check.mjs).
  const callOnce = async (desk, messages, schema, corpus) => {
    const first = await callAt(desk, messages, schema, corpus, DESK_EFFORT[desk]);
    const why = desk === 'front' ? incompleteFront(first, today.length) : null;
    if (!why) return first;
    note(`Today's paper came back incomplete (${why}); writing it again`);
    const second = await callAt(desk, messages, schema, corpus, DESK_EFFORT[desk]);
    return incompleteFront(second, today.length) && !incompleteFront(first, today.length) ? first : second;
  };
  const callAt = async (desk, messages, schema, corpus, effort) => {
    const t0 = Date.now();
    const { data, usage, finish, model: used } = await deps.savant({
      writer, model, key, messages, schema, name: desk, effort, repeats: desk === 'front' ? 'front' : undefined,
      onEvent: (ev) => {
        const d = desks[desk];
        if (ev.reasoned) { reasoning[desk] = ev.reasoned; d.reasoned = ev.reasoned; d.stage = 'reasoning'; }
        if (ev.written) { d.written = ev.written; d.stage = 'writing'; }
        if (ev.waiting) d.stage = 'retrying';
        if (ev.attempt) { d.stage = 'sending'; d.tokens = corpus.tokens; }
        say({ phase: 'savant', desk, tokens: corpus.tokens, reasoning: { ...reasoning }, waiting: ev.waiting, attempt: ev.attempt });
      },
    });
    if (used) edition.writer.model = used;
    if (usage?.prompt_tokens) calibrate(messages[0].content.length, usage.prompt_tokens);
    const resolved = resolveCites(data, corpus.refs);
    return { status: 'done', data: resolved.value, dropped: resolved.stats.dropped, usage, finish, effort, seconds: Math.round((Date.now() - t0) / 1000), tokens: corpus.tokens };
  };

  const todayIdsIn = (c) => today.map((p) => c.idOfKey.get(p.key)).filter(Boolean).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const todayNote = (c) => {
    const ids = todayIdsIn(c);
    return ids.length ? `the ${ids.length} posts stamped after ${localStamp(new Date(cutoff).toISOString())} (ids ${ids[0]} to ${ids.at(-1)})` : 'none';
  };
  const priorLabels = priorEdition?.trends?.data ? [...(priorEdition.trends.data.rising || []), ...(priorEdition.trends.data.fading || [])].map((t) => t.label) : [];

  const frontFeeds = Object.fromEntries(enabled.map((f) => [f.id, f.name]));
  const buildFront = (budget) => {
    const corpus = budget === who.front ? front : render({ posts: today, articles: todayArticles, budget });
    edition.stats.frontDroppedPosts = corpus.droppedPosts;
    return { corpus, messages: frontPrompt({ corpus, day, feedNames: frontFeeds, interests }) };
  };
  const buildTrends = (budget) => {
    const corpus = budget === who.input ? archive : render({ posts: all.filter((p) => enabledIds.has(p.feed)), articles: allArticles, budget });
    edition.stats.archiveDroppedPosts = corpus.droppedPosts;
    return { corpus, messages: trendsPrompt({ corpus, day, todayIds: todayNote(corpus), priorLabels, interests }) };
  };
  const frontJob = call('front', FRONT_SCHEMA, buildFront, who.front)
    .then(async (r) => {
      // A blank story is never laid out, even when both attempts left some.
      r.data.sections = (r.data.sections || []).filter((x) => x.title && String(x.body || '').trim());
      edition.front = r;
      await save();
      const topics = new Set((r.data.sections || []).map((x) => String(x.section || '').toLowerCase())).size;
      desks.front.stage = 'done';
      note(`Today's paper written in ${r.seconds} s: ${n((r.data.sections || []).length + 1, 'story', 'stories')}${topics ? ` under ${n(topics, 'topic')}` : ''}, laid out as the front page, the index and the topic pages`);
      say({ phase: 'savant', deskDone: 'front', reasoning: { ...reasoning } });
    })
    .catch((e) => { edition.front = { status: 'error', error: String(e.message || e) }; desks.front.stage = 'failed'; note(`Today's paper could not be written: ${edition.front.error}`); say({ phase: 'savant', deskDone: 'front' }); return save(); });
  const trendsJob = call('trends', TRENDS_SCHEMA, buildTrends, who.input)
    .then((r) => {
      const scope = all.filter((p) => enabledIds.has(p.feed));
      r.timeline = seriesFor(r.data, scope, archive.firstDay || day, day);
      edition.trends = r;
      desks.trends.stage = 'done';
      note(`Trends and the long view written in ${r.seconds} s: ${(r.data.rising || []).length} rising, ${(r.data.fading || []).length} fading, ${n((r.data.arcs || []).length, 'developing story', 'developing stories')}`);
      return save().then(() => say({ phase: 'savant', deskDone: 'trends', reasoning: { ...reasoning } }));
    })
    .catch((e) => { edition.trends = { status: 'error', error: String(e.message || e) }; desks.trends.stage = 'failed'; note(`The trends desk failed: ${edition.trends.error}`); say({ phase: 'savant', deskDone: 'trends' }); return save(); });
  await Promise.all([frontJob, trendsJob]);
  edition.finishedAt = new Date().toISOString();
  await save();
  say({ phase: 'done' });
  return edition;
}

export async function askArchive({ question, feeds, key, writer = 'subq', model, deps }) {
  const who = WRITERS[writer];
  measureFor(writer, who);
  const names = feedNamesOf(feeds);
  const ids = new Set(feeds.filter((f) => f.enabled !== false).map((f) => f.id));
  const corpus = renderCorpus({ posts: (await deps.store.allPosts()).map((p) => withSaneTime(p)).filter((p) => ids.has(p.feed)), articles: await deps.store.allArticles(), feedNames: names, tight: who.tight, budget: who.input - Math.ceil(tokensOf(question) / 1000) * 1000 - 2000 });
  // The room left for a question is in whole thousands, so the next question reads the same text and finds it cached.
  // The answer streams as plain text; each piece arrives with the citations resolved so far, so the page can
  // show links while the rest is still being written.
  const refsIn = (text) => {
    const refs = {};
    for (const m of text.matchAll(/\[([pa]\d+)\]/g)) if (corpus.refs.has(m[1])) refs[m[1]] = corpus.refs.get(m[1]);
    return refs;
  };
  const onEvent = deps.onEvent || (() => {});
  const { text, usage } = await deps.savant({
    writer, model, key, messages: askPrompt({ corpus, question, day: localDay() }), effort: 'low', repeats: 'ask',
    onEvent: (ev) => onEvent(ev.text === undefined ? ev : { ...ev, answer: ev.text, refs: refsIn(ev.text) }),
  });
  return { question, answer: text, refs: refsIn(text), usage, tokens: corpus.tokens };
}
