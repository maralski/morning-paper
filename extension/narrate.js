import { topicPages } from './pages.js';

// Reads the paper aloud with the voices built into the system (Web Speech API). Speech goes one sentence at a time:
// Chrome stops some voices partway through a long utterance, and short pieces make pause, skip and resume exact.

const WPM = 165;

// The script, in reading order. Each part names the element it belongs to (`anchor`) so the page can follow along.
export function buildScript(e) {
  const parts = [];
  const f = e.front?.status === 'done' ? e.front.data : null;
  const t = e.trends?.status === 'done' ? e.trends.data : null;
  const day = new Date(e.day + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  if (f) {
    parts.push({ anchor: 'say-hero', title: 'Headline', text: `The morning paper for ${day}. ${f.headline}. ${f.dek}` });
    parts.push({ anchor: 'say-lead', title: f.lead.title, text: `${f.lead.title}. ${f.lead.body}` });
  }
  // Then page by page, as the paper is laid out: the topic pages, the trends, the long view, the disagreements.
  if (f) {
    topicPages(f).forEach((p) => {
      if (p.part === 1) parts.push({ anchor: `page-${p.no}`, title: p.topic, text: `Page ${p.no}. ${p.topic}. ${p.byline}` });
      p.stories.forEach(({ story: s, i }) => parts.push({ anchor: `say-story-${i}`, title: s.title, text: `${s.title}. ${s.body}` }));
    });
  }
  if (t) {
    if (t.rising.length) parts.push({ anchor: 'say-rising', title: 'Rising', text: `From the trends desk. Rising: ${t.rising.map((r) => `${r.label}. ${r.why}`).join(' ')}` });
    if (t.new_today.length) parts.push({ anchor: 'say-new', title: 'New today', text: `New today: ${t.new_today.map((r) => `${r.label}. ${r.why}`).join(' ')}` });
    if (t.fading.length) parts.push({ anchor: 'say-fading', title: 'Going quiet', text: `Going quiet: ${t.fading.map((r) => `${r.label}. ${r.why}`).join(' ')}` });
    t.arcs.forEach((a, i) => parts.push({ anchor: `say-arc-${i}`, title: a.label, text: `A story that kept developing: ${a.label}. ${a.summary}` }));
    if (t.blind_spots.length) parts.push({ anchor: 'say-blind', title: 'What your feeds are missing', text: `What your feeds are missing. ${t.blind_spots.join(' ')}` });
  }
  (f?.disagreements || []).filter((x) => x.sides?.length >= 2).forEach((x, i) => parts.push({ anchor: `say-conflict-${i}`, title: 'Where sources disagree', text: `${i === 0 ? 'Where sources disagree. ' : ''}${x.story}. ${x.point} ${x.sides.map((s) => `${s.source}: ${s.says}`).join(' ')}` }));
  if (parts.length) parts.push({ anchor: 'say-hero', title: 'End', text: "That's the paper." });
  return parts.map((p) => ({ ...p, sentences: sentences(clean(p.text)) }));
}

// References are for the eye: citation ids in any bracket style, bare ids, links and bare domains with a path.
const ID = '[pa]\\d{1,5}';
export const ID_GROUP = new RegExp(`\\s*[\\[(]\\s*(?:(?:see|via|ids?|cf\\.?)\\s+)?${ID}(?:\\s*(?:[,;&]|and)\\s*${ID})*\\s*[\\])]`, 'gi');
// A bare id only where a stray citation sits, at the end of a clause, so "the p53 gene" survives.
export const BARE_ID = new RegExp(`(?:,\\s*|\\s)${ID}(?:\\s*,\\s*${ID})*(?=\\s*(?:[.,;:!?]|$))`, 'g');
// For the page: the same citation ids taken out of displayed text, keeping its line breaks.
export const stripIds = (s) => String(s || '')
  .replace(ID_GROUP, '')
  .replace(BARE_ID, '')
  .replace(/[(\[]\s*[,;]*\s*[)\]]/g, '')
  .replace(/[ \t]+([.,;:!?])/g, '$1');
export const clean = (s) => String(s || '')
  .replace(/https?:\/\/\S*[^\s.,;:!?)\]]/g, '')
  .replace(/\b(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/(?:\S*[^\s.,;:!?)\]])?/gi, '')
  .replace(ID_GROUP, '')
  .replace(BARE_ID, '')
  .replace(/[(\[]\s*[,;]*\s*[)\]]/g, '')
  .replace(/\s*\n+\s*/g, ' ')
  .replace(/\s+([.,;:!?])/g, '$1')
  .replace(/([,;:])(?=[.,;:!?])/g, '')
  .replace(/\s{2,}/g, ' ')
  .trim();

