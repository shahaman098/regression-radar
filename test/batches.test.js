import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BATCH, sortByLength, batchesOf, sortIntoBatches, dimensionsOf, rowFrom, restoreBatch,
} from '../src/batches.js';

test('sortByLength sorts shortest first and keeps equal lengths in input order', () => {
  const sorted = sortByLength(['ccc', 'a', 'bb', 'd', 'ee']);
  assert.deepEqual(sorted.map((item) => item.text), ['a', 'd', 'bb', 'ee', 'ccc']);
  assert.deepEqual(sorted.map((item) => item.index), [1, 3, 2, 4, 0]);
});

test('sortByLength turns missing values into strings without mutating the input', () => {
  const input = ['long', null, undefined, 7];
  const sorted = sortByLength(input);
  assert.deepEqual(input, ['long', null, undefined, 7]);
  assert.deepEqual(sorted.map((item) => item.text), ['', '', '7', 'long']);
  assert.deepEqual(sorted.map((item) => item.index), [1, 2, 3, 0]);
});

test('sortIntoBatches uses batches of 16 and leaves the last batch short', () => {
  const texts = Array.from({ length: BATCH * 2 + 3 }, (_, i) => 'x'.repeat(i + 1));
  const batches = sortIntoBatches(texts);
  assert.equal(batches.length, 3);
  assert.equal(batches[0].length, 16);
  assert.equal(batches[1].length, 16);
  assert.equal(batches[2].length, 3);
  assert.deepEqual(batches[0].map((item) => item.index), Array.from({ length: 16 }, (_, i) => i));
  assert.equal(batches[2][0].index, 32);
});

test('sortIntoBatches handles empty input and custom batch sizes', () => {
  assert.deepEqual(sortIntoBatches([]), []);
  const batches = sortIntoBatches(['cc', 'a', 'bb'], 2);
  assert.deepEqual(batches.map((batch) => batch.map((item) => item.text)), [['a', 'cc'], ['bb']]);
  assert.deepEqual(batches.flat().map((item) => item.index), [1, 0, 2]);
});

test('restoreBatch puts vectors back in the original order', () => {
  const texts = ['ccc', 'a', 'bb', 'd'];
  const batches = sortIntoBatches(texts, 2);
  // Simulated model output: each vector encodes its original index.
  const rows = new Array(texts.length);
  for (const batch of batches) {
    const dims = 2;
    const data = new Float32Array(batch.length * dims);
    batch.forEach((item, i) => {
      data[i * dims] = item.index;
      data[i * dims + 1] = -item.index;
    });
    restoreBatch(rows, batch, data, dims);
  }
  assert.deepEqual(rows.map((row) => Array.from(row)), [
    [0, -0], [1, -1], [2, -2], [3, -3],
  ]);
});

test('dimensionsOf reads array or typed dims and falls back to data length', () => {
  assert.equal(dimensionsOf({ dims: [2, 384] }, 2), 384);
  assert.equal(dimensionsOf({ dims: new Int32Array([3, 4]) }, 3), 4);
  assert.equal(dimensionsOf({ data: new Float32Array(10) }, 5), 2);
  assert.equal(dimensionsOf({}, 5), 384);
});

test('rowFrom copies one row', () => {
  const data = [10, 11, 12, 20, 21, 22];
  assert.deepEqual(Array.from(rowFrom(data, 3, 3)), [20, 21, 22]);
  assert.ok(rowFrom(data, 0, 3) instanceof Float32Array);
});

test('batchesOf does not modify or reuse slices', () => {
  const entries = sortByLength(['aa', 'b', 'cc']);
  const batches = batchesOf(entries, 2);
  assert.equal(batches.length, 2);
  assert.notEqual(batches[0], entries);
  assert.deepEqual(entries.map((item) => item.text), ['b', 'aa', 'cc']);
});
