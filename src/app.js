import { textOf, scoreAll, buildKeywordIndex, keywordScores, rank, verdict, closestForNone, CLOSEST_TEXT, countBefore } from './search.js';
import { sentences, sharedWords } from './evidence.js';
import { parseRepo, fetchIssue, fetchFixedBugs, reportText, searchWords } from './github.js';
import { embed } from './model.js';
import { releaseCheck, releaseText } from './release.js';
import {
  VERDICT_TEXT, UNLINKED_TEXT, calibrationLine, exampleNoteParts,
  proofFigures, proofSummary, proofApacheSummary, leaveOutKey,
} from './logic.js';

const ANY_PROJECT = '__any__';
const APACHE_ISSUE_BASE = 'https://issues.apache.org/jira/browse/';

const projectSelect = document.getElementById('project');
const anyField = document.getElementById('any-repo-field');
const repoInput = document.getElementById('repo-input');
const repoStatus = document.getElementById('repo-status');
const titleInput = document.getElementById('title');
const descInput = document.getElementById('description');
const versionInput = document.getElementById('version');
const form = document.getElementById('check-form');
const statusEl = document.getElementById('status');
const resultEl = document.getElementById('result');
const examplesEl = document.getElementById('examples');
const exampleInfoEl = document.getElementById('example-info');
const proofFiguresEl = document.getElementById('proof-figures');
const proofSummaryEl = document.getElementById('proof-summary');
const proofApacheEl = document.getElementById('proof-apache');

const state = {
  projects: [],
  examples: [],
  calibration: null,
  thresholds: null,
  projectCache: new Map(),
  keywordCache: new Map(),
  githubCache: new Map(),
  issueCache: new Map(),
  issueUrls: new Map(),
  filledIssue: null,
  activeExample: null,
};

let runId = 0;
let issueSeq = 0;
let issueTimer = null;
let scrollResult = false;

