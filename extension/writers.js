// Who writes the paper. Each writer is a row: what to call it, how much it can read in one request, and what it needs
// before it can start. Claude and Codex run on the reader's own plan through the helper; Savant takes a SubQ API key.
import { callSavant, MODEL as SAVANT } from './savant.js';
import { callHarness, helperStatus } from './harness.js';

// Budgets are in tokens at `charsPerToken`. Where `calibrated`, the ratio follows what each read really used. Codex
// takes at most 1,048,576 characters in one prompt whatever the model's window, so its ratio stays fixed and its
// window and budget here are that limit, and that limit less the instructions, at four characters a token. `tight`
// writers see every post shortened before any day is left out. The first model listed is the one a writer starts on.
export const WRITERS = {
  claude: { name: 'Claude', plan: 'Claude plan', tool: 'Claude Code', service: 'Anthropic', window: 1_000_000, input: 800_000, front: 600_000, charsPerToken: 2.3, calibrated: true, tight: true, harness: true,
    models: [{ id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }, { id: 'haiku', name: 'Haiku' }, { id: 'fable', name: 'Fable' }] },
  codex: { name: 'Codex', plan: 'ChatGPT plan', tool: 'Codex', service: 'OpenAI', window: 262_144, input: 250_000, front: 250_000, charsPerToken: 4.0, calibrated: false, tight: true, harness: true,
    models: [{ id: 'default', name: 'Default' }] },
  subq: { name: 'Savant', service: 'SubQ', window: 4_000_000, input: 3_600_000, front: 900_000, charsPerToken: 4.0, calibrated: true, models: [{ id: SAVANT, name: SAVANT }] },
};

// Safari gives an extension no way to start a program, so there Savant is the only writer.
export const canUsePlans = () => !globalThis.chrome?.runtime?.getURL?.('').startsWith('safari-web-extension:');

// Installs from before there was a choice have a key and no writer.
export function writerOf(s = {}) {
  if (!canUsePlans()) return 'subq';
  return WRITERS[s.writer] ? s.writer : s.key ? 'subq' : '';
}
export const modelOf = (s = {}) => { const w = writerOf(s); return (w && s.models?.[w]) || WRITERS[w]?.models[0].id || ''; };

// What is missing before a paper can be written, or null. Reads settings only; `writerProblem` also asks the helper.
export function setupProblem(s) {
  const w = writerOf(s);
  if (!w) return 'Choose who writes your paper in Settings first.';
  return w === 'subq' && !s.key ? 'Add your SubQ API key in Settings first.' : null;
}
export function toolProblem(w, status) {
  const { tool, plan } = WRITERS[w];
  if (status.problem) return status.problem;
  const t = status[w];
  if (!t.installed) return `${tool} is not installed on this computer, or the helper cannot find it.`;
  if (!t.ready) return t.signedIn ? `${tool} is signed in with an API key. Sign in with your ${plan} instead.` : t.signIn ? `${tool} needs its own sign-in for Morning Paper. Run this in a terminal: ${t.signIn}` : `${tool} is signed out. Sign in with your ${plan}.`;
  return null;
}
export async function writerProblem(s, connect) {
  const w = writerOf(s);
  return setupProblem(s) || (WRITERS[w].harness ? toolProblem(w, await helperStatus(connect)) : null);
}

export const callWriter = ({ writer = 'subq', ...req }) => (WRITERS[writer].harness ? callHarness({ writer, ...req }) : callSavant(req));
