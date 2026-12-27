import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { keywordScores, buildKeywordIndex, verdict, countBefore } from '../src/search.js';
import { releaseCheck, releaseText } from '../src/release.js';

const read = (name) => JSON.parse(readFileSync(new URL(`../index-data/${name}`, import.meta.url), 'utf8'));
const saved = read('saved-results.json');
const examples = read('examples.json').filter((example) => example.key);

test('every Apache example has a saved result', () => {
  assert.deepEqual(Object.keys(saved).sort(), examples.map((example) => example.key).sort());
});

for (const example of examples) {
  const item = saved[example.key];
  const index = read(`${example.project}.json`);
  const bugs = index.bugs.filter((bug) => bug[0] !== example.key);

  test(`${example.key}: saved bugs, count, verdict and version still match the project data`, () => {
    for (const { bug } of item.top3) {
      assert.deepEqual(bug, index.bugs.find((row) => row[0] === bug[0]));
      assert.ok(bug[3] <= example.filed);
    }
    assert.equal(item.count, countBefore(bugs, example.filed));
    assert.equal(item.issueUrl, index.issueUrl);
    assert.equal(item.verdict, verdict(item.top3[0], index.thresholds || read('thresholds.json')));
    assert.equal(item.version, example.version);
    if (example.version) {
      const top = item.top3[0].bug;
      const release = releaseCheck([{ name: example.version }], { versions: top[4].map((name) => ({ name })) });
      assert.equal(item.releaseLine, releaseText({ original: { key: top[0] }, release }));
    }
  });

  test(`${example.key}: saved keyword part matches the search code`, () => {
    const keyword = keywordScores(example, buildKeywordIndex(bugs));
    for (const { bug, score, cosine } of item.top3) {
      const at = bugs.findIndex((row) => row[0] === bug[0]);
      assert.ok(Math.abs(cosine + 0.6 * keyword[at] - score) < 1e-6);
    }
  });
}