function collapse(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function dataUrl(path) {
  return new URL(path, document.baseURI).href;
}

async function fetchJson(path) {
  const res = await fetch(dataUrl(path));
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status}).`);
  return res.json();
}

function formatCount(value) {
  return Number(value || 0).toLocaleString('en-US');
}

function formatSeconds(ms) {
  const seconds = ms / 1000;
  if (seconds < 0.1) return seconds.toFixed(2);
  return seconds.toFixed(1);
}

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function issueHref(issueUrl, key) {
  if (!issueUrl) return null;
  try {
    const base = String(issueUrl).endsWith('/') ? String(issueUrl) : `${issueUrl}/`;
    const rawKey = String(key ?? '');
    const idPart = /github\.com/i.test(base) ? rawKey.replace(/^.*#/, '') : rawKey;
    const url = new URL(encodeURIComponent(idPart), base);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.href;
  } catch {
    return null;
  }
}

function issueAnchor(issueUrl, key) {
  const href = issueHref(issueUrl, key);
  if (!href) {
    const span = el('span', '', String(key ?? ''));
    return span;
  }
  const link = el('a', '', String(key ?? ''));
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function fixedMeta(resolved, versions) {
  const list = Array.isArray(versions) ? versions.filter(Boolean).map(String) : [];
  const parts = [];
  if (resolved) parts.push(`Fixed on ${resolved}`);
  if (list.length) parts.push(`${list.length === 1 ? 'in version' : 'in versions'} ${list.join(', ')}`);
  return parts.length ? `${parts.join(' ')}.` : 'Fix date and version not given.';
}

function appendMarked(container, sentence, words) {
  const marks = new Set((words || []).map((word) => String(word).toLowerCase()));
  const tokens = String(sentence ?? '').match(/[A-Za-z0-9]+|[^A-Za-z0-9]+/g) || [];
  for (const token of tokens) {
    if (/^[A-Za-z0-9]+$/.test(token) && marks.has(token.toLowerCase())) {
      const mark = document.createElement('mark');
      mark.textContent = token;
      container.append(mark);
    } else {
      container.append(document.createTextNode(token));
    }
  }
}

function renderResult(info) {
  const fragment = document.createDocumentFragment();
  const verdictName = info.verdict;
  const verdictEl = el('p', `verdict verdict-${verdictName}`, VERDICT_TEXT[verdictName] || VERDICT_TEXT.none);
  fragment.append(verdictEl);

  const proofLine = calibrationLine(state.calibration, verdictName);
  if (proofLine) {
    const note = info.github ? ' That was measured on Apache projects, not on this repository.' : '';
    fragment.append(el('p', 'calibration', `${proofLine}${note}`));
  }

  if (verdictName === 'none') {
    const closest = closestForNone(verdictName, info.top3);
    if (closest) {
      const line = el('p', 'closest');
      line.append(document.createTextNode(`${CLOSEST_TEXT} `));
      line.append(issueAnchor(info.issueUrl, closest.key));
      if (closest.title) line.append(document.createTextNode(` ${closest.title}`));
      fragment.append(line);
    }
  } else if (info.top3 && info.top3.length) {
    const top = info.top3[0];
    const [key, title, , resolved, versions] = top.bug;
    const article = el('article', 'top-match');

    const keyLine = el('p', 'match-key');
    keyLine.append(issueAnchor(info.issueUrl, key));
    article.append(keyLine);

    const heading = el('h2', 'match-heading', String(title ?? ''));
    article.append(heading);

    article.append(el('p', 'match-meta', fixedMeta(resolved, versions)));

    if (info.evidence) {
      const quotes = el('div', 'quotes');
      const pairs = [
        ['Your report', info.evidence.userSentence, info.evidence.bugSentence],
        ['Earlier report', info.evidence.bugSentence, info.evidence.userSentence],
      ];
      for (const [label, sentence, other] of pairs) {
        const quote = el('div', 'quote');
        quote.append(el('span', 'quote-label', `${label}:`));
        const quoteText = el('p', 'quote-text');
        appendMarked(quoteText, sentence, sharedWords(sentence, other));
        quote.append(quoteText);
        quotes.append(quote);
      }
      article.append(quotes);
    }
    fragment.append(article);

    if (info.top3.length > 1) {
      const list = el('ol', 'other-matches');
      for (const item of info.top3.slice(1)) {
        const [otherKey, otherTitle, , otherResolved] = item.bug;
        const li = el('li');
        li.append(issueAnchor(info.issueUrl, otherKey));
        const extra = [otherTitle, otherResolved ? `fixed ${otherResolved}` : ''].filter(Boolean).join(', ');
        if (extra) li.append(document.createTextNode(` ${extra}`));
        list.append(li);
      }
      fragment.append(list);
    }
  }

  if (info.example && info.example.unlinked === true
    && (verdictName === 'likely' || verdictName === 'possible')) {
    fragment.append(el('p', 'unlinked', UNLINKED_TEXT));
  }

  if (info.releaseLine) fragment.append(el('p', 'release', info.releaseLine));

  fragment.append(el(
    'p',
    'searched',
    `Searched ${formatCount(info.count)} fixed bugs in ${formatSeconds(info.ms)} s on your device.`
  ));

  resultEl.replaceChildren(fragment);
  revealResult();
}

function scrollToResult() {
  if (window.innerWidth >= 800) return;
  resultEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function revealResult() {
  if (!scrollResult) return;
  scrollResult = false;
  scrollToResult();
}

function showError(id, message) {
  if (id !== runId) return;
  statusEl.textContent = '';
  const text = el('p', 'error', message);
  text.setAttribute('role', 'alert');
  resultEl.replaceChildren(text);
  revealResult();
}

function showStartupError(message) {
  const text = el('p', 'error', message);
  text.setAttribute('role', 'alert');
  resultEl.replaceChildren(text);
}

function setStatus(id, text) {
  if (id !== runId) return;
  statusEl.textContent = text;
}

function clearStatus(id) {
  if (id !== runId) return;
  statusEl.textContent = '';
}

function modelProgress(id, message, kind) {
  if (id !== runId) return;
  if (message.phase === 'load') {
    if (isNumber(message.progress)) {
      const percent = Math.max(0, Math.min(100, Math.round(message.progress)));
      setStatus(id, `Loading the AI model: ${percent}%`);
    } else {
      setStatus(id, 'Loading the AI model...');
    }
    return;
  }
  if (message.phase === 'embed') {
    const progressText = `${message.done} of ${message.total} done.`;
    if (kind === 'query') {
      setStatus(id, `Reading the bug report on your device... ${progressText}`);
    } else if (kind === 'sentences') {
      setStatus(id, `Reading sentences to find the closest quotes. ${progressText}`);
    } else {
      setStatus(id, `Reading ${message.total} fixed bugs on your device. ${progressText}`);
    }
  }
}

async function embedSafe(texts, id, kind) {
  try {
    return await embed(texts, (message) => modelProgress(id, message, kind), kind === 'bugs' ? 80 : undefined);
  } catch (error) {
    console.error(error);
    throw new Error('The AI model could not run. Check your connection, reload the page and try again.');
  }
}

function loadProject(project) {
  if (state.projectCache.has(project)) return state.projectCache.get(project);
  const task = (async () => {
    let jsonRes;
    let binRes;
    try {
      [jsonRes, binRes] = await Promise.all([
        fetch(dataUrl(`index-data/${encodeURIComponent(project)}.json`)),
        fetch(dataUrl(`index-data/${encodeURIComponent(project)}.bin`)),
      ]);
    } catch {
      throw new Error(`Could not load the ${project} bug list. Check your connection and reload the page.`);
    }
    if (!jsonRes.ok) throw new Error(`Could not load the ${project} bug list (${jsonRes.status}). Reload the page and try again.`);
    if (!binRes.ok) throw new Error(`Could not load the ${project} bug vectors (${binRes.status}). Reload the page and try again.`);
    const json = await jsonRes.json();
    const buffer = await binRes.arrayBuffer();
    const vectors = new Int8Array(buffer);
    const dims = 384;
    if (!json || !Array.isArray(json.bugs)) {
      throw new Error(`The ${project} bug list has an unexpected format. Reload the page.`);
    }
    if (vectors.length < json.bugs.length * dims) {
      throw new Error(`The ${project} bug index looks incomplete. Reload the page.`);
    }
    return { json, vectors };
  })();
  state.projectCache.set(project, task);
  task.catch(() => state.projectCache.delete(project));
  return task;
}

function keywordIndexFor(cacheKey, bugs) {
  if (cacheKey && state.keywordCache.has(cacheKey)) return state.keywordCache.get(cacheKey);
  const index = buildKeywordIndex(bugs);
  if (cacheKey) state.keywordCache.set(cacheKey, index);
  return index;
}

function fallbackSentence(text) {
  const clean = collapse(text);
  if (!clean) return [];
  return [clean.slice(0, 220)];
}

async function bestEvidence(id, user, bug) {
  const userList = sentences(user.body || '', { title: user.title });
  const bugList = sentences(bug.body || '', { title: bug.title });
  const userSentences = userList.length
    ? userList
    : fallbackSentence(`${user.title || ''}. ${user.body || ''}`);
  const bugSentences = bugList.length
    ? bugList
    : fallbackSentence(`${bug.title || ''}. ${bug.body || ''}`);
  if (!userSentences.length || !bugSentences.length) return null;
  const all = [...userSentences, ...bugSentences];
  const vectors = await embedSafe(all, id, 'sentences');
  if (id !== runId) return null;
  let best = { score: -Infinity, user: userSentences[0], bug: bugSentences[0] };
  for (let i = 0; i < userSentences.length; i += 1) {
    for (let j = 0; j < bugSentences.length; j += 1) {
      const left = vectors[i];
      const right = vectors[userSentences.length + j];
      const length = Math.min(left.length, right.length);
      let dot = 0;
      for (let d = 0; d < length; d += 1) dot += left[d] * right[d];
      if (dot > best.score) best = { score: dot, user: userSentences[i], bug: bugSentences[j] };
    }
  }
  return { userSentence: best.user, bugSentence: best.bug };
}

async function runCheck({ scroll = false } = {}) {
  const id = ++runId;
  scrollResult = Boolean(scroll);
  if (scrollResult) scrollToResult();
  const started = performance.now();
  const projectValue = projectSelect.value;
  let title = titleInput.value.trim();
  let body = descInput.value.trim();
  const version = versionInput.value.trim();

  if (!projectValue) {
    showError(id, 'Choose a project, then press Check.');
    return;
  }

  let ref = null;
  if (projectValue === ANY_PROJECT) {
    ref = parseRepo(repoInput.value);
    if (!ref) {
      showError(id, 'That is not a GitHub repository or issue link. Enter owner/name or paste a link from github.com, then press Check.');
      return;
    }
  }

  let issueCreatedAt = null;
  if (ref && ref.issue) {
    const currentValue = repoInput.value.trim();
    const filled = state.filledIssue;
    if (filled && filled.value === currentValue && filled.owner === ref.owner
      && filled.repo === ref.repo && filled.issue === ref.issue) {
      issueCreatedAt = filled.createdAt;
    }
    if (!title || !issueCreatedAt) {
      setStatus(id, `Reading issue #${ref.issue} from GitHub...`);
      try {
        const issueKey = `${ref.owner.toLowerCase()}/${ref.repo.toLowerCase()}#${ref.issue}`;
        let issue = state.issueCache.get(issueKey);
        if (!issue) {
          issue = await fetchIssue(ref);
          state.issueCache.set(issueKey, issue);
        }
        if (id !== runId) return;
        issueCreatedAt = issue?.created_at || null;
        state.filledIssue = {
          value: currentValue,
          owner: ref.owner,
          repo: ref.repo,
          issue: ref.issue,
          createdAt: issueCreatedAt,
        };
        if (!title) {
          title = collapse(issue.title);
          body = String(issue.body ?? '').trim();
          titleInput.value = title;
          descInput.value = body;
        }
      } catch (error) {
        if (id !== runId) return;
        showError(id, error?.message || 'Could not read that issue. Check the link and try again.');
        return;
      }
    }
  }

  if (!title) {
    showError(id, 'Add a title for the bug, then press Check.');
    return;
  }

  try {
    setStatus(id, 'Reading the bug report on your device...');
    const report = { title, body: ref ? reportText(body) : body };
    const queryVectors = await embedSafe([textOf(report)], id, 'query');
    if (id !== runId) return;
    const dims = queryVectors[0]?.length || 384;

    let bugs;
    let vectors;
    let issueUrl = '';
    let thresholds = state.thresholds || { likely: Infinity, possible: Infinity };
    let keyword;
    let example = null;
    let before = issueCreatedAt;

    if (ref) {
      const repoKey = `${ref.owner.toLowerCase()}/${ref.repo.toLowerCase()} ${issueCreatedAt || ''} ${searchWords(title).join(' ')}`;
      let cached = state.githubCache.get(repoKey);
      if (!cached) {
        setStatus(id, 'Searching GitHub for fixed issues...');
        const rows = await fetchFixedBugs(ref, (progress) => {
          if (id !== runId) return;
          setStatus(id, `Searching GitHub for fixed issues... ${progress.found} found so far.`);
        }, { title, before: issueCreatedAt });
        if (id !== runId) return;
        if (!rows.length) {
          showError(id, `No closed issues marked as completed were found in ${ref.owner}/${ref.repo}. Try another repository, or check that its fixed issues are closed as completed.`);
          return;
        }
        const bugVectors = await embedSafe(
          rows.map((bug) => textOf({ title: bug[1], body: bug[2] })),
          id,
          'bugs'
        );
        if (id !== runId) return;
        const allVectors = new Int8Array(rows.length * dims);
        for (let row = 0; row < rows.length; row += 1) {
          const vector = bugVectors[row];
          for (let d = 0; d < dims; d += 1) {
            const value = Math.round((vector[d] || 0) * 127);
            allVectors[row * dims + d] = Math.max(-127, Math.min(127, value));
          }
        }
        cached = { rows, vectors: allVectors };
        state.githubCache.set(repoKey, cached);
      }
      if (id !== runId) return;
      const filtered = ref.issue
        ? leaveOutKey(cached.rows, cached.vectors, `#${ref.issue}`, dims)
        : { bugs: cached.rows, vectors: cached.vectors };
      bugs = filtered.bugs;
      vectors = filtered.vectors;
      if (!bugs.length) {
        showError(id, `No closed issues marked as completed were found in ${ref.owner}/${ref.repo}. Try another repository, or check that its fixed issues are closed as completed.`);
        return;
      }
      issueUrl = `https://github.com/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/issues/`;
      keyword = keywordScores(report, buildKeywordIndex(bugs));
    } else {
      setStatus(id, 'Loading the fixed bug index...');
      const loaded = await loadProject(projectValue);
      if (id !== runId) return;
      bugs = loaded.json.bugs;
      vectors = loaded.vectors;
      issueUrl = loaded.json.issueUrl || '';
      if (issueUrl) {
        state.issueUrls.set(projectValue, issueUrl);
        renderExampleInfo();
      }
      thresholds = loaded.json.thresholds || thresholds;
      const activeExample = state.activeExample;
      if (activeExample && activeExample.key && activeExample.project === projectValue) {
        example = activeExample;
        const filtered = leaveOutKey(bugs, vectors, example.key, dims);
        bugs = filtered.bugs;
        vectors = filtered.vectors;
        before = example.filed || null;
      }
      const cacheKey = example ? `${projectValue}:without:${example.key}` : projectValue;
      keyword = keywordScores(report, keywordIndexFor(cacheKey, bugs));
    }

    if (id !== runId) return;
    const cosine = scoreAll(queryVectors[0], vectors, dims);
    const top3 = rank({ cosine, keyword, bugs, before, take: 3 });
    const verdictName = verdict(top3[0], thresholds);
    const topScore = top3[0]?.score ?? 0;

    let evidence = null;
    if (verdictName !== 'none' && top3.length) {
      const topBug = top3[0].bug;
      evidence = await bestEvidence(
        id,
        { title, body },
        { title: topBug[1] ?? '', body: topBug[2] ?? '' }
      );
      if (id !== runId) return;
    }

    let releaseLine = null;
    if (version && top3.length && verdictName !== 'none') {
      const topBug = top3[0].bug;
      const fixVersions = Array.isArray(topBug[4]) ? topBug[4].map((name) => ({ name: String(name) })) : [];
      const check = releaseCheck([{ name: version }], { versions: fixVersions });
      releaseLine = releaseText({ original: { key: topBug[0] }, release: check });
    }

    renderResult({
      verdict: verdictName,
      topScore,
      top3,
      evidence,
      issueUrl,
      github: Boolean(ref),
      example,
      releaseLine,
      count: countBefore(bugs, before),
      ms: performance.now() - started,
    });
    clearStatus(id);
  } catch (error) {
    if (id !== runId) return;
    showError(id, error?.message || 'Something went wrong. Try again.');
  }
}

