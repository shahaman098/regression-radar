// Scores the website's own search on real GitHub repeats, using the list the site would have fetched
// that day. If the original is not in that list, it counts as a miss.
//   node model/evaluate-github.mjs LISTS_DIR MODEL_DIR OUT.json PROJECT_FILE...
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { textOf, scoreAll, buildKeywordIndex, keywordScores, rank } from '../src/search.js';
import { sortIntoBatches, restoreBatch } from '../src/batches.js';
import { reportText } from '../src/github.js';

const [lists, modelDir, out, ...files] = process.argv.slice(2);
const { env, pipeline } = await import(createRequire(path.join(process.cwd(), 'x.js')).resolve('@huggingface/transformers'));
env.localModelPath = `${path.dirname(path.resolve(modelDir))}/`;
env.allowRemoteModels = false;
const model = await pipeline('feature-extraction', path.basename(modelDir), { dtype: 'q8' });
async function embed(texts, maxTokens) {
  Object.defineProperty(model.tokenizer, 'model_max_length', { value: maxTokens, configurable: true });
  const rows = new Array(texts.length);
  for (const batch of sortIntoBatches(texts)) {
    const { data } = await model(batch.map((b) => b.text), { pooling: 'mean', normalize: true });
    restoreBatch(rows, batch, data, 384);
  }
  return rows;
}
const rows = [];
for (const file of files) {
  const { project, issues, repeats } = JSON.parse(fs.readFileSync(`${lists}/${file}.json`));
  const all = Object.values(issues).map((b) => ({ ...b, body: reportText(b.body) }));
  const vectors = await embed(all.map(textOf), 80);
  const at = new Map(all.map((b, i) => [b.key, i]));
  for (const q of repeats) {
    const ids = q.list.map((k) => at.get(k));
    const bugs = ids.map((i) => [all[i].key, all[i].title, all[i].body.slice(0, 300), all[i].resolved, []]);
    const packed = new Int8Array(bugs.length * 384);
    ids.forEach((i, r) => vectors[i].forEach((v, d) => { packed[r * 384 + d] = Math.round(v * 127); }));
    const report = { title: q.title, body: reportText(q.body) };
    const [v] = await embed([textOf(report)], 512);
    const cosine = scoreAll(v, packed);
    const keyword = keywordScores(report, buildKeywordIndex(bugs));
    const place = (weight) => { const r = rank({ cosine, keyword, bugs, before: q.created, take: bugs.length, weight }).findIndex((x) => x.bug[0] === q.truth); return r < 0 ? null : r + 1; };
    // The list holds GitHub's search results in its own order, then the newest fixes.
    rows.push({ project, key: q.key, truth: q.truth, searched: bugs.length, inList: q.list.includes(q.truth), place: place(undefined), placeWordsOnly: place(1000), placeGitHub: q.list.indexOf(q.truth) + 1 || null });
  }
  console.error(project, repeats.length);
}
fs.writeFileSync(out, JSON.stringify(rows));
const top = (f, k) => rows.filter((r) => r[f] && r[f] <= k).length;
console.log(JSON.stringify({ repeats: rows.length, inList: rows.filter((r) => r.inList).length, ours: [1, 3, 10].map((k) => top('place', k)), words: [1, 3, 10].map((k) => top('placeWordsOnly', k)), github: [1, 3, 10].map((k) => top('placeGitHub', k)) }));