// Splits on sentence ends, keeping abbreviations like "U.S." and decimals like "3.5" together, and breaks any
// sentence longer than ~220 characters at a comma or space.
export function sentences(text) {
  const raw = text.split(/(?<=[.!?]["”’)]?)\s+(?=["“‘(]?[A-Z0-9])/);
  const out = [];
  for (const piece of raw) {
    const prev = out.at(-1);
    if (prev && /(?:\b[A-Z]\.|\b(?:Mr|Ms|Mrs|Dr|St|Jr|vs|No|Inc|Corp|Co|etc)\.)$/.test(prev)) out[out.length - 1] = `${prev} ${piece}`;
    else out.push(piece);
  }
  return out.flatMap((s) => {
    if (s.length <= 220) return [s];
    const bits = [];
    let rest = s;
    while (rest.length > 220) {
      let cut = rest.lastIndexOf(', ', 220);
      if (cut < 80) cut = rest.lastIndexOf(' ', 220);
      if (cut < 1) cut = 219; // no space to break at (Chinese or Japanese text): cut at the limit
      bits.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1);
    }
    return [...bits, rest.trim()];
  }).filter(Boolean);
}

export const minutesOf = (script) => Math.max(1, Math.round(script.reduce((n, p) => n + p.text.split(/\s+/).length, 0) / WPM));

