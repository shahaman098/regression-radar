import test from 'node:test';
import assert from 'node:assert/strict';

class FakeWorker {
  constructor(url, options) {
    FakeWorker.instances.push(this);
    this.url = url;
    this.options = options;
    this.listeners = new Map();
    this.posted = [];
    this.terminated = false;
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  emit(type, event) {
    for (const listener of this.listeners.get(type) || []) listener(event);
  }

  postMessage(message) {
    this.posted.push(message);
  }

  terminate() {
    this.terminated = true;
  }
}
FakeWorker.instances = [];

test('embed sends one worker request per call and routes progress, done and error by id', async (t) => {
  const original = globalThis.Worker;
  globalThis.Worker = FakeWorker;
  FakeWorker.instances = [];
  t.after(() => { globalThis.Worker = original; });

  const { embed, MODEL_VERSION, TRANSFORMERS_URL } = await import('../src/model.js');
  assert.equal(MODEL_VERSION, '4.3.2');
  assert.match(TRANSFORMERS_URL, /^https:\/\/cdn\.jsdelivr\.net\/npm\/@huggingface\/transformers@4\.3\.2$/);

  assert.deepEqual(await embed([]), []);
  assert.equal(FakeWorker.instances.length, 0);

  const progress = [];
  const first = embed(['a', 'bb'], (info) => progress.push(info));
  const second = embed(['c']);
  assert.equal(FakeWorker.instances.length, 1);
  const worker = FakeWorker.instances[0];
  assert.equal(worker.options.type, 'module');
  assert.match(String(worker.url), /\/src\/worker\.js$|worker\.js$/);
  assert.equal(worker.posted.length, 2);
  assert.deepEqual(worker.posted[0], { id: 1, texts: ['a', 'bb'], maxTokens: undefined });
  assert.deepEqual(worker.posted[1], { id: 2, texts: ['c'], maxTokens: undefined });

  worker.emit('message', { data: { id: 1, type: 'progress', phase: 'embed', done: 1, total: 2, batchDone: 1 } });
  assert.deepEqual(progress, [{ phase: 'embed', done: 1, total: 2, batchDone: 1 }]);
  worker.emit('message', { data: { id: 2, type: 'error', message: 'load failed' } });
  await assert.rejects(second, /load failed/);
  const row = new Float32Array([0.5, 0.25]);
  worker.emit('message', { data: { id: 1, type: 'done', rows: [row] } });
  const rows = await first;
  assert.deepEqual(Array.from(rows[0]), [0.5, 0.25]);

  // A failed load did not kill the worker: the next call reuses it and can retry.
  const third = embed(['d']);
  assert.equal(FakeWorker.instances.length, 1);
  worker.emit('message', { data: { id: 3, type: 'done', rows: [] } });
  assert.deepEqual(await third, []);
  worker.emit('error', {});
  await new Promise((resolve) => setImmediate(resolve));
});

test('a worker error event rejects waiting calls and the next call starts a fresh worker', async (t) => {
  const original = globalThis.Worker;
  globalThis.Worker = FakeWorker;
  FakeWorker.instances = [];
  t.after(() => { globalThis.Worker = original; });

  const { embed } = await import('../src/model.js');
  const a = embed(['x']);
  const b = embed(['y']);
  const first = FakeWorker.instances[0];
  first.emit('error', { message: 'failed to load' });
  await assert.rejects(a, /worker failed/i);
  await assert.rejects(b, /worker failed/i);
  assert.equal(first.terminated, true);

  const c = embed(['z']);
  assert.equal(FakeWorker.instances.length, 2);
  const second = FakeWorker.instances[1];
  const id = second.posted[0].id;
  second.emit('message', { data: { id, type: 'done', rows: [new Float32Array([1])] } });
  const rows = await c;
  assert.deepEqual(Array.from(rows[0]), [1]);
});
