import { sortIntoBatches } from './batches.js';

// Pinned version of transformers.js, served from jsDelivr.
export const MODEL_VERSION = '4.3.2';
export const TRANSFORMERS_URL = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${MODEL_VERSION}`;

let worker = null;
let nextId = 1;
const pending = new Map();

function rejectAllPending(message) {
  const error = new Error(message);
  const waiting = Array.from(pending.values());
  pending.clear();
  for (const item of waiting) item.reject(error);
}

function handleWorkerError(failedWorker) {
  if (failedWorker !== worker) return;
  worker = null;
  try {
    failedWorker.terminate();
  } catch {
    // The worker has already stopped.
  }
  rejectAllPending('The AI model worker failed to start. Check your connection, reload the page and try again.');
}

function handleMessage(currentWorker, message) {
  if (currentWorker !== worker || !message || typeof message !== 'object') return;
  const item = pending.get(message.id);
  if (!item) return;
  if (message.type === 'progress') {
    if (!item.onProgress) return;
    const { id: _id, type: _type, ...info } = message;
    try {
      item.onProgress(info);
    } catch {
      // A progress display must never break the model request.
    }
    return;
  }
  if (message.type === 'done') {
    pending.delete(message.id);
    item.resolve(Array.isArray(message.rows) ? message.rows : []);
    return;
  }
  if (message.type === 'error') {
    pending.delete(message.id);
    item.reject(new Error(message.message || 'The AI model could not run.'));
  }
}

function getWorker() {
  if (worker) return worker;
  const created = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  created.addEventListener('message', (event) => handleMessage(created, event.data));
  created.addEventListener('error', () => handleWorkerError(created));
  worker = created;
  return created;
}

// Below this many texts, starting more workers costs more time than it saves.
export const SHARE_FROM = 64;

// Each helper holds its own copy of the model, so use at most three and none on small devices.
export function helperCount(nav = globalThis.navigator) {
  const cores = Number(nav?.hardwareConcurrency) || 1;
  const memory = Number(nav?.deviceMemory) || 4;
  if (cores < 4 || memory < 4) return 0;
  return Math.min(3, Math.floor(cores / 2) - 1);
}

function startHelper() {
  const helper = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  let waiting = null;
  const settle = (action, value) => {
    const item = waiting;
    waiting = null;
    if (item) item[action](value);
  };
  helper.addEventListener('message', ({ data }) => {
    if (data?.type === 'done') settle('resolve', data.rows);
    else if (data?.type === 'error') settle('reject', new Error(data.message));
  });
  helper.addEventListener('error', () => settle('reject', new Error('A helper worker stopped.')));
  return {
    run: (texts, maxTokens) => new Promise((resolve, reject) => {
      waiting = { resolve, reject };
      helper.postMessage({ id: 0, texts, maxTokens });
    }),
    stop: () => {
      helper.terminate();
      settle('reject', new Error('A helper worker was stopped.'));
    },
  };
}

// Shares the batches between workers. A batch is never split or regrouped, so every vector is the
// same as with one worker. If a helper fails, its batch goes back and the main worker does it.
async function embedShared(input, onProgress, maxTokens, helpers) {
  const total = input.length;
  const rows = new Array(total);
  const queue = sortIntoBatches(input).reverse();
  let done = 0;
  const report = () => {
    if (onProgress) onProgress({ phase: 'embed', done, total, batchDone: done });
  };
  const work = async (run, isHelper) => {
    while (queue.length) {
      const batch = queue.pop();
      let vectors;
      try {
        vectors = await run(batch.map((item) => item.text), maxTokens);
        if (vectors?.length !== batch.length) throw new Error('The model returned no vectors.');
      } catch (error) {
        if (!isHelper) throw error;
        queue.push(batch);
        return;
      }
      batch.forEach((item, i) => { rows[item.index] = vectors[i]; });
      done += batch.length;
      report();
    }
  };
  const onLoad = (info) => {
    if (info.phase === 'load' && onProgress) onProgress(info);
  };
  const main = (texts, max) => embedOne(texts, onLoad, max);
  report();
  try {
    const helping = Promise.all(helpers.map((helper) => work(helper.run, true)));
    await work(main, false);
    await helping;
    await work(main, false);
  } finally {
    for (const helper of helpers) helper.stop();
  }
  return rows;
}

// Embeds texts in batches of 16, shortest first, and returns rows in the original order.
// maxTokens cuts long texts: the model was trained on, and the Apache index built with, 80.
export function embed(texts, onProgress, maxTokens) {
  const input = Array.from(texts || [], (text) => String(text ?? ''));
  if (!input.length) return Promise.resolve([]);
  if (input.length >= SHARE_FROM) {
    const helpers = [];
    try {
      for (let i = helperCount(); i > 0; i -= 1) helpers.push(startHelper());
    } catch {
      // Carry on with the helpers that started.
    }
    if (helpers.length) return embedShared(input, onProgress, maxTokens, helpers);
  }
  return embedOne(input, onProgress, maxTokens);
}

function embedOne(input, onProgress, maxTokens) {
  return new Promise((resolve, reject) => {
    const id = nextId;
    nextId += 1;
    let target;
    try {
      target = getWorker();
    } catch (error) {
      reject(new Error(error?.message || 'The AI model worker failed to start. Reload the page and try again.'));
      return;
    }
    pending.set(id, { resolve, reject, onProgress });
    try {
      target.postMessage({ id, texts: input, maxTokens });
    } catch (error) {
      pending.delete(id);
      reject(new Error(error?.message || 'The AI model could not run. Reload the page and try again.'));
    }
  });
}
