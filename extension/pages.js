// The paper's pages after the front: one per section the editor filed stories under, in the order the sections
// first appear (the editor lists stories by importance). Each story keeps its index in front.sections, which is
// what its element id (say-story-i) uses. Editions written before sections existed land on one "More news" page.
export const UNFILED = 'More news';

// Each section carries the editor's one-line byline for it, when the edition has one.
export function sectionPages(front) {
  const pages = new Map();
  const bylines = new Map((front?.topics || []).map((t) => [String(t.section || '').trim().toLowerCase(), String(t.byline || '').trim()]));
  (front?.sections || []).forEach((story, i) => {
    const name = String(story.section || '').trim() || UNFILED;
    const key = name.toLowerCase();
    if (!pages.has(key)) pages.set(key, { name, byline: bylines.get(key) || '', stories: [] });
    pages.get(key).stories.push({ story, i });
  });
  return [...pages.values()];
}

// The numbered pages the section stories fill. Page 1 is the front and page 2 the index, so topics start on page 3.
// A page is a lead story and at least three more (PAGE_MIN), and at most PAGE_MAX. A topic too small for a page of
// its own goes, with the other small ones, onto one "More news" page, each story labelled with its topic. If those
// are still too few for a page, they join the last topic's last page, labelled the same way. A topic stays on one
// page, since scrolling a page is easier than turning one; only a topic past PAGE_MAX is split, evenly, so no page
// is left with a story or two.
export const FIRST_TOPIC_PAGE = 3;
export const PAGE_MIN = 4;
export const PAGE_MAX = 15;
const split = (stories) => {
  const parts = Math.max(1, Math.ceil(stories.length / PAGE_MAX));
  const base = Math.floor(stories.length / parts);
  const extra = stories.length % parts;
  const out = [];
  for (let p = 0, at = 0; p < parts; p++) { const n = base + (p < extra ? 1 : 0); out.push(stories.slice(at, at + n)); at += n; }
  return out;
};
const listOf = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '');
export function topicPages(front) {
  const topics = sectionPages(front);
  const groups = topics.filter((t) => t.stories.length >= PAGE_MIN).map((t) => ({ ...t, stories: [...t.stories] }));
  const small = topics.filter((t) => t.stories.length < PAGE_MIN);
  const labelled = small.flatMap((t) => t.stories.map((s) => ({ ...s, kicker: t.name }))).sort((a, b) => a.i - b.i);
  if (labelled.length >= PAGE_MIN || (labelled.length && !groups.length)) {
    groups.push({ name: UNFILED, byline: `Also today: ${listOf(small.map((t) => t.name))}.`, stories: labelled });
  } else if (labelled.length) {
    groups.at(-1).stories.push(...labelled);
  }
  const out = [];
  for (const g of groups) {
    const chunks = split(g.stories);
    chunks.forEach((stories, part) => out.push({ no: FIRST_TOPIC_PAGE + out.length, topic: g.name, byline: g.byline, part: part + 1, parts: chunks.length, stories }));
  }
  return out;
}
