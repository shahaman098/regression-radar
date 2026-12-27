// Scores the word match alone and the word match plus AI check on the held-out set.
// Forge's hosted Claude can only be called from inside a deployed app, so this run uses another
// model through the OpenCode CLI. Prompt, shortlist and answer checks are the app's own code.
// Usage: node eval/run-heldout.mjs heldout.json out.json [model]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { analyse } from '../src/radar.js';
import { buildMessages, checkAnswer, combine, shortlist } from '../src/compare.js';

const [input, output, model = 'opencode-go/deepseek-v4.1-flash'] = process.argv.slice(2);
const cases = JSON.parse(fs.readFileSync(input));
const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-eval-'));

function ask(messages) {
  const prompt = `${messages.map((m) => m.content).join('\n\n')}\n\nDo not use tools. Reply with one JSON object and nothing else: {"earlierKey": "KEY or none", "reason": "one sentence", "newQuote": "exact words from the new report", "earlierQuote": "exact words from the earlier report"}`;
  return new Promise((resolve) => {
    const p = spawn('opencode', ['run', '-m', model], { cwd: empty, env: { ...process.env, PWD: empty } });
    let out = '';
    const timer = setTimeout(() => p.kill(), 90000);
    p.stdout.on('data', (d) => { out += d; });
    p.on('close', () => { clearTimeout(timer); const m = /\{[\s\S]*\}/.exec(out); try { resolve(JSON.parse(m[0])); } catch (e) { resolve(null); } });
    p.stdin.end(prompt);
  });
}

const queue = cases.map((c, i) => [c, i]);
const rows = [];
async function worker() {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [c, i] = next;
    const words = analyse({ ...c.bug, affects: [] }, c.fixes);
    const list = shortlist(c.fixes, words.history);
    const raw = await ask(buildMessages(c.bug, list));
    const ai = raw ? checkAnswer(raw, c.bug, list) : { status: 'unavailable' };
    const after = combine(words, ai, c.fixes);
    rows[i] = { project: c.project, kind: c.kind, bug: c.bug.key, summary: c.bug.summary, truth: c.truth, fetched: c.fixes.some((f) => f.key === c.truth), shown: list.some((f) => f.key === c.truth), before: { verdict: words.verdict, key: words.original && words.original.key }, ai, after: { verdict: after.verdict, key: after.original && after.original.key } };
  }
}
await Promise.all(Array.from({ length: 10 }, worker));
fs.writeFileSync(output, JSON.stringify(rows, null, 1));
const count = (f) => rows.filter(f).length;
const repeats = count((r) => r.kind === 'repeat');
const ordinary = count((r) => r.kind === 'ordinary');
for (const stage of ['before', 'after']) {
  const said = (r) => r[stage].verdict === 'likely';
  console.log(stage, { spoke: count(said), rightFix: count((r) => said(r) && r.kind === 'repeat' && r[stage].key === r.truth), wrongFixOnRepeat: count((r) => said(r) && r.kind === 'repeat' && r[stage].key !== r.truth), spokeOnOrdinary: count((r) => said(r) && r.kind === 'ordinary') });
}
console.log({ repeats, ordinary, answerFetched: count((r) => r.fetched), answerShown: count((r) => r.shown), refused: count((r) => r.ai.status === 'refused'), unavailable: count((r) => r.ai.status === 'unavailable') });
