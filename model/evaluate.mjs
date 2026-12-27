// Scores the website's own search code (src/search.js) on real Apache bugs.
//   node model/evaluate.mjs tune DATA VECTORS MODEL_DIR KAFKA HADOOP SOLR CASSANDRA
//   node model/evaluate.mjs test DATA VECTORS MODEL_DIR IGNITE CAMEL NIFI IMPALA HDFS CALCITE GROOVY YARN
// Repeats: bugs Apache closed as a duplicate of one that was already fixed when they were filed.
// Ordinary: bugs fixed in their own right with no "duplicate" link, three for every repeat.
// Only fixes made before a bug was filed are searched, as they would have been on that day.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { textOf, scoreAll, buildKeywordIndex, keywordScores, rank } from '../src/search.js';

const [mode, data, vectors, modelDir, ...projects] = process.argv.slice(2);
const { env, pipeline } = await import(createRequire(path.join(process.cwd(), 'x.js')).resolve('@huggingface/transformers'));
env.localModelPath = `${path.dirname(path.resolve(modelDir))}/`;
env.allowRemoteModels = false;
const model = await pipeline('feature-extraction', path.basename(modelDir), { dtype: 'q8' });

let seed = 42;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const sample = (list, n) => { const a = [...list]; for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); };

const rows = [];
for (const project of projects) {
  const { fixed, repeats } = JSON.parse(fs.readFileSync(`${data}/${project}.json`));
  const bin = new Int8Array(fs.readFileSync(`${vectors}/${project}.bin`));
  const bugs = fixed.map((b) => [b.key, b.title, b.body.slice(0, 300), b.resolved, b.versions]);
  const index = buildKeywordIndex(bugs);
  const ordinary = sample(fixed.filter((b) => !b.linked && b.created > '2015'), repeats.length * 3);
  for (const q of [...repeats, ...ordinary]) {
    const { data: v } = await model([textOf(q)], { pooling: 'mean', normalize: true });
    const cosine = scoreAll(v, bin);
    const keyword = keywordScores(q, index);
    const own = bugs.findIndex((b) => b[0] === q.key);
    if (own >= 0) { cosine[own] = -9; keyword[own] = 0; }
    const top = (weight) => rank({ cosine, keyword, bugs, before: q.created, take: 10, weight }).map((r) => ({ key: r.bug[0], score: r.score }));
    rows.push({ project, key: q.key, title: q.title, truth: q.truth || null, by: mode === 'tune' ? Object.fromEntries([0, 0.2, 0.4, 0.6, 0.8, 1, 1.5, 2, 50].map((w) => [w, top(w)])) : null, words: top(1000), top: top(undefined) });
  }
  console.error(project, repeats.length, 'repeats', ordinary.length, 'ordinary');
}
const repeats = rows.filter((r) => r.truth);
const recall = (pick) => Object.fromEntries([1, 3, 10].map((k) => [`top${k}`, repeats.filter((r) => pick(r).slice(0, k).some((t) => t.key === r.truth)).length]));
const at = (pick, from, to = Infinity) => {
  const said = rows.filter((r) => pick(r)[0] && pick(r)[0].score >= from && pick(r)[0].score < to);
  return { of: said.length, right: said.filter((r) => pick(r)[0].key === r.truth).length, onOrdinary: said.filter((r) => !r.truth).length };
};
if (mode === 'tune') {
  console.log(repeats.length, 'repeats', rows.length - repeats.length, 'ordinary');
  for (const w of Object.keys(rows[0].by)) console.log('weight', w, recall((r) => r.by[w]));
  const w = process.env.W || 0.6;
  for (let t = 0.5; t < 1.6; t += 0.05) console.log(`W=${w} score>=${t.toFixed(2)}`, JSON.stringify(at((r) => r.by[w], t)));
} else {
  const { likely, possible } = JSON.parse(fs.readFileSync(process.env.THRESHOLDS));
  const top = (r) => r.top;
  const quiet = rows.filter((r) => !(r.top[0] && r.top[0].score >= possible));
  const result = {
    repeats: repeats.length, ordinary: rows.length - repeats.length, projects,
    recall: recall(top), recallWordsOnly: recall((r) => r.words),
    likely: at(top, likely), possible: at(top, possible, likely), none: { of: quiet.length, missed: quiet.filter((r) => r.truth).length }
  };
  console.log(JSON.stringify(result, null, 1));
  fs.writeFileSync(process.env.OUT, JSON.stringify({ ...result, rows: rows.map(({ by, words, top: t, ...r }) => ({ ...r, top: t.slice(0, 3) })) }, null, 1));
}