function updateAnyField() {
  const any = projectSelect.value === ANY_PROJECT;
  anyField.hidden = !any;
  // GitHub issues do not record the release that holds the fix, so there is nothing to compare.
  versionInput.closest('.field').hidden = any;
  if (any) versionInput.value = '';
  if (any) repoInput.setAttribute('required', '');
  else repoInput.removeAttribute('required');
}

function scheduleIssueFetch() {
  const seq = ++issueSeq;
  clearTimeout(issueTimer);
  repoStatus.textContent = '';
  state.filledIssue = null;
  if (projectSelect.value !== ANY_PROJECT) return;
  const value = repoInput.value.trim();
  if (!value) return;
  const ref = parseRepo(value);
  if (!ref || !ref.issue) return;
  issueTimer = setTimeout(() => {
    fillFromIssue(ref, seq, value);
  }, 450);
}

async function fillFromIssue(ref, seq, value) {
  if (seq !== issueSeq) return;
  repoStatus.textContent = `Reading issue #${ref.issue} from ${ref.owner}/${ref.repo}...`;
  try {
    const issueKey = `${ref.owner.toLowerCase()}/${ref.repo.toLowerCase()}#${ref.issue}`;
    let issue = state.issueCache.get(issueKey);
    if (!issue) {
      issue = await fetchIssue(ref);
      state.issueCache.set(issueKey, issue);
    }
    if (seq !== issueSeq || repoInput.value.trim() !== value) return;
    state.filledIssue = {
      value,
      owner: ref.owner,
      repo: ref.repo,
      issue: ref.issue,
      createdAt: issue?.created_at || null,
    };
    titleInput.value = collapse(issue.title);
    descInput.value = String(issue.body ?? '').trim();
    repoStatus.textContent = `Filled the title and description from issue #${ref.issue}.`;
  } catch (error) {
    if (seq !== issueSeq) return;
    repoStatus.textContent = error?.message || 'Could not read that issue. Check the link and try again.';
  }
}

