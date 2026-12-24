// Installs Morning Paper's helper, so the extension can use your Claude or ChatGPT plan. Settings shows the command
// with your extension's id filled in:
//   node helper/install.mjs <extension id>
//   node helper/install.mjs --uninstall
// It copies host.mjs to ~/.morning-paper and tells each Chrome-family browser you have where to find it. Run it again
// when the extension asks, or after switching Node versions.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const HOST = 'com.morningpaper.helper';
const home = homedir();
const dir = join(home, '.morning-paper');
const BROWSERS = {
  darwin: ['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Canary', 'Chromium', 'BraveSoftware/Brave-Browser', 'Microsoft Edge', 'Arc/User Data'].map((b) => join(home, 'Library/Application Support', b)),
  linux: ['google-chrome', 'google-chrome-beta', 'chromium', 'BraveSoftware/Brave-Browser', 'microsoft-edge'].map((b) => join(home, '.config', b)),
}[process.platform];

const fail = (m) => { console.error(m); process.exit(1); };
if (!BROWSERS) fail('The helper runs on macOS and Linux. On this system, use a SubQ API key.');
// MORNING_PAPER_BROWSER_DIR names one browser data folder instead, for a browser kept somewhere unusual.
const found = process.env.MORNING_PAPER_BROWSER_DIR ? [process.env.MORNING_PAPER_BROWSER_DIR] : BROWSERS.filter((b) => existsSync(b));
const manifestIn = (b) => join(b, 'NativeMessagingHosts', `${HOST}.json`);

if (process.argv.includes('--uninstall')) {
  for (const b of found) rmSync(manifestIn(b), { force: true });
  // The Codex home holds a link to your sign-in; removing the link leaves the file it points to.
  for (const f of ['host.mjs', 'helper.sh', 'sessions', 'empty', 'codex']) rmSync(join(dir, f), { recursive: true, force: true });
  console.log('The helper is removed.');
  process.exit(0);
}

const id = process.argv[2] || '';
if (!/^[a-p]{32}$/.test(id)) fail('Copy the whole command from Morning Paper: Settings, then "Who writes the paper". It ends with your extension\'s id.');
if (Number(process.versions.node.split('.')[0]) < 20) fail(`Node 20 or later is needed; this is ${process.versions.node}.`);
if (!found.length) fail('No Chrome-family browser was found for this user.');

mkdirSync(dir, { recursive: true });
copyFileSync(new URL('./host.mjs', import.meta.url), join(dir, 'host.mjs'));
// Chrome starts the helper with a bare environment, so the PATH that finds claude and codex here is written down.
const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
const keep = ['PATH', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME'].filter((k) => process.env[k]).map((k) => `export ${k}=${quote(process.env[k])}\n`).join('');
const launcher = join(dir, 'helper.sh');
writeFileSync(launcher, `#!/bin/sh\n${keep}exec ${quote(process.execPath)} ${quote(join(dir, 'host.mjs'))} --serve\n`);
chmodSync(launcher, 0o755);

for (const b of found) {
  // Another copy of the extension may already use the helper; its id stays.
  let origins = [];
  try { origins = JSON.parse(readFileSync(manifestIn(b), 'utf8')).allowed_origins || []; } catch { /* first install */ }
  mkdirSync(join(b, 'NativeMessagingHosts'), { recursive: true });
  writeFileSync(manifestIn(b), JSON.stringify({
    name: HOST, description: 'Runs Claude Code or Codex for Morning Paper', path: launcher, type: 'stdio',
    allowed_origins: [...new Set([...origins, `chrome-extension://${id}/`])],
  }, null, 2) + '\n');
  console.log(`Helper installed for ${b}`);
}
console.log('Go back to Morning Paper and click "Check again".');
