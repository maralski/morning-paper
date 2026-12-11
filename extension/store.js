// The archive in IndexedDB: posts by feed:id, articles by URL, editions by day. Same interface as dev/memstore.mjs.
const open = () => new Promise((resolve, reject) => {
  const r = indexedDB.open('morning-paper', 1);
  r.onupgradeneeded = () => {
    const db = r.result;
    db.createObjectStore('posts', { keyPath: 'key' });
    db.createObjectStore('articles', { keyPath: 'url' });
    db.createObjectStore('editions', { keyPath: 'day' });
  };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

let dbp;
const db = () => (dbp ||= open());
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });

async function all(store) {
  const tx = (await db()).transaction(store);
  return req(tx.objectStore(store).getAll());
}

export const store = {
  async putPosts(posts) {
    const tx = (await db()).transaction('posts', 'readwrite');
    const os = tx.objectStore('posts');
    const fresh = [];
    const unique = [...new Map(posts.map((p) => [p.key, p])).values()];
    await Promise.all(unique.map(async (p) => {
      if ((await req(os.getKey(p.key))) === undefined) { os.put(p); fresh.push(p.key); }
    }));
    await done(tx);
    return fresh;
  },
  allPosts: () => all('posts'),
  async putArticles(arts) {
    const tx = (await db()).transaction('articles', 'readwrite');
    const os = tx.objectStore('articles');
    await Promise.all(arts.map(async (a) => { if ((await req(os.getKey(a.url))) === undefined) os.put(a); }));
    await done(tx);
  },
  allArticles: () => all('articles'),
  async putEdition(e) {
    const tx = (await db()).transaction('editions', 'readwrite');
    tx.objectStore('editions').put(structuredClone(e));
    await done(tx);
  },
  async getEdition(day) {
    return (await req((await db()).transaction('editions').objectStore('editions').get(day))) || null;
  },
  async listEditions() {
    return (await all('editions')).map((e) => ({ day: e.day, headline: e.front?.data?.headline || '' }));
  },
  async counts() {
    const d = await db();
    const count = (s) => req(d.transaction(s).objectStore(s).count());
    return { posts: await count('posts'), articles: await count('articles'), editions: await count('editions') };
  },
  async clear() {
    const tx = (await db()).transaction(['posts', 'articles', 'editions'], 'readwrite');
    for (const s of ['posts', 'articles', 'editions']) tx.objectStore(s).clear();
    await done(tx);
  },
};