function exampleIssueHref(example) {
  const base = state.issueUrls.get(example.project) || APACHE_ISSUE_BASE;
  return issueHref(base, example.key);
}

function renderExampleInfo() {
  if (!exampleInfoEl) return;
  const example = state.activeExample;
  const parts = example ? exampleNoteParts(example) : null;
  exampleInfoEl.replaceChildren();
  if (!parts) {
    exampleInfoEl.hidden = true;
    return;
  }
  exampleInfoEl.hidden = false;
  exampleInfoEl.append(document.createTextNode(parts.before));
  const href = exampleIssueHref(example);
  const keyNode = el(href ? 'a' : 'span', '', parts.key);
  if (href) {
    keyNode.href = href;
    keyNode.target = '_blank';
    keyNode.rel = 'noopener noreferrer';
  }
  exampleInfoEl.append(keyNode);
  exampleInfoEl.append(document.createTextNode(parts.after));
}

function forgetExample() {
  if (!state.activeExample) return;
  state.activeExample = null;
  renderExampleInfo();
}

function renderProof(cal) {
  if (proofFiguresEl) {
    proofFiguresEl.replaceChildren();
    for (const figure of proofFigures(cal)) {
      const item = el('figure', 'proof-figure');
      item.append(el('div', 'proof-number', figure.number));
      item.append(el('figcaption', 'proof-label', figure.label));
      proofFiguresEl.append(item);
    }
  }
  if (proofSummaryEl) {
    const summary = proofSummary(cal);
    proofSummaryEl.textContent = summary || '';
    proofSummaryEl.hidden = !summary;
  }
  if (proofApacheEl) {
    const summary = proofApacheSummary(cal);
    proofApacheEl.textContent = summary || '';
    proofApacheEl.hidden = !summary;
  }
}

