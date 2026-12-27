import test from 'node:test';
import assert from 'node:assert/strict';
import {
  textOf, scoreAll, buildKeywordIndex, keywordScores, rank, verdict,
  closestForNone, CLOSEST_TEXT, WEIGHT, countBefore,
} from '../src/search.js';

const bug = (key, title, snippet, resolved = '2020-01-01', versions = []) => [key, title, snippet, resolved, versions];

test('textOf collapses whitespace and slices the body at 300 characters', () => {
  assert.equal(textOf({ title: '  Crash\n here ', body: ' alpha   beta \n gamma ' }), 'Crash here. alpha beta gamma');
  const long = textOf({ title: 'T', body: 'a'.repeat(350) });
  assert.equal(long, `T. ${'a'.repeat(300)}`);
});

test('scoreAll returns cosine scores divided by 127', () => {
  const query = new Float32Array([1, 0]);
  const vectors = new Int8Array([127, 0, 0, 127, 90, 0]);
  const scores = scoreAll(query, vectors, 2);
  assert.ok(scores instanceof Float32Array);
  assert.equal(scores.length, 3);
  assert.ok(Math.abs(scores[0] - 1) < 1e-6);
  assert.ok(Math.abs(scores[1]) < 1e-6);
  assert.ok(Math.abs(scores[2] - 90 / 127) < 1e-6);
});

test('BM25 puts a bug with repeated query words first and ignores unrelated bugs', () => {
  const bugs = [
    bug('A-1', 'Login fails with password', 'unrelated words about a session', '2020-01-01'),
    bug('A-2', 'Login fails with password', 'login password password login', '2020-01-01'),
    bug('A-3', 'Coffee machine out of beans', 'nothing about the kitchen', '2020-01-01'),
  ];
  const index = buildKeywordIndex(bugs);
  const query = { title: 'login password', body: '' };
  const scores = keywordScores(query, index);
  assert.ok(scores[1] > scores[0]);
  assert.ok(scores[0] > 0);
  assert.equal(scores[2], 0);
  assert.deepEqual(keywordScores(query, bugs), scores);
});

test('keywordScores returns BM25 divided by the ideal query score and clamps to 0..1', () => {
  const bugs = [
    bug('A-1', 'Database connection drops', 'The pool runs out of connections under load'),
    bug('A-2', 'Kitchen appliance broken', 'beans everywhere'),
  ];
  const index = buildKeywordIndex(bugs);
  const exact = keywordScores({
    title: 'Database connection drops',
    body: 'The pool runs out of connections under load',
  }, index);
  assert.ok(exact[0] > 0 && exact[0] <= 1);
  assert.ok(Math.abs(exact[0] - 1) < 1e-9);
  assert.equal(exact[1], 0);

  const partial = keywordScores({ title: 'Database connection drops', body: '' }, index);
  assert.ok(partial[0] > 0 && partial[0] < 1);

  // A query word no document has still raises the ideal (with its df=0 idf),
  // so a partial match cannot reach the full bonus.
  const withAbsent = keywordScores({
    title: 'Database connection drops',
    body: 'zzzzunknownword',
  }, index);
  assert.ok(withAbsent[0] < partial[0]);
  for (const value of withAbsent) assert.ok(value >= 0 && value <= 1);
});

test('keywordScores ideal repeats query words by their count and uses the body up to 300 chars', () => {
  const index = buildKeywordIndex([bug('A-1', 'alpha', '')]);
  // Index doc: title counted twice, so alpha tf=2, length=2, avgdl=2.
  // Query as a document: title twice (2) plus body twice (2), total tf=4, length=4.
  const idf = Math.log(1 + (1 - 1 + 0.5) / (1 + 0.5));
  const docScore = idf * ((2 * 2.2) / (2 + 1.2 * (0.25 + 0.75 * 1)));
  const ideal = idf * ((4 * 2.2) / (4 + 1.2 * (0.25 + 0.75 * 2)));
  const scores = keywordScores({ title: 'alpha', body: 'alpha alpha' }, index);
  assert.ok(Math.abs(scores[0] - docScore / ideal) < 1e-9);

  // Body text past character 300 is ignored.
  const base = `alpha ${'x'.repeat(300)}`;
  const plain = keywordScores({ title: 'alpha', body: base }, index);
  const withTail = keywordScores({ title: 'alpha', body: `${base} beta` }, index);
  assert.equal(withTail[0], plain[0]);
});

