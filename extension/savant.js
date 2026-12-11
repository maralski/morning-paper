// One streamed Savant call. With a schema the answer is strict JSON, parsed at the end; without one it is plain
// text, and each piece is passed to onEvent as it arrives (`text`). Streaming keeps the connection busy for the minutes a multi-million-token read takes,
// and lets the paper show the model's reasoning arriving. Retries only while nothing has streamed yet.
export const MODEL = 'subq-savant-1.4';
export const API = 'https://api.subq.ai/v1/chat/completions';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class SavantError extends Error {}

// A stream that sends nothing for idleMs is treated as dead (a half-open socket after sleep never ends on its own).
export async function callSavant({ key, messages, schema, name, effort = 'low', onEvent = () => {}, fetchImpl = fetch, idleMs = 10 * 60_000 }) {
  const body = JSON.stringify({
    model: MODEL,
    messages,
    reasoning_effort: effort,
    stream: true,
    stream_options: { include_usage: true },
    ...(schema ? { response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } } } : {}),
  });
  let lastStatus = '';
  for (let attempt = 1; attempt <= 7; attempt++) {
    onEvent({ attempt });
    let r;
    const ctl = new AbortController();
    let idle;
    const quiet = () => { clearTimeout(idle); idle = setTimeout(() => ctl.abort(), idleMs); };
    quiet();
    try {
      r = await fetchImpl(API, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body, signal: ctl.signal });
    } catch (e) {
      clearTimeout(idle);
      lastStatus = String(e.message || e);
      await sleep(Math.min(120000, 4000 * 2 ** attempt) * (0.75 + Math.random() / 2));
      continue;
    }
    if (!r.ok) clearTimeout(idle);
    if (r.status === 401 || r.status === 403) throw new SavantError('SubQ rejected the API key. Paste a valid key in Settings.');
    if (r.status === 429 || r.status >= 500) {
      lastStatus = `HTTP ${r.status}`;
      onEvent({ waiting: lastStatus });
      await sleep(Math.min(120000, 4000 * 2 ** attempt) * (0.75 + Math.random() / 2));
      continue;
    }
    if (!r.ok) {
      const data = await r.json().catch(() => null);
      throw new SavantError(data?.error?.message || `SubQ answered ${r.status}.`);
    }
    const started = Date.now();
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '', content = '', usage = null, reasoned = 0, finish = null;
    for (;;) {
      let chunk;
      try { chunk = await reader.read(); } catch (e) {
        clearTimeout(idle);
        if (ctl.signal.aborted) throw new SavantError(`SubQ sent nothing for ${Math.round(idleMs / 60000)} minutes after ${Math.round((Date.now() - started) / 1000)} s, so the connection was dropped (${reasoned.toLocaleString('en')} characters of reasoning, ${content.length.toLocaleString('en')} of answer).`);
        throw e;
      }
      const { value, done } = chunk;
      if (done) { clearTimeout(idle); break; }
      quiet();
      buf += value;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line.startsWith('data:') || line === 'data: [DONE]') continue;
        let d;
        try { d = JSON.parse(line.slice(5)); } catch { continue; }
        const delta = d.choices?.[0]?.delta || {};
        if (delta.reasoning) {
          reasoned += delta.reasoning.length;
          onEvent({ reasoning: delta.reasoning, reasoned });
        }
        if (delta.content) {
          content += delta.content;
          onEvent({ written: content.length, text: schema ? undefined : content });
        }
        if (d.choices?.[0]?.finish_reason) finish = d.choices[0].finish_reason;
        if (d.usage) usage = d.usage;
      }
    }
    // A stream that ends with no finish reason was closed by the server or the network, not finished by the model.
    if (!finish) throw new SavantError(`SubQ closed the connection after ${Math.round((Date.now() - started) / 1000)} s, before Savant finished (${reasoned.toLocaleString('en')} characters of reasoning, ${content.length.toLocaleString('en')} of answer).`);
    if (!schema) return { text: content, usage, finish };
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new SavantError(`Savant's answer was not valid JSON (${content.length} characters).`);
    }
    return { data: parsed, usage, finish };
  }
  throw new SavantError(`SubQ stayed unavailable after 7 attempts (${lastStatus}).`);
}