function applyExample(example, { scroll = false } = {}) {
  clearTimeout(issueTimer);
  issueSeq += 1;
  const exists = Array.from(projectSelect.options).some((option) => option.value === example.project);
  projectSelect.value = exists ? example.project : ANY_PROJECT;
  if (projectSelect.value === ANY_PROJECT) {
    repoInput.value = example.repo || '';
  } else {
    repoInput.value = '';
  }
  titleInput.value = example.title || '';
  descInput.value = example.body || '';
  versionInput.value = example.version || '';
  repoStatus.textContent = '';
  state.filledIssue = null;
  state.activeExample = example.key ? example : null;
  renderExampleInfo();
  updateAnyField();
  runCheck({ scroll });
}

function populateProjects() {
  projectSelect.replaceChildren();
  for (const project of state.projects) {
    const option = document.createElement('option');
    option.value = project.project;
    option.textContent = project.label || project.project;
    projectSelect.append(option);
  }
  const anyOption = document.createElement('option');
  anyOption.value = ANY_PROJECT;
  anyOption.textContent = 'Any GitHub repository';
  projectSelect.append(anyOption);
}

function populateExamples() {
  examplesEl.replaceChildren();
  for (const example of state.examples) {
    const button = el('button', '', example.name || 'Example');
    button.type = 'button';
    button.addEventListener('click', () => applyExample(example, { scroll: true }));
    examplesEl.append(button);
  }
}

