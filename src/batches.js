// Pure helpers shared by the model worker and the Node tests.
export const BATCH = 16;

// Converts input to strings and orders it shortest first, keeping ties in input order.
export function sortByLength(texts) {
  const input = Array.from(texts || [], (text) => String(text ?? ''));
  return input
    .map((text, index) => ({ text, index }))
    .sort((a, b) => a.text.length - b.text.length || a.index - b.index);
}

export function batchesOf(entries, batchSize = BATCH) {
  const size = Math.max(1, Math.floor(Number(batchSize) || BATCH));
  const batches = [];
  for (let start = 0; start < entries.length; start += size) {
    batches.push(entries.slice(start, start + size));
  }
  return batches;
}

export function sortIntoBatches(texts, batchSize = BATCH) {
  return batchesOf(sortByLength(texts), batchSize);
}

export function dimensionsOf(output, batchLength) {
  const dims = output?.dims;
  if (Array.isArray(dims) && dims.length) {
    return Number(dims[dims.length - 1]) || 384;
  }
  if (dims && dims.length) {
    return Number(dims[dims.length - 1]) || 384;
  }
  if (batchLength) {
    const data = output?.data;
    if (data && data.length) return Math.round(data.length / batchLength) || 384;
  }
  return 384;
}

export function rowFrom(data, offset, dims) {
  const row = new Float32Array(dims);
  for (let d = 0; d < dims; d += 1) row[d] = data[offset + d];
  return row;
}

// Places one batch's vectors into rows at each item's original input index.
export function restoreBatch(rows, batch, data, dims) {
  for (let i = 0; i < batch.length; i += 1) {
    rows[batch[i].index] = rowFrom(data, i * dims, dims);
  }
  return rows;
}
