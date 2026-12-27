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

// Embeds texts in batches of 16, shortest first, and returns rows in the original order.
// maxTokens cuts long texts: the model was trained on, and the Apache index built with, 80.
export function embed(texts, onProgress, maxTokens) {
  const input = Array.from(texts || [], (text) => String(text ?? ''));
  if (!input.length) return Promise.resolve([]);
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