async function init() {
  try {
    const [projects, examples, calibration, thresholds] = await Promise.all([
      fetchJson('index-data/projects.json'),
      fetchJson('index-data/examples.json'),
      fetchJson('index-data/calibration.json'),
      fetchJson('index-data/thresholds.json'),
    ]);
    state.projects = Array.isArray(projects) ? projects : [];
    state.examples = Array.isArray(examples) ? examples : [];
    state.calibration = calibration;
    state.thresholds = thresholds;
    renderProof(calibration);
    populateProjects();
    populateExamples();
    updateAnyField();
  } catch {
    showStartupError('Could not load the app data. Check your connection, reload the page and try again.');
    return;
  }
  if (state.examples.length && state.projects.length) {
    applyExample(state.examples[0]);
  } else if (state.projects.length) {
    projectSelect.value = state.projects[0].project;
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  runCheck({ scroll: true });
});

projectSelect.addEventListener('change', () => {
  forgetExample();
  updateAnyField();
  if (projectSelect.value === ANY_PROJECT) scheduleIssueFetch();
});

titleInput.addEventListener('input', forgetExample);
descInput.addEventListener('input', forgetExample);
titleInput.addEventListener('change', forgetExample);
descInput.addEventListener('change', forgetExample);

repoInput.addEventListener('input', scheduleIssueFetch);

repoInput.addEventListener('blur', () => {
  clearTimeout(issueTimer);
  const value = repoInput.value.trim();
  if (!value || projectSelect.value !== ANY_PROJECT) return;
  const ref = parseRepo(value);
  if (ref && ref.issue) {
    const seq = ++issueSeq;
    fillFromIssue(ref, seq, value);
  }
});

init();