test('rank adds the weighted keyword score and skips bugs fixed after before', () => {
  const bugs = [
    bug('A-1', 'one', '', '2020-01-01'),
    bug('A-2', 'two', '', '2021-06-01'),
    bug('A-3', 'three', '', '2022-01-01'),
  ];
  const ranked = rank({
    cosine: new Float32Array([0.5, 0.5, 0.9]),
    keyword: [0, 1, 0],
    bugs,
    before: '2021-06-01',
  });
  assert.deepEqual(ranked.map((item) => item.bug[0]), ['A-2', 'A-1']);
  assert.ok(Math.abs(ranked[0].score - (0.5 + WEIGHT)) < 1e-9);
  assert.equal(ranked[0].cosine, 0.5);
  assert.equal(ranked.length, 2);
});

test('rank adds weight * keyword directly with no further division', () => {
  const bugs = [bug('A-1', 'one'), bug('A-2', 'two')];
  const ranked = rank({
    cosine: new Float32Array([0.4, 0.2]),
    keyword: [0.5, 0.25],
    bugs,
  });
  assert.ok(Math.abs(ranked[0].score - (ranked[0].cosine + WEIGHT * 0.5)) < 1e-9);
  assert.ok(Math.abs(ranked[1].score - (ranked[1].cosine + WEIGHT * 0.25)) < 1e-9);
});

test('countBefore counts the bugs rank would search for a cutoff', () => {
  const bugs = [
    bug('A-1', 'one', '', '2020-01-01'),
    bug('A-2', 'two', '', '2021-06-01'),
    bug('A-3', 'three', '', '2022-01-01'),
    bug('A-4', 'four', '', null),
  ];
  assert.equal(countBefore(bugs, '2021-06-01'), 3);
  assert.equal(countBefore(bugs, undefined), 4);
  assert.equal(countBefore([], '2021-06-01'), 0);
});

test('rank respects take and handles zero keyword scores', () => {
  const bugs = [bug('A-1', 'one'), bug('A-2', 'two'), bug('A-3', 'three'), bug('A-4', 'four')];
  const ranked = rank({
    cosine: new Float32Array([0.1, 0.4, 0.3, 0.2]),
    keyword: [0, 0, 0, 0],
    bugs,
  });
  assert.deepEqual(ranked.map((item) => item.bug[0]), ['A-2', 'A-3', 'A-4']);
  assert.ok(Math.abs(ranked[0].score - 0.4) < 1e-6);
});

test('verdict uses the likely and possible thresholds', () => {
  const thresholds = { likely: 0.72, possible: 0.55 };
  assert.equal(verdict({ score: 0.72 }, thresholds), 'likely');
  assert.equal(verdict({ score: 0.9 }, thresholds), 'likely');
  assert.equal(verdict({ score: 0.71 }, thresholds), 'possible');
  assert.equal(verdict({ score: 0.55 }, thresholds), 'possible');
  assert.equal(verdict({ score: 0.54 }, thresholds), 'none');
  assert.equal(verdict(null, thresholds), 'none');
  assert.equal(verdict(undefined, thresholds), 'none');
});

test('closestForNone returns the single closest bug only for verdict none', () => {
  assert.equal(CLOSEST_TEXT, 'Closest one, probably different:');
  const top3 = [
    { bug: bug('A-1', 'Login fails', 'body'), score: 0.3 },
    { bug: bug('A-2', 'Other bug', 'body'), score: 0.2 },
  ];
  assert.deepEqual(closestForNone('none', top3), { key: 'A-1', title: 'Login fails' });
  assert.equal(closestForNone('likely', top3), null);
  assert.equal(closestForNone('possible', top3), null);
  assert.equal(closestForNone('none', []), null);
  assert.equal(closestForNone('none', null), null);
});
