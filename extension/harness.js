// One read by Claude Code or Codex, through the helper (helper/host.mjs). It answers in the shape callSavant does, so
// the engine does not know which one wrote the paper. Only the service worker can start the helper, so pages and the
// offscreen document reach it over a port to the worker (`relay` in sw.js passes messages both ways).
export const HOST = 'com.morningpaper.helper';
export const PORT = 'helper';
export const PROTOCOL = 1;

export class HarnessError extends Error {}

const INSTALL = 'The Morning Paper helper is not installed. Open Settings, then "Who writes the paper", and run the command shown there.';
const OUTDATED = 'The Morning Paper helper is from another version. Open Settings, then "Who writes the paper", and run the command shown there again.';
const gone = (why) => new HarnessError(/not found|forbidden/i.test(why || '') ? INSTALL : `The Morning Paper helper closed before it finished${why ? ` (${why})` : ''}.`);
const viaWorker = () => chrome.runtime.connect({ name: PORT });

// Sends one request and hands each message to `on` until it returns something other than undefined. The helper sends
// something at least every 15 s, so a longer silence means it is gone (the computer slept, the process was killed).
function request(message, on, connect, idleMs) {
  return new Promise((resolve, reject) => {
    const port = connect();
    let idle;
    const end = (settle, v) => { clearTimeout(idle); settle(v); try { port.disconnect(); } catch { /* already closed */ } };
    const quiet = () => { clearTimeout(idle); idle = setTimeout(() => end(reject, new HarnessError('The Morning Paper helper stopped answering, so the read was dropped.')), idleMs); };
    port.onMessage.addListener((m) => {
      quiet();
      if (m.type === 'gone') return end(reject, gone(m.why));
      if (m.type === 'outdated') return end(reject, new HarnessError(OUTDATED));
      if (m.type === 'error') return end(reject, new HarnessError(m.message));
      try { const r = on(m); if (r !== undefined) end(resolve, r); } catch (e) { end(reject, e); }
    });
    port.onDisconnect.addListener(() => end(reject, gone(globalThis.chrome?.runtime?.lastError?.message)));
    quiet();
    port.postMessage(message);
  });
}

// What the helper finds on this computer: { claude, codex }, or { problem } when there is no usable helper.
export async function helperStatus(connect = viaWorker) {
  try {
    const s = await request({ type: 'status' }, (m) => (m.type === 'status' ? m : undefined), connect, 60_000);
    return s.protocol === PROTOCOL ? s : { problem: OUTDATED };
  } catch (e) { return { problem: String(e.message || e) }; }
}

// The worker's side: starts a helper for one port and passes messages both ways. The open helper also keeps Chrome
// from unloading the worker during a long read.
export const direct = () => chrome.runtime.connectNative(HOST);
export function relay(port) {
  const helper = direct();
  helper.onMessage.addListener((m) => port.postMessage(m));
  helper.onDisconnect.addListener(() => { port.postMessage({ type: 'gone', why: chrome.runtime.lastError?.message || '' }); port.disconnect(); });
  port.onMessage.addListener((m) => helper.postMessage(m));
  port.onDisconnect.addListener(() => helper.disconnect());
}

// `repeats` names a read that may come again over the same material. The material ends at the first rule line: every
// line of it is a single line of text, so none can hold one.
export async function callHarness({ writer, model, messages, schema, repeats, effort = 'low', onEvent = () => {}, connect = viaWorker, idleMs = 90_000 }) {
  onEvent({ attempt: 1 });
  let content = '';
  const prompt = messages.map((m) => m.content).join('\n\n');
  const done = await request({ type: 'write', protocol: PROTOCOL, writer, model, effort, schema, repeats, prompt, stable: Math.max(0, prompt.indexOf('\n\n---\n')) }, (m) => {
    if (m.type === 'reasoned') onEvent({ reasoned: m.chars });
    else if (m.type === 'written') onEvent({ written: m.chars });
    else if (m.type === 'waiting') onEvent({ waiting: m.why });
    else if (m.type === 'text') { content += m.text; onEvent({ written: content.length, text: schema ? undefined : content }); }
    else if (m.type === 'done') return m;
    return undefined;
  }, connect, idleMs);
  const { usage, finish, model: used } = done;
  if (!schema) return { text: content, usage, finish, model: used };
  try { return { data: JSON.parse(content), usage, finish, model: used }; } catch {
    throw new HarnessError(`The answer was not valid JSON (${content.length} characters).`);
  }
}
