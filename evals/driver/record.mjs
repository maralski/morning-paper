// Stands in front of `claude` and `codex` on the helper's PATH during an eval and keeps what went in and came out, so
// a trial has a trajectory to read. The bytes pass through unchanged and the product does not know it is there.
//   record.mjs <trace folder> <tool> <real program> <HOME to restore, or ''> <the tool's own arguments...>
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [traces, tool, real, home, ...args] = process.argv.slice(2);
const env = { ...process.env, ...(home ? { HOME: home } : {}) };
const isRead = args[0] === '-p' || args[0] === 'exec';
if (!isRead) {
  spawn(real, args, { stdio: 'inherit', env }).on('close', (code) => process.exit(code ?? 1));
} else {
  const startedAt = new Date().toISOString();
  const dir = join(traces, `${startedAt.replace(/[:.]/g, '-')}-${process.pid}-${tool}`);
  mkdirSync(dir, { recursive: true });
  const after = (flag) => { const i = args.indexOf(flag); return i < 0 ? undefined : args[i + 1]; };
  const setting = (k) => args.find((a) => a.startsWith(`${k}=`))?.slice(k.length + 1);
  const file = (f) => (f && existsSync(f) ? readFileSync(f, 'utf8') : undefined);
  const unquote = (s) => { try { return JSON.parse(s); } catch { return s; } };
  // The helper deletes its temporary folder afterwards, so what Codex reads from there is copied now.
  const system = tool === 'claude' ? after('--system-prompt') : file(unquote(setting('model_instructions_file')));
  const schema = tool === 'claude' ? after('--json-schema') : file(after('--output-schema'));
  const meta = { tool, args: args.map((a) => (a.length > 400 ? `${a.slice(0, 60)}… (${a.length} characters)` : a)), startedAt, system,
    model: after('--model') || after('-m'), effort: after('--effort') || unquote(setting('model_reasoning_effort')), schema: !!schema, continued: args.includes('resume') };
  const save = (o) => writeFileSync(join(dir, 'meta.json'), JSON.stringify({ ...meta, ...o }, null, 1));
  save({});
  const child = spawn(real, args, { stdio: ['pipe', 'pipe', 'pipe'], env });
  const stdin = createWriteStream(join(dir, 'stdin.txt'));
  const events = createWriteStream(join(dir, 'events.jsonl'));
  const stderr = createWriteStream(join(dir, 'stderr.txt'));
  child.stdin.on('error', () => {});
  process.stdin.on('data', (d) => { stdin.write(d); child.stdin.write(d); }).on('end', () => { stdin.end(); child.stdin.end(); });
  // Claude repeats every finished message after streaming it in pieces; only the finished one is kept.
  let rest = '';
  const keep = (l) => { if (l && !l.startsWith('{"type":"stream_event"')) events.write(`${l}\n`); };
  child.stdout.on('data', (d) => process.stdout.write(d));
  child.stdout.setEncoding('utf8').on('data', (d) => { const lines = (rest + d).split('\n'); rest = lines.pop(); lines.forEach(keep); });
  child.stderr.on('data', (d) => { stderr.write(d); process.stderr.write(d); });
  child.on('error', (e) => { save({ endedAt: new Date().toISOString(), error: String(e) }); process.exit(1); });
  child.on('close', (code, signal) => {
    keep(rest);
    save({ endedAt: new Date().toISOString(), code, signal });
    process.exitCode = code ?? 1;
    events.end();
    stderr.end();
    process.stdin.destroy();
  });
}
