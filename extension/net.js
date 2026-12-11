// Fetch as the extension: host permissions lift CORS, and cookies go only when asked for.
export async function fetchText(url, { credentials, timeoutMs = 30000 } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, { credentials: credentials ? 'include' : 'omit', signal: ac.signal, redirect: 'follow' });
    const type = r.headers.get('content-type') || '';
    const text = /text|xml|html|json|rss|atom/i.test(type) || !type ? await r.text() : '';
    return { ok: r.ok, status: r.status, text, finalUrl: r.url, type };
  } finally { clearTimeout(t); }
}