export function voicesReady() {
  const synth = globalThis.speechSynthesis;
  if (!synth) return Promise.resolve([]);
  const now = synth.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((r) => {
    const done = () => r(synth.getVoices());
    synth.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
}

// Default: Google UK English (Chrome's own voice, Female before Male). Without it, an on-device voice in the reader's language, preferring the higher-quality variants macOS ships.
export function pickVoice(voices, savedURI) {
  const saved = voices.find((v) => v.voiceURI === savedURI);
  if (saved) return saved;
  const google = ['Google UK English Female', 'Google UK English Male'].map((n) => voices.find((v) => v.name === n)).find(Boolean);
  if (google) return google;
  const lang = (navigator.language || 'en-US').toLowerCase();
  const base = lang.split('-')[0];
  const score = (v) => {
    const l = v.lang.toLowerCase();
    return (l === lang ? 4 : l.startsWith(base) ? 2 : 0) + (v.localService ? 2 : 0) + (/premium|enhanced|natural|neural/i.test(v.name) ? 3 : 0) + (v.default ? 1 : 0);
  };
  return [...voices].sort((a, b) => score(b) - score(a))[0] || null;
}

// Playback state is a position (part, sentence) plus playing or not. Pausing cancels the queue and remembers the
// position, because pause/resume is unreliable in Chrome for some voices.
export class Narrator {
  constructor(script, { onChange = () => {}, onSentence = () => {} } = {}) {
    this.onSentence = onSentence;
    this.script = script;
    this.part = 0;
    this.sentence = 0;
    this.playing = false;
    this.rate = 1;
    this.voice = null;
    this.onChange = onChange;
    this.token = 0;
  }
  get current() { return this.script[this.part]; }
  play() {
    if (!this.script.length) return;
    this.playing = true;
    this.speakFrom(++this.token);
    this.onChange(this);
  }
  pause() {
    this.playing = false;
    this.token++;
    speechSynthesis.cancel();
    this.onChange(this);
  }
  toggle() { this.playing ? this.pause() : this.play(); }
  jump(delta) {
    this.part = Math.max(0, Math.min(this.script.length - 1, this.part + delta));
    this.sentence = 0;
    if (this.playing) { this.token++; speechSynthesis.cancel(); this.speakFrom(this.token); }
    this.onChange(this);
  }
  setRate(r) { this.rate = r; this.restartSentence(); }
  setVoice(v) { this.voice = v; this.restartSentence(); }
  restartSentence() {
    if (this.playing) { this.token++; speechSynthesis.cancel(); this.speakFrom(this.token); }
    this.onChange(this);
  }
  stop() { this.pause(); this.part = 0; this.sentence = 0; this.onChange(this); }
  speakFrom(token) {
    const part = this.current;
    if (!part) { this.stop(); return; }
    const text = part.sentences[this.sentence];
    if (text === undefined) {
      if (this.part >= this.script.length - 1) { this.stop(); return; }
      this.part++;
      this.sentence = 0;
      this.onChange(this);
      return this.speakFrom(token);
    }
    const u = new SpeechSynthesisUtterance(text);
    if (this.voice) { u.voice = this.voice; u.lang = this.voice.lang; }
    u.rate = this.rate;
    const at = { part: this.part, sentence: this.sentence };
    u.onstart = () => token === this.token && this.onSentence(this, at, text);
    u.onend = () => {
      if (token !== this.token) return;
      this.sentence++;
      // A short breath between stories.
      const gap = this.sentence >= part.sentences.length ? 450 : 0;
      setTimeout(() => token === this.token && this.speakFrom(token), gap);
    };
    u.onerror = (ev) => {
      if (token !== this.token || ev.error === 'interrupted' || ev.error === 'canceled') return;
      this.sentence++;
      this.speakFrom(token);
    };
    speechSynthesis.speak(u);
  }
}

// ---------- Following along on the page ----------
// The narration and the page differ: the narration adds words ("From the trends desk"), drops references, and
// joins titles to bodies. So each spoken sentence is lined up with the page text, then walked word by word to find
// where it ends; words with no match nearby are skipped, never chased down the page.

const norm = (w) => w.toLowerCase().replace(/[’‘]/g, "'");
export function tokens(text) {
  return [...text.matchAll(/[\p{L}\p{N}](?:[\p{L}\p{N}'’.\-]*[\p{L}\p{N}])?/gu)].map((m) => ({ w: norm(m[0]), start: m.index, end: m.index + m[0].length }));
}

// Where sentence tokens `s` start in page tokens `d`: the spoken offset k and page index i whose next few tokens
// agree best. Positions at or after `from` win ties, so a repeated phrase resolves to the next occurrence.
function align(s, d, from) {
  let best = null;
  for (let k = 0; k < Math.min(s.length, 8); k++) {
    for (let i = 0; i < d.length; i++) {
      if (d[i].w !== s[k].w) continue;
      let score = 0;
      for (let m = 0; m < 5 && k + m < s.length && i + m < d.length; m++) if (s[k + m].w === d[i + m].w) score++;
      const rank = score + (i >= from ? 0.5 : 0) - k * 0.01;
      if (!best || rank > best.rank) best = { k, i, score, rank };
    }
  }
  return best && best.score >= Math.min(2, s.length) ? best : null;
}

// The page tokens a spoken sentence covers, as [first, last] indices into `d`, or null when it is not on the page.
export function sentenceSpan(sentence, d, from = 0) {
  const s = tokens(sentence);
  const a = align(s, d, from);
  if (!a) return null;
  let lastS = a.k, lastD = a.i;
  for (let si = a.k + 1; si < s.length; si++) {
    for (let j = lastD + 1; j <= lastD + (si - lastS) + 2 && j < d.length; j++) {
      if (d[j].w === s[si].w) { lastS = si; lastD = j; break; }
    }
  }
  return [a.i, lastD];
}
