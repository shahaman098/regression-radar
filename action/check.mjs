import { readFile, appendFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { fetchFixedBugs, reportText } from '../src/github.js';
import { textOf, scoreAll, buildKeywordIndex, keywordScores, rank, verdict } from '../src/search.js';
import { sortIntoBatches, restoreBatch, dimensionsOf } from '../src/batches.js';
import { summaryText, commentText, decideComment, hasMarker, COMMENT_MARKER } from './report.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const API = 'https://api.github.com';

function collapse(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function transformersEntry(modulesDir) {
  const direct = path.join(modulesDir, 'node_modules', '@huggingface', 'transformers', 'dist', 'transformers.node.mjs');
  if (existsSync(direct)) return direct;
  const require = createRequire(path.join(modulesDir, 'radar-resolve.cjs'));
  return require.resolve('@huggingface/transformers');
}

// Embeds with the vendored web-model, dtype q8, mean pooling, normalised, local files only.
async function makeEmbedder() {
  const modulesDir = process.env.RADAR_MODULES || path.join(process.env.RUNNER_TEMP || ROOT, 'radar');
  const entry = transformersEntry(modulesDir);
  const { env, pipeline } = await import(pathToFileURL(entry).href);
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = ROOT;
  const pipe = await pipeline('feature-extraction', 'web-model', { dtype: 'q8' });

  return async function embed(texts, maxTokens) {
    const input = Array.from(texts || [], (text) => String(text ?? ''));
    if (!input.length) return [];
    Object.defineProperty(pipe.tokenizer, 'model_max_length', {
      value: maxTokens || 512,
      configurable: true,
    });
    const batches = sortIntoBatches(input);
    const rows = new Array(input.length);
    for (const batch of batches) {
      const output = await pipe(batch.map((item) => item.text), { pooling: 'mean', normalize: true });
      const data = output?.data;
      if (!data) throw new Error('The model returned no vectors.');
      const dims = dimensionsOf(output, batch.length);
      restoreBatch(rows, batch, data, dims);
    }
    return rows;
  };
}

function authHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'regression-radar-action',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function fetchComments(owner, repo, number, token) {
  const comments = [];
  for (let page = 1; page <= 20; page += 1) {
    const url = `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${encodeURIComponent(number)}/comments?per_page=100&page=${page}`;
    const res = await fetch(url, { headers: authHeaders(token) });
    if (!res.ok) throw new Error(`Could not read issue comments (${res.status}).`);
    const rows = await res.json();
    if (!Array.isArray(rows)) break;
    comments.push(...rows);
    if (rows.length < 100) break;
  }
  return comments;
}

async function postComment(owner, repo, number, token, body) {
  const url = `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${encodeURIComponent(number)}/comments`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  });
  if (!res.ok) throw new Error(`Could not post the comment (${res.status}).`);
}

async function writeSummary(text) {
  const target = process.env.GITHUB_STEP_SUMMARY;
  if (target) await appendFile(target, `${text}\n`);
  else console.log(text);
}

async function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) throw new Error('GITHUB_EVENT_PATH is not set.');
  const event = JSON.parse(await readFile(eventPath, 'utf8'));
  const issue = event?.issue;
  if (!issue || issue.pull_request) {
    console.log('Regression Radar: skipping, not an issue.');
    return;
  }

  const repoFull = String(process.env.GITHUB_REPOSITORY || '');
  const [owner, repo] = repoFull.split('/');
  if (!owner || !repo) throw new Error('GITHUB_REPOSITORY must be owner/repo.');
  if (typeof issue.title !== 'string' || typeof issue.created_at !== 'string' || !issue.number) {
    throw new Error('The event issue is missing title, created_at or number.');
  }

  const token = process.env.INPUT_GITHUB_TOKEN || process.env.GITHUB_TOKEN || null;
  const commentInput = process.env.INPUT_COMMENT ?? 'true';
  const title = collapse(issue.title);
  const report = { title, body: reportText(issue.body || '') };
  const ref = { owner, repo };

  console.log(`Regression Radar: searching ${owner}/${repo} for fixes closed before ${issue.created_at}...`);
  const rows = await fetchFixedBugs(ref, undefined, {
    title,
    before: issue.created_at,
    token: token || undefined,
  });
  const bugs = rows.filter((bug) => bug[0] !== `#${issue.number}`);
  console.log(`Found ${bugs.length} earlier fixed issues.`);

  let top3 = [];
  let verdictName = 'none';
  if (bugs.length) {
    const embed = await makeEmbedder();
    const bugVectors = await embed(bugs.map((bug) => textOf({ title: bug[1], body: bug[2] })), 80);
    const dims = bugVectors[0]?.length || 384;
    const allVectors = new Int8Array(bugs.length * dims);
    for (let row = 0; row < bugs.length; row += 1) {
      const vector = bugVectors[row];
      for (let d = 0; d < dims; d += 1) {
        const value = Math.round((vector[d] || 0) * 127);
        allVectors[row * dims + d] = Math.max(-127, Math.min(127, value));
      }
    }
    const queryVectors = await embed([textOf(report)], 512);
    const cosine = scoreAll(queryVectors[0], allVectors, dims);
    const keyword = keywordScores(report, buildKeywordIndex(bugs));
    const thresholds = JSON.parse(readFileSync(path.join(ROOT, 'index-data', 'thresholds.json'), 'utf8'));
    top3 = rank({ cosine, keyword, bugs, before: issue.created_at, take: 3 });
    verdictName = verdict(top3[0], thresholds);
  }

  const summary = summaryText({ owner, repo, verdict: verdictName, top3 });
  await writeSummary(summary);
  console.log(`Verdict: ${verdictName}`);

  if (!decideComment({ verdict: verdictName, comment: commentInput, alreadyCommented: false })) {
    console.log('Regression Radar: no comment (not a strong match or commenting is off).');
    return;
  }

  if (!token) {
    console.log('Regression Radar: no token, so no comment was posted.');
    return;
  }

  const existing = await fetchComments(owner, repo, issue.number, token);
  if (hasMarker(existing)) {
    console.log(`Regression Radar: issue already has ${COMMENT_MARKER}, not commenting again.`);
    return;
  }

  const body = commentText({ owner, repo, top3 });
  if (!body) return;
  await postComment(owner, repo, issue.number, token, body);
  console.log('Regression Radar: posted a comment.');
}

main().catch(async (error) => {
  console.error(error);
  try {
    await writeSummary(`## Regression Radar\n\nCould not finish: ${String(error?.message || error).replace(/\s+/g, ' ')}`);
  } catch {
    // Nothing more can be done.
  }
  process.exitCode = 1;
});
