import { TRANSFORMERS_URL } from './model.js';
import { sortIntoBatches, dimensionsOf, restoreBatch } from './batches.js';
import { shareDownloads } from './downloads.js';

let transformersPromise = null;
let pipelinePromise = null;
let modelReady = false;

function loadTransformers() {
  if (!transformersPromise) transformersPromise = import(TRANSFORMERS_URL);
  return transformersPromise;
}

function loadModel(onProgress) {
  if (!pipelinePromise) {
    pipelinePromise = (async () => {
      const { env, pipeline } = await loadTransformers();
      env.allowLocalModels = true;
      env.allowRemoteModels = false;
      env.localModelPath = new URL('../', import.meta.url).pathname;
      // The library asks for each file twice. Without this, a first visit downloads the 22 MB model twice.
      const downloads = shareDownloads(env.fetch ?? globalThis.fetch.bind(globalThis));
      env.fetch = downloads.fetch;
      const pipe = await pipeline('feature-extraction', 'web-model', {
        dtype: 'q8',
        progress_callback: (info) => {
          if (!info || typeof info !== 'object') return;
          // Only the model is big enough to wait for. The small files would show 100% too early.
          if (!String(info.file || '').endsWith('.onnx')) return;
          let progress = Number(info.progress);
          if (!Number.isFinite(progress)) progress = null;
          onProgress({
            phase: 'load',
            progress,
            file: info.file || info.name || '',
          });
        },
      });
      downloads.clear();
      modelReady = true;
      return pipe;
    })().catch((error) => {
      pipelinePromise = null;
      transformersPromise = null;
      modelReady = false;
      throw error;
    });
  }
  return pipelinePromise;
}

async function runEmbed(texts, maxTokens, postProgress) {
  const input = Array.from(texts || [], (text) => String(text ?? ''));
  if (!input.length) return [];
  if (!modelReady) postProgress({ phase: 'load', progress: null });
  const pipe = await loadModel(postProgress);
  // The library only offers a getter for this, so replace it.
  Object.defineProperty(pipe.tokenizer, 'model_max_length', { value: maxTokens || 512, configurable: true });
  const batches = sortIntoBatches(input);
  const total = input.length;
  const rows = new Array(total);
  let done = 0;
  for (const batch of batches) {
    postProgress({
      phase: 'embed',
      done,
      total,
      batchDone: Math.min(done + batch.length, total),
    });
    const output = await pipe(batch.map((item) => item.text), { pooling: 'mean', normalize: true });
    const data = output?.data;
    if (!data) throw new Error('The model returned no vectors.');
    const dims = dimensionsOf(output, batch.length);
    restoreBatch(rows, batch, data, dims);
    done = Math.min(done + batch.length, total);
    postProgress({
      phase: 'embed',
      done,
      total,
      batchDone: done,
    });
  }
  return rows;
}

async function handleMessage(message) {
  const id = message?.id;
  const post = (payload, transfer) => {
    globalThis.postMessage(payload, transfer || []);
  };
  const postProgress = (info) => {
    post({ id, type: 'progress', ...info });
  };
  try {
    const rows = await runEmbed(message?.texts, message?.maxTokens, postProgress);
    const transfer = rows.map((row) => row.buffer);
    post({ id, type: 'done', rows }, transfer);
  } catch (error) {
    post({
      id,
      type: 'error',
      message: error?.message || 'The AI model could not run.',
    });
  }
}

let queue = Promise.resolve();

globalThis.addEventListener('message', (event) => {
  const message = event.data;
  queue = queue.then(() => handleMessage(message), () => handleMessage(message));
});
