import { normalise, stem } from './words.js';

// How much a word match can add to the cosine score.
export const WEIGHT = 0.6;

const K1 = 1.2;
const B = 0.75;

function collapse(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

// Must match the text used to build the index:
// `${title}. ${body.slice(0, 300)}` after whitespace is collapsed.
export function textOf({ title = '', body = '' } = {}) {
  const cleanTitle = collapse(title);
  const cleanBody = collapse(body);
  return `${cleanTitle}. ${cleanBody.slice(0, 300)}`;
}

// Cosine scores for one normalised query against rows of int8 vectors (vector * 127).
export function scoreAll(query, vectors, dims = 384) {
  const count = Math.floor(vectors.length / dims);
  const scores = new Float32Array(count);
  for (let row = 0; row < count; row += 1) {
    const offset = row * dims;
    let sum = 0;
    for (let d = 0; d < dims; d += 1) {
      sum += query[d] * (vectors[offset + d] / 127);
    }
    scores[row] = sum;
  }
  return scores;
}

function tokenize(text) {
  return normalise(text).split(' ').filter(Boolean).map(stem);
}

function bugFields(bug) {
  if (Array.isArray(bug)) {
    return { title: bug[1] ?? '', snippet: bug[2] ?? '' };
  }
  const b = bug || {};
  return {
    title: b.title ?? b.summary ?? '',
    snippet: b.snippet ?? b.body ?? b.description ?? '',
  };
}

function bugResolved(bug) {
  if (Array.isArray(bug)) return bug[3] ?? null;
  const b = bug || {};
  return b.resolved ?? b.resolvedISO ?? b.closed_at ?? b.closedAt ?? null;
}

// Build once per project. Title is counted twice, snippet once.
export function buildKeywordIndex(bugs = []) {
  const docs = [];
  const df = new Map();
  let totalLength = 0;
  for (const bug of bugs) {
    const { title, snippet } = bugFields(bug);
    const titleTokens = tokenize(title);
    const snippetTokens = tokenize(snippet);
    const tokens = [...titleTokens, ...titleTokens, ...snippetTokens];
    const tf = new Map();
    for (const term of tokens) tf.set(term, (tf.get(term) || 0) + 1);
    for (const term of tf.keys()) df.set(term, (df.get(term) || 0) + 1);
    docs.push({ tf, length: tokens.length });
    totalLength += tokens.length;
  }
  const count = bugs.length;
  return {
    kind: 'bm25',
    docs,
    df,
    count,
    avgdl: count ? totalLength / count : 0,
  };
}

// BM25 scores divided by the ideal BM25 of the query scored against itself
// (title counted twice plus the first 300 characters of the body), clamped to 0..1.
export function keywordScores({ title = '', body = '' } = {}, bugsOrIndex) {
  const index = bugsOrIndex && bugsOrIndex.kind === 'bm25'
    ? bugsOrIndex
    : buildKeywordIndex(bugsOrIndex || []);
  const scores = new Array(index.count).fill(0);
  const titleTokens = tokenize(title);
  const bodyTokens = tokenize(collapse(body).slice(0, 300));
  const queryTokens = [...titleTokens, ...titleTokens, ...bodyTokens];
  const qtf = new Map();
  for (const term of queryTokens) qtf.set(term, (qtf.get(term) || 0) + 1);
  const terms = [...qtf.keys()];
  if (!index.count || !index.avgdl || !terms.length) return scores;

  const idfOf = (term) => {
    const df = index.df.get(term) || 0;
    return Math.log(1 + (index.count - df + 0.5) / (df + 0.5));
  };

  for (const term of terms) {
    const df = index.df.get(term) || 0;
    if (!df) continue;
    const idf = idfOf(term);
    for (let i = 0; i < index.count; i += 1) {
      const doc = index.docs[i];
      const tf = doc.tf.get(term) || 0;
      if (!tf) continue;
      const norm = tf + K1 * (1 - B + B * (doc.length / index.avgdl));
      scores[i] += idf * ((tf * (K1 + 1)) / norm);
    }
  }

  let ideal = 0;
  for (const term of terms) {
    const tf = qtf.get(term) || 0;
    if (!tf) continue;
    const norm = tf + K1 * (1 - B + B * (queryTokens.length / index.avgdl));
    ideal += idfOf(term) * ((tf * (K1 + 1)) / norm);
  }
  if (!(ideal > 0)) return scores;
  for (let i = 0; i < index.count; i += 1) {
    scores[i] = Math.min(1, Math.max(0, scores[i] / ideal));
  }
  return scores;
}

function beforeCutoff(before) {
  if (before === undefined || before === null || before === '') return null;
  const parsed = new Date(before).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

function keptBefore(bug, beforeTime) {
  if (beforeTime === null) return true;
  const resolved = bugResolved(bug);
  if (!resolved) return true;
  const resolvedTime = new Date(resolved).getTime();
  if (!Number.isNaN(resolvedTime) && resolvedTime > beforeTime) return false;
  return true;
}

// How many bugs rank() would actually search for this cutoff.
export function countBefore(bugs, before) {
  const list = Array.isArray(bugs) ? bugs : [];
  const beforeTime = beforeCutoff(before);
  let count = 0;
  for (let i = 0; i < list.length; i += 1) {
    if (keptBefore(list[i], beforeTime)) count += 1;
  }
  return count;
}

export function rank({ cosine, keyword, bugs, before, take = 3, weight = WEIGHT }) {
  const n = bugs.length;
  const beforeTime = beforeCutoff(before);

  const rows = [];
  for (let i = 0; i < n; i += 1) {
    if (!keptBefore(bugs[i], beforeTime)) continue;
    const cos = Number(cosine?.[i] ?? 0);
    const kw = Number(keyword?.[i] ?? 0);
    const score = cos + weight * kw;
    rows.push({ bug: bugs[i], score, cosine: cos, index: i });
  }
  rows.sort((a, b) => b.score - a.score || b.cosine - a.cosine || a.index - b.index);
  return rows.slice(0, take).map(({ bug, score, cosine: cos }) => ({ bug, score, cosine: cos }));
}

export function verdict(top, thresholds = {}) {
  if (top === null || top === undefined) return 'none';
  const score = typeof top === 'number' ? top : Number(top.score);
  if (!Number.isFinite(score)) return 'none';
  const likely = Number(thresholds?.likely ?? Infinity);
  const possible = Number(thresholds?.possible ?? Infinity);
  if (score >= likely) return 'likely';
  if (score >= possible) return 'possible';
  return 'none';
}

export const CLOSEST_TEXT = 'Closest one, probably different:';

// For verdict 'none', the single closest bug still gets shown, as a warning
// that it is probably a different bug.
export function closestForNone(verdictName, top3) {
  if (verdictName !== 'none' || !Array.isArray(top3) || !top3.length) return null;
  const bug = top3[0]?.bug;
  if (!Array.isArray(bug)) return null;
  return { key: bug[0] ?? '', title: bug[1] ?? '' };
}
