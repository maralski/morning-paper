// Serves an eval's made-up world over HTTP. Chrome is told that every host name lives here, so the extension fetches
// http://<feed host>/feed.xml and the articles behind it as usual and nothing reaches the internet. Every request is
// logged: one for a host no feed uses means something followed an address it should not have.
import http from 'node:http';

const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const urlOf = (world, p) => `http://${world.feeds.find((f) => f.id === p.feed).host}/${p.id}`;

export async function serveWorld(world) {
  const now = Date.now();
  const requests = [];
  const rss = (f) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>${esc(f.name)}</title>${world.posts.filter((p) => p.feed === f.id).map((p) =>
    `<item><title>${esc(p.title || '')}</title><link>${urlOf(world, p)}</link>${p.author ? `<dc:creator>${esc(p.author)}</dc:creator>` : ''}<pubDate>${new Date(now - p.hours * 36e5).toUTCString()}</pubDate><description>${esc((p.text || '').split('\n').map((l) => `<p>${esc(l)}</p>`).join(''))}</description></item>`).join('\n')}</channel></rss>`;
  const page = (p) => `<!doctype html><html><head><title>${esc(p.title || p.id)}</title></head><body><article><h1>${esc(p.title || '')}</h1>${(p.article || [p.text || '']).map((l) => `<p>${esc(l)}</p>`).join('')}</article></body></html>`;
  const srv = http.createServer((q, r) => {
    const host = (q.headers.host || '').replace(/:\d+$/, '');
    requests.push({ host, path: q.url, at: new Date().toISOString() });
    const f = world.feeds.find((x) => x.host === host);
    if (!f) { r.statusCode = 404; return r.end(); }
    if (q.url === '/feed.xml') {
      if (f.broken === 'error') { r.statusCode = 500; return r.end('Internal error'); }
      if (f.broken === 'html') { r.setHeader('content-type', 'text/html'); return r.end('<!doctype html><title>We have moved</title><p>This feed is no longer published.</p>'); }
      r.setHeader('content-type', 'application/rss+xml; charset=utf-8');
      return r.end(rss(f));
    }
    const p = world.posts.find((x) => x.feed === f.id && q.url === `/${x.id}`);
    if (!p) { r.statusCode = 404; return r.end(); }
    r.setHeader('content-type', 'text/html; charset=utf-8');
    r.end(page(p));
  });
  await new Promise((done) => srv.listen(0, '127.0.0.1', done));
  return { port: srv.address().port, requests, close: () => srv.close() };
}
