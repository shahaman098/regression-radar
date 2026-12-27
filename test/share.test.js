import test from 'node:test';
import assert from 'node:assert/strict';
import { embed, helperCount, SHARE_FROM } from '../src/model.js';
import { sortIntoBatches } from '../src/batches.js';

// Answers each text with its own number. A worker made while `breakNext` is set always fails.
class AnsweringWorker {
  constructor() {
    this.listeners = new Map();
    this.broken = AnsweringWorker.breakFrom !== null && AnsweringWorker.made.length >= AnsweringWorker.breakFrom;
    this.batches = [];
    this.stopped = false;
    AnsweringWorker.made.push(this);
  }

  addEventListener(type, listener) { this.listeners.set(type, listener); }

  postMessage({ id, texts }) {
    this.batches.push(texts);
    setTimeout(() => {
      if (this.stopped) return;
      const data = this.broken
        ? { id, type: 'error', message: 'no memory' }
        : { id, type: 'done', rows: texts.map((text) => new Float32Array([Number(text.trim())])) };
      this.listeners.get('message')({ data });
    }, 1);
  }

  terminate() { this.stopped = true; }
}

function setUp(t, breakFrom) {
  const worker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  AnsweringWorker.made = [];
  AnsweringWorker.breakFrom = breakFrom;
  globalThis.Worker = AnsweringWorker;
  Object.defineProperty(globalThis, 'navigator', { value: { hardwareConcurrency: 8, deviceMemory: 8 }, configurable: true });
  t.after(() => {
    if (worker) Object.defineProperty(globalThis, 'Worker', worker); else delete globalThis.Worker;
    if (nav) Object.defineProperty(globalThis, 'navigator', nav); else delete globalThis.navigator;
  });
}

const texts = Array.from({ length: SHARE_FROM + 37 }, (_, i) => `${i}`.padEnd(3 + ((i * 7) % 40)));

test('helpers fail: the main worker still answers every text, in the original order', async (t) => {
  setUp(t, 0);
  // The helpers are made first and are broken. The main worker is made after them.
  AnsweringWorker.breakFrom = 0;
  const promise = embed(texts, undefined, 80);
  for (const made of AnsweringWorker.made.slice(helperCount())) made.broken = false;
  const rows = await promise;
  assert.deepEqual(rows.map((row) => row[0]), texts.map((_, i) => i));
});

test('a long list is shared between workers without changing any batch', async (t) => {
  setUp(t, null);
  const progress = [];
  const rows = await embed(texts, (info) => progress.push(info), 80);
  assert.deepEqual(rows.map((row) => row[0]), texts.map((_, i) => i));
  const expected = sortIntoBatches(texts).map((batch) => batch.map((item) => item.text).join('|')).sort();
  const helpers = AnsweringWorker.made.filter((worker) => worker.stopped);
  assert.equal(helpers.length, helperCount());
  assert.ok(helpers.some((worker) => worker.batches.length));
  assert.ok(helpers.every((worker) => worker.batches.every((batch) => expected.includes(batch.join('|')))));
  assert.equal(progress.at(-1).done, texts.length);
});

test('small devices get no helpers, and nobody gets more than three', () => {
  assert.equal(helperCount({ hardwareConcurrency: 2, deviceMemory: 8 }), 0);
  assert.equal(helperCount({ hardwareConcurrency: 8, deviceMemory: 2 }), 0);
  assert.equal(helperCount({ hardwareConcurrency: 4, deviceMemory: 4 }), 1);
  assert.equal(helperCount({ hardwareConcurrency: 32, deviceMemory: 32 }), 3);
  assert.equal(helperCount({}), 0);
});
