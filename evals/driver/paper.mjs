// Writes one paper the way a reader does: loads extension/ in Chrome, installs the helper with its own installer, picks
// the writer in Settings, clicks "Write today's paper" and asks the archive questions. Used by the Harbor agent
// (harbor_mp/agent.py); it also runs by itself:
//   node driver/paper.mjs --world tasks/front-page/environment/world.json --out /tmp/x --writer claude --model haiku
// Leaves in --out: result.json (the paper, the answers and what was requested), traces/ and paper.png.
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { serveWorld, urlOf } from './world.mjs';

const { values: a } = parseArgs({ options: { world: { type: 'string' }, out: { type: 'string' }, writer: { type: 'string', default: 'claude' }, model: { type: 'string', default: '' }, minutes: { type: 'string', default: '25' } } });
const world = JSON.parse(readFileSync(a.world, 'utf8'));
const repo = realpathSync(new URL('../..', import.meta.url).pathname);
const out = (mkdirSync(a.out, { recursive: true }), realpathSync(a.out));
const deadline = Date.now() + Number(a.minutes) * 60_000;

// Google's own Chrome no longer loads an extension from the command line; Chrome for Testing and Chromium do.
function findChrome() {
  if (process.env.MORNING_PAPER_CHROME) return process.env.MORNING_PAPER_CHROME;
  const caches = [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')].filter(existsSync);
  const inside = ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-linux64/chrome', 'chrome-linux/chrome'];
  const found = caches.flatMap((c) => readdirSync(c).filter((d) => /^chromium-\d+$/.test(d)).sort((x, y) => y.split('-')[1] - x.split('-')[1]).flatMap((d) => inside.map((i) => join(c, d, i)))).find(existsSync);
  if (!found) throw new Error('No Chrome for Testing found. Run `npx playwright install chromium`, or set MORNING_PAPER_CHROME.');
  return found;
}
const which = (cmd) => { try { return execFileSync('/usr/bin/which', [cmd]).toString().trim(); } catch { return ''; } };

const root = realpathSync(mkdtempSync(join(tmpdir(), 'morning-paper-eval-')));
const dirs = Object.fromEntries(['profile', 'home', 'bin'].map((d) => [d, join(root, d)]));
Object.values(dirs).forEach((d) => mkdirSync(d));
const traces = join(out, 'traces');
mkdirSync(traces, { recursive: true });
const ext = join(root, 'extension');
cpSync(join(repo, 'extension'), ext, { recursive: true });
const id = [...createHash('sha256').update(ext).digest('hex').slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');

// The helper lives in a throwaway home, so an eval never touches the one you installed. Claude finds its sign-in through
// the real home, and Codex through CODEX_HOME, which the installer writes down as it would for you.
const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
for (const tool of ['claude', 'codex']) {
  const real = which(tool);
  if (!real) continue;
  writeFileSync(join(dirs.bin, tool), `#!/bin/sh\nexec ${[process.execPath, join(repo, 'evals/driver/record.mjs'), traces, tool, real, tool === 'claude' ? homedir() : ''].map(quote).join(' ')} "$@"\n`);
  chmodSync(join(dirs.bin, tool), 0o755);
}
const installEnv = { HOME: dirs.home, PATH: `${dirs.bin}:${process.env.PATH}`, MORNING_PAPER_BROWSER_DIR: dirs.profile, CODEX_HOME: process.env.CODEX_HOME || join(homedir(), '.codex'), ...(process.env.CLAUDE_CONFIG_DIR ? { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR } : {}) };

const web = await serveWorld(world);
const chrome = spawn(findChrome(), [`--user-data-dir=${dirs.profile}`, '--remote-debugging-port=0', '--no-first-run', '--headless=new', '--use-mock-keychain', '--disable-background-networking', '--disable-component-update',
  `--host-resolver-rules=MAP * 127.0.0.1:${web.port}`, `--load-extension=${ext}`, `--disable-extensions-except=${ext}`, 'about:blank'],
{ stdio: ['ignore', 'ignore', 'pipe'], env: { HOME: dirs.home, USER: process.env.USER || '', PATH: '/usr/bin:/bin' } });
const steps = [];
const t0 = Date.now();
const log = (what) => { steps.push({ at: new Date().toISOString(), what }); console.log(`${Math.round((Date.now() - t0) / 1000)}s ${what}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const result = { task: world.name, writer: a.writer, asked: a.model || 'default', startedAt: new Date().toISOString(), commit: execFileSync('git', ['-C', repo, 'describe', '--always', '--dirty']).toString().trim(), steps, asks: [], requests: web.requests,
  posts: Object.fromEntries(world.posts.map((p) => [urlOf(world, p), p.id])) };

let code = 0;
try {
  const wsUrl = await new Promise((done, fail) => { let s = ''; chrome.stderr.on('data', (d) => { s += d; const m = /ws:\/\/\S+/.exec(s); if (m) done(m[0]); }); chrome.on('exit', () => fail(new Error(`Chrome did not start: ${s.slice(-500)}`))); });
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let n = 0;
  const pending = new Map();
  ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); pending.delete(d.id); });
  const send = (method, params = {}, sessionId) => new Promise((r) => { const i = ++n; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  await sleep(1500);
  const made = await send('Target.createTarget', { url: `chrome-extension://${id}/paper.html` });
  if (!made.result) throw new Error(`The extension did not load: ${JSON.stringify(made.error)}`);
  const { result: { sessionId } } = await send('Target.attachToTarget', { targetId: made.result.targetId, flatten: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 1400, deviceScaleFactor: 1, mobile: false }, sessionId);
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.result?.exceptionDetails) throw new Error(`In the page: ${JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails).slice(0, 500)}`);
    return r.result?.result?.value;
  };
  const until = async (what, js, ms) => { for (const end = Math.min(deadline, Date.now() + ms); Date.now() < end; await sleep(300)) { const v = await ev(js); if (v) return v; } throw new Error(`Timed out waiting for ${what}. The page says: ${await ev('document.body.innerText.slice(0, 600)')}`); };

  await until('the empty paper', `!!document.getElementById('first-run')`, 15_000);
  await ev(`document.getElementById('first-run').click()`);
  await until('Settings', `document.getElementById('settings').open`, 5000);
  await ev(`document.querySelector('input[value=${a.writer}]').click()`);
  // The command shown in Settings names the download and the extension's own id; the reader runs it in a terminal.
  const cmd = await until('the install command', `!document.getElementById('helper-setup').hidden && document.getElementById('helper-install').textContent`, 20_000);
  if (!/^node ~\/Downloads\/[\w.-]+\.mjs --install [a-p]{32}$/.test(cmd.trim())) throw new Error(`Unexpected install command: ${cmd}`);
  // Downloaded as a reader from the Chrome Web Store would, who has no extension folder to run it from.
  const downloads = join(dirs.home, 'Downloads');
  mkdirSync(downloads);
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  await ev(`document.getElementById('helper-download').click()`);
  const file = join(downloads, cmd.split(/[\s/]/).find((x) => x.endsWith('.mjs')));
  for (let i = 0; !existsSync(file); i++) { if (i > 30) throw new Error(`The helper was not downloaded as ${file}; Downloads holds: ${readdirSync(downloads)}`); await sleep(300); }
  log(execFileSync('/bin/sh', ['-c', cmd], { cwd: root, env: installEnv }).toString().trim().split('\n')[0].replace(root, '<temp>'));
  await ev(`document.getElementById('helper-check').click()`);
  result.helper = await until('the helper', `/^Ready/.test(document.getElementById('helper-status').innerText) && document.getElementById('helper-status').innerText`, 40_000);
  log(`Settings: ${result.helper}`);
  const feeds = world.feeds.map((f) => ({ id: f.id, name: f.name, kind: 'rss', url: `http://${f.host}/feed.xml`, enabled: true }));
  await ev(`(async () => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, writer: ${JSON.stringify(a.writer)}, feeds: ${JSON.stringify(feeds)}, interests: ${JSON.stringify(world.interests || '')}${a.model ? `, models: { ...settings.models, ${a.writer}: ${JSON.stringify(a.model)} }` : ''} } }); document.getElementById('settings').close(); })()`);
  await sleep(500);
  // The run keeps only its last eight lines, so they are collected as they come.
  await ev(`window.runLog = []; chrome.storage.onChanged.addListener((c) => { for (const l of c.run?.newValue?.log || []) if (!runLog.some((x) => x.at === l.at && x.line === l.line)) runLog.push(l); })`);
  const clicked = Date.now();
  let shown = 0;
  const fresh = (lines) => { const more = lines.slice(shown); shown = lines.length; return more; };
  await ev(`document.getElementById('run-now').click()`);
  log(`Asked for a paper from ${feeds.length} feeds, ${world.posts.length} posts`);
  for (;;) {
    const run = await ev(`chrome.storage.local.get('run').then((r) => r.run)`);
    for (const l of fresh(await ev('runLog'))) log(l.line);
    if (['done', 'error'].includes(run?.state) && (run.finishedAt || run.updatedAt) > clicked) { result.run = { state: run.state, error: run.error || null }; break; }
    if (Date.now() > deadline) throw new Error(`The paper was not finished in ${a.minutes} minutes: ${JSON.stringify(run).slice(0, 400)}`);
    await sleep(1000);
  }
  log(`Run ${result.run.state}${result.run.error ? `: ${result.run.error}` : ''} after ${Math.round((Date.now() - clicked) / 1000)} s`);
  result.edition = await ev(`import('./store.js').then(async ({ store }) => { const all = await store.listEditions(); return all.length ? store.getEdition(all.map((e) => e.day).sort().at(-1)) : null; })`);
  result.archived = await ev(`import('./store.js').then(({ store }) => store.counts())`);
  await sleep(1500);
  // Each page in turn, as only the open one has visible text. An empty drawing does not show in the text.
  result.page = await ev(`(async () => {
    const links = [...document.querySelectorAll('.page-nav a')], text = [];
    for (const l of links) { l.click(); await new Promise((r) => setTimeout(r, 250)); text.push(document.body.innerText); }
    links[0]?.click();
    await new Promise((r) => setTimeout(r, 250));
    const drawn = [...document.querySelectorAll('.stream')].map((x) => Math.max(0, ...[...x.querySelectorAll('.layer')].map((y) => y.getBBox().height)));
    return { title: document.title, text: text.join('\\n\\n') || document.body.innerText, pages: links.length, graphs: drawn };
  })()`);
  const shot = await send('Page.captureScreenshot', { captureBeyondViewport: false }, sessionId);
  writeFileSync(join(out, 'paper.png'), Buffer.from(shot.result.data, 'base64'));
  if (result.run.state === 'done') {
    for (const question of world.questions || []) {
      const t = Date.now();
      await ev(`sessionStorage.clear(); document.getElementById('ask-input').value = ${JSON.stringify(question)}; document.getElementById('ask-form').requestSubmit()`);
      const r = await until('an answer', `!document.querySelector('#ask-form button').disabled && (Object.keys(sessionStorage).filter((k) => k.startsWith('ask:')).map((k) => sessionStorage.getItem(k))[0] || JSON.stringify({ error: document.getElementById('ask-out').innerText }))`, 6 * 60_000);
      result.asks.push({ question, ...JSON.parse(r), seconds: Math.round((Date.now() - t) / 1000) });
      log(`Asked: ${question}`);
    }
  }
} catch (e) {
  result.error = String(e.message || e);
  log(`FAILED: ${result.error}`);
  code = 1;
} finally {
  result.finishedAt = new Date().toISOString();
  writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 1));
  chrome.removeAllListeners('exit');
  const gone = new Promise((r) => chrome.on('exit', r));
  chrome.kill();
  await Promise.race([gone, sleep(5000)]);
  web.close();
  // A Codex session kept for the cache belongs to the throwaway home, and goes with it. Its sign-in there is a link.
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
process.exit(code);
