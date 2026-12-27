import { textOf, scoreAll, buildKeywordIndex, keywordScores, rank, verdict, closestForNone, CLOSEST_TEXT, countBefore } from './search.js';
import { sentences, sharedWords } from './evidence.js';
import { parseRepo, fetchIssue, fetchFixedBugs, reportText, searchWords, checkLink, parseCheckLink } from './github.js';
import { embed } from './model.js';
import { releaseCheck, releaseText } from './release.js';
import {
  VERDICT_TEXT, UNLINKED_TEXT, calibrationLine, exampleNoteParts,
  proofApacheSummary, leaveOutKey,
  formatFiledDate, gapText, plainText, replyText, nextStep, versionAnswer, proofBars, proofCaption,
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
const heroOwnButton = document.getElementById('hero-own');

const state = {
  projects: [],
  examples: [],
  savedResults: {},
  modelReady: false,
  modelWarming: false,
  savedNote: null,
  ownFormWanted: false,
  exampleButtons: [],
  calibration: null,
  thresholds: null,
  projectCache: new Map(),
  keywordCache: new Map(),
  githubCache: new Map(),
  issueCache: new Map(),
  issueUrls: new Map(),
  filledIssue: null,
  activeExample: null,
  activeButtonExample: null,
  current: null,
  searching: null,
  searchEls: null,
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

function todayIso() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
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
  const date = formatFiledDate(resolved);
  const parts = [];
  if (date) parts.push(`Fixed on ${date}`);
  if (list.length) parts.push(`${list.length === 1 ? 'in version' : 'in versions'} ${list.join(', ')}`);
  return parts.length ? `${parts.join(' ')}.` : 'Fix date and version not given.';
}

// Long names such as testTransitionedToStandby may only wrap between words.
function appendSoft(container, text) {
  String(text ?? '').split(/(?<=[a-z0-9])(?=[A-Z])/).forEach((part, index) => {
    if (index) container.append(document.createElement('wbr'));
    container.append(document.createTextNode(part));
  });
}

function sameText(a, b) {
  return collapse(String(a ?? '')) === collapse(String(b ?? ''));
}

function appendMarked(container, sentence, words) {
  const marks = new Set((words || []).map((word) => String(word).toLowerCase()));
  const tokens = String(sentence ?? '').replace(/`/g, '').match(/[A-Za-z0-9]+|[^A-Za-z0-9]+/g) || [];
  for (const token of tokens) {
    if (/^[A-Za-z0-9]+$/.test(token) && marks.has(token.toLowerCase())) {
      const mark = document.createElement('mark');
      appendSoft(mark, token);
      container.append(mark);
    } else {
      appendSoft(container, token);
    }
  }
}

/* ---------- Result: shared pieces ---------- */

function fillNewReport(col, report, { linkKey = false, canEdit = false, evidence = null } = {}) {
  col.replaceChildren();
  col.append(el('h3', 'col-heading', 'New report'));
  if (canEdit) {
    const edit = el('button', 'text-button col-edit', 'Edit this report');
    edit.type = 'button';
    edit.addEventListener('click', openExampleForm);
    col.append(edit);
  }
  const keyLine = el('p', 'report-key');
  if (report.key) {
    if (linkKey && report.href) {
      const link = el('a', '', report.key);
      link.href = report.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      keyLine.append(link);
    } else {
      keyLine.textContent = report.key;
    }
  } else {
    keyLine.textContent = report.repo || report.projectLabel || 'Your report';
  }
  col.append(keyLine);
  const date = formatFiledDate(report.date);
  if (date) col.append(el('p', 'report-date', `Reported ${date}.`));
  appendTitleAndQuote(col, report.title, evidence?.userSentence, evidence?.bugSentence);
  const text = plainText(report.body, 320);
  if (text) col.append(el('p', 'report-text', text));
}

// When the title is the best matching sentence, mark the title instead of repeating it.
function appendTitleAndQuote(col, title, sentence, other) {
  const isTitle = Boolean(sentence) && sameText(sentence, title);
  if (title) {
    const node = el('p', 'report-title');
    appendMarked(node, title, isTitle ? sharedWords(sentence, other) : []);
    col.append(node);
  }
  if (sentence && !isTitle) col.append(quoteBlock('Best matching sentence', sentence, other));
}

function quoteBlock(label, sentence, other) {
  const quote = el('div', 'quote');
  quote.append(el('span', 'quote-label', label));
  const quoteText = el('p', 'quote-text');
  appendMarked(quoteText, sentence, sharedWords(sentence, other));
  quote.append(quoteText);
  return quote;
}

function threadColumn(gap) {
  const wrap = el('div', 'result-thread');
  const ns = 'http://www.w3.org/2000/svg';
  const makeSvg = (className, viewBox, d) => {
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', `result-thread-svg ${className}`);
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('class', 'thread-draw');
    path.setAttribute('pathLength', '1');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'var(--thread)');
    path.setAttribute('stroke-width', '6');
    path.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.append(path);
    return svg;
  };
  wrap.append(makeSvg('thread-horizontal', '0 0 200 60', 'M 0 30 C 60 2, 140 58, 200 30'));
  wrap.append(makeSvg('thread-vertical', '0 0 60 160', 'M 30 0 C 6 50, 54 110, 30 160'));
  if (gap) wrap.append(el('span', 'gap-label', gap));
  return wrap;
}

async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to a hidden text area below.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/* ---------- Result: searching placeholder (Fault 1) ---------- */

function renderSearching(report) {
  state.searchEls = null;
  const fragment = document.createDocumentFragment();

  const verdictEl = el('p', 'verdict verdict-searching', 'Checking this report...');
  verdictEl.setAttribute('aria-live', 'polite');
  fragment.append(verdictEl);

  const columns = el('div', 'result-columns');

  const left = el('article', 'result-col result-col-new');
  fillNewReport(left, report, { canEdit: false });
  columns.append(left);

  columns.append(threadColumn(''));

  const right = el('article', 'result-col result-col-searching');
  right.append(el('h3', 'col-heading', 'Already fixed'));
  const countEl = el('p', 'searching-title', 'Searching fixed bugs...');
  right.append(countEl);
  const bar = el('div', 'progress');
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  bar.setAttribute('aria-valuenow', '0');
  bar.setAttribute('aria-label', 'Search progress');
  const fill = el('div', 'progress-fill');
  fill.style.width = '0%';
  bar.append(fill);
  right.append(bar);
  const stepEl = el('p', 'progress-step', 'Starting...');
  right.append(stepEl);
  columns.append(right);

  fragment.append(columns);

  const facts = el('div', 'facts');
  for (const label of ['Does your version have the fix?', 'What to do next', 'Tell the reporter']) {
    const fact = el('div', 'fact');
    fact.append(el('p', 'fact-label', label));
    fact.append(el('p', 'fact-text', 'Waiting for the result.'));
    facts.append(fact);
  }
  fragment.append(facts);

  resultEl.replaceChildren(fragment);
  state.current = null;
  state.searching = report;
  state.searchEls = { verdictEl, countEl, bar, fill, stepEl, left };
  revealResult();
}

function updateSearchingReport(report) {
  state.searching = report;
  if (!state.searchEls || !state.searchEls.left) return;
  fillNewReport(state.searchEls.left, report, { canEdit: false });
}

function setSearchingCount(count) {
  if (!state.searchEls || !state.searchEls.countEl) return;
  state.searchEls.countEl.textContent = count
    ? `Searching ${formatCount(count)} fixed bugs...`
    : 'Searching fixed bugs...';
}

function setSearchingProgress(percent, step) {
  if (!state.searchEls) return;
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  state.searchEls.bar.setAttribute('aria-valuenow', String(value));
  state.searchEls.fill.style.width = `${value}%`;
  if (step !== undefined) state.searchEls.stepEl.textContent = step;
}

/* ---------- Result: final answer ---------- */

function buildFacts(info, verdictName) {
  const facts = el('div', 'facts');

  const versionFact = el('div', 'fact');
  versionFact.append(el('p', 'fact-label', 'Does your version have the fix?'));
  const answer = versionAnswer({
    github: Boolean(info.github),
    version: info.version,
    answer: info.releaseLine,
  });
  versionFact.append(el('p', 'fact-text', answer));
  facts.append(versionFact);

  const nextFact = el('div', 'fact');
  nextFact.append(el('p', 'fact-label', 'What to do next'));
  nextFact.append(el('p', 'fact-text', nextStep(verdictName, info.release?.status || null)));
  facts.append(nextFact);

  const tellFact = el('div', 'fact');
  tellFact.append(el('p', 'fact-label', 'Tell the reporter'));

  let top = null;
  if (verdictName !== 'none' && info.top3 && info.top3.length) top = info.top3[0];
  let reply = null;
  if (top) {
    const key = top.bug[0];
    const href = issueHref(info.issueUrl, key) || '';
    const versionPart = !info.github && info.version && info.releaseLine ? info.releaseLine : '';
    reply = replyText({ key, url: href, versionAnswer: versionPart });
  }
  info.reply = reply;

  if (reply) {
    const button = el('button', 'btn btn-outline', 'Copy a reply');
    button.type = 'button';
    const note = el('p', 'fact-note', 'Copies a comment. It is never posted.');
    button.addEventListener('click', async () => {
      const ok = await copyToClipboard(reply);
      if (ok) {
        button.textContent = 'Copied';
      } else {
        note.textContent = 'Could not copy. Select the text and copy it yourself.';
      }
    });
    tellFact.append(button);
    tellFact.append(note);
  } else {
    tellFact.append(el('p', 'fact-text', 'No earlier fix to point to.'));
  }
  facts.append(tellFact);
  return facts;
}

function renderResult(info) {
  state.searchEls = null;
  state.searching = null;
  state.current = info;

  const fragment = document.createDocumentFragment();
  const verdictName = info.verdict;

  const verdictEl = el('p', `verdict verdict-${verdictName}`, VERDICT_TEXT[verdictName] || VERDICT_TEXT.none);
  verdictEl.setAttribute('aria-live', 'polite');
  fragment.append(verdictEl);

  const proofLine = calibrationLine(state.calibration, verdictName);
  if (proofLine) {
    const note = info.github ? ' That was measured on Apache projects, not on this repository.' : '';
    fragment.append(el('p', 'calibration', `${proofLine}${note}`));
  }

  const columns = el('div', 'result-columns');
  const report = info.newReport || {};

  const left = el('article', 'result-col result-col-new');
  const reportForLeft = { ...report, canEdit: Boolean(info.canEdit) };
  if (info.issueUrl && report.key) {
    const href = issueHref(info.issueUrl, report.key);
    if (href) reportForLeft.href = href;
  }
  fillNewReport(left, reportForLeft, { linkKey: Boolean(reportForLeft.href), canEdit: Boolean(info.canEdit), evidence: info.evidence });
  columns.append(left);

  let top = null;
  if (verdictName !== 'none' && info.top3 && info.top3.length) top = info.top3[0];
  const gap = top && report.date ? gapText(top.bug[3], report.date) : '';
  columns.append(top ? threadColumn(gap) : el('div', 'result-thread result-thread-empty'));

  const right = el('article', 'result-col result-col-old');
  right.append(el('h3', 'col-heading', 'Already fixed'));
  if (top) {
    const [key, title, body, resolved, versions] = top.bug;
    const keyLine = el('p', 'report-key');
    keyLine.append(issueAnchor(info.issueUrl, key));
    right.append(keyLine);
    right.append(el('p', 'report-meta', fixedMeta(resolved, versions)));
    appendTitleAndQuote(right, String(title ?? ''), info.evidence?.bugSentence, info.evidence?.userSentence);
    const plain = plainText(body, 320);
    const oldText = plain && !/[.!?…)]$/.test(plain) ? `${plain}…` : plain;
    if (oldText) right.append(el('p', 'report-text', oldText));
  } else {
    right.append(el('p', 'report-text', 'No earlier fix came close enough to compare.'));
    const closest = closestForNone(verdictName, info.top3);
    if (closest) {
      const line = el('p', 'closest');
      line.append(document.createTextNode(`${CLOSEST_TEXT} `));
      line.append(issueAnchor(info.issueUrl, closest.key));
      if (closest.title) line.append(document.createTextNode(` ${closest.title}`));
      right.append(line);
    }
  }
  columns.append(right);
  fragment.append(columns);

  fragment.append(buildFacts(info, verdictName));

  if (top && info.top3.length > 1) {
    fragment.append(el('h3', 'also-heading', 'Also similar'));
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

  if (info.example && info.example.unlinked === true
    && (verdictName === 'likely' || verdictName === 'possible')) {
    fragment.append(el('p', 'unlinked', UNLINKED_TEXT));
  }

  if (info.savedOn) {
    fragment.append(savedNote(info));
  } else {
    fragment.append(el(
      'p',
      'searched',
      `Searched ${formatCount(info.count)} fixed bugs in ${formatSeconds(info.ms)} s on your device.`
    ));
    if (info.shareLink) fragment.append(shareNote(info.shareLink));
  }

  resultEl.replaceChildren(fragment);
  revealResult();
}

function shareNote(link) {
  const note = el('div', 'saved-note');
  const button = el('button', 'btn btn-outline', 'Copy a link to this check');
  button.type = 'button';
  const text = el('p', 'searched', 'Share it: the link runs this same check for whoever opens it.');
  button.addEventListener('click', async () => {
    if (await copyToClipboard(link)) button.textContent = 'Link copied';
    else text.textContent = link;
  });
  note.append(text, button);
  return note;
}

/* ---------- Saved example results, shown only until the AI model has loaded ---------- */

function savedNote(info) {
  const note = el('div', 'saved-note');
  note.append(el(
    'p',
    'searched',
    `Saved result. This page searched ${formatCount(info.count)} fixed bugs for it on ${formatFiledDate(info.savedOn)}.`
  ));
  const step = el('p', 'searched', '');
  const button = el('button', 'btn btn-outline', 'Run it live');
  button.type = 'button';
  button.addEventListener('click', () => runCheck({ scroll: true }));
  note.append(step, button);
  state.savedNote = { step, button };
  updateSavedNote(state.modelReady ? 'ready' : 'loading');
  return note;
}

function updateSavedNote(phase, percent) {
  if (!state.savedNote) return;
  const { step, button } = state.savedNote;
  button.hidden = phase !== 'ready';
  if (phase === 'ready') step.textContent = 'The AI model has loaded, so you can run the same search on your device.';
  else if (phase === 'failed') step.textContent = 'The AI model could not load, so live searches will not work. Check your connection and reload the page.';
  else step.textContent = `Loading the AI model for live searches (22 MB)${isNumber(percent) ? `: ${percent}%` : '...'}`;
}

async function warmModel(text) {
  if (state.modelReady || state.modelWarming) return;
  state.modelWarming = true;
  try {
    await embed([text], (message) => {
      if (message.phase !== 'load') return;
      const percent = isNumber(message.progress) ? Math.max(0, Math.min(100, Math.round(message.progress))) : null;
      updateSavedNote('loading', percent);
      // A search started during the download waits for the same model, so show it the progress.
      if (state.searchEls) modelProgress(runId, message, 'query');
    });
    state.modelReady = true;
    updateSavedNote('ready');
  } catch (error) {
    console.error(error);
    updateSavedNote('failed');
  } finally {
    state.modelWarming = false;
  }
}

function showSaved(example, saved, { scroll = false } = {}) {
  runId += 1;
  scrollResult = Boolean(scroll);
  statusEl.textContent = '';
  renderResult({
    ...saved,
    example,
    newReport: { key: example.key, date: example.filed, title: example.title, body: example.body },
    canEdit: true,
  });
  warmModel(textOf(example));
}

function scrollToResult() {
  if (window.innerWidth >= 800) return;
  resultEl.scrollIntoView({ block: 'start' });
}

function revealResult() {
  if (!scrollResult) return;
  scrollResult = false;
  scrollToResult();
}

function showError(id, message) {
  if (id !== runId) return;
  // This check is over, so a model still downloading must not write over the message.
  runId += 1;
  state.searchEls = null;
  state.searching = null;
  state.current = null;
  statusEl.textContent = '';
  const text = el('p', 'error', message);
  text.setAttribute('role', 'alert');
  resultEl.replaceChildren(text);
  revealResult();
}

function showStartupError(message) {
  state.searchEls = null;
  state.searching = null;
  state.current = null;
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
      const text = `Loading the AI model (22 MB, kept for your next visit): ${percent}%`;
      setStatus(id, text);
      setSearchingProgress(percent * 0.25, text);
    } else {
      const text = 'Loading the AI model...';
      setStatus(id, text);
      setSearchingProgress(3, text);
    }
    return;
  }
  if (message.phase === 'embed') {
    const total = Number(message.total) || 0;
    const done = Number(message.done) || 0;
    const fraction = total ? Math.min(1, done / total) : 0;
    const progressText = `${message.done} of ${message.total} done.`;
    if (kind === 'query') {
      const text = `Reading the bug report on your device... ${progressText}`;
      setStatus(id, text);
      setSearchingProgress(25 + fraction * 10, text);
    } else if (kind === 'sentences') {
      const text = `Reading sentences to find the closest quotes. ${progressText}`;
      setStatus(id, text);
      setSearchingProgress(90 + fraction * 8, text);
    } else {
      const text = `Reading ${message.total} fixed bugs on your device. ${progressText}`;
      setStatus(id, text);
      if (total) setSearchingCount(total);
      setSearchingProgress(50 + fraction * 38, text);
    }
  }
}

async function embedSafe(texts, id, kind) {
  try {
    const rows = await embed(texts, (message) => modelProgress(id, message, kind), kind === 'bugs' ? 80 : undefined);
    state.modelReady = true;
    return rows;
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

function currentProjectLabel() {
  const option = projectSelect.options[projectSelect.selectedIndex];
  return option ? option.textContent : '';
}

async function findFixedBugs(ref, id, title, before) {
  const rows = await fetchFixedBugs(ref, (progress) => {
    if (id !== runId) return;
    setSearchingCount(progress.found);
    // Once the model is ready, GitHub is the only thing left to wait for.
    if (!state.modelReady) return;
    const text = `Searching GitHub for fixed issues... ${progress.found} found so far.`;
    setStatus(id, text);
    setSearchingProgress(38 + Math.min(10, progress.page * 2), text);
  }, { title, before });
  if (!rows.length) {
    throw new Error(`No closed issues marked as completed were found in ${ref.owner}/${ref.repo}. Try another repository, or check that its fixed issues are closed as completed.`);
  }
  return rows;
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

  const chosenExample = state.activeExample;
  const exampleFiled = chosenExample && chosenExample.filed ? chosenExample.filed : null;
  const canEdit = Boolean(state.activeButtonExample);
  let newReport = {
    key: (chosenExample && chosenExample.key) || (ref?.issue ? `#${ref.issue}` : ''),
    repo: ref ? `${ref.owner}/${ref.repo}` : ((chosenExample && chosenExample.repo) || ''),
    date: exampleFiled || todayIso(),
    title,
    body,
    projectLabel: currentProjectLabel(),
    canEdit,
  };
  renderSearching(newReport);

  let issueCreatedAt = null;
  if (ref && ref.issue) {
    const currentValue = repoInput.value.trim();
    const filled = state.filledIssue;
    if (filled && filled.value === currentValue && filled.owner === ref.owner
      && filled.repo === ref.repo && filled.issue === ref.issue) {
      issueCreatedAt = filled.createdAt;
    }
    if (!title || !issueCreatedAt) {
      const readingText = `Reading issue #${ref.issue} from GitHub...`;
      setStatus(id, readingText);
      setSearchingProgress(3, readingText);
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

  newReport = {
    ...newReport,
    title,
    body,
    date: exampleFiled || issueCreatedAt || todayIso(),
  };
  updateSearchingReport(newReport);

  try {
    const readingText = 'Reading the bug report on your device...';
    setStatus(id, readingText);
    setSearchingProgress(5, readingText);
    const report = { title, body: ref ? reportText(body) : body };
    const repoKey = ref
      ? `${ref.owner.toLowerCase()}/${ref.repo.toLowerCase()} ${issueCreatedAt || ''} ${searchWords(title).join(' ')}`
      : '';
    // Ask GitHub while the model loads, so a wrong repository name shows at once.
    const [queryVectors, foundRows] = await Promise.all([
      embedSafe([textOf(report)], id, 'query'),
      ref && !state.githubCache.has(repoKey) ? findFixedBugs(ref, id, title, issueCreatedAt) : null,
    ]);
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
      let cached = state.githubCache.get(repoKey);
      if (!cached) {
        const rows = foundRows;
        setSearchingCount(rows.length);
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
      setSearchingCount(bugs.length);
      setSearchingProgress(50, 'Comparing the report with the fixed bugs...');
    } else {
      const loadText = 'Loading the fixed bug index...';
      setStatus(id, loadText);
      setSearchingProgress(40, loadText);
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
      setSearchingCount(countBefore(bugs, before));
      setSearchingProgress(52, 'Comparing the report with the fixed bugs on your device...');
    }

    if (id !== runId) return;
    const cosine = scoreAll(queryVectors[0], vectors, dims);
    const top3 = rank({ cosine, keyword, bugs, before, take: 3 });
    const verdictName = verdict(top3[0], thresholds);
    const topScore = top3[0]?.score ?? 0;
    setSearchingProgress(86, 'Reading the closest sentences...');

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

    let release = null;
    let releaseLine = null;
    if (version && top3.length && verdictName !== 'none') {
      const topBug = top3[0].bug;
      const fixVersions = Array.isArray(topBug[4]) ? topBug[4].map((name) => ({ name: String(name) })) : [];
      release = releaseCheck([{ name: version }], { versions: fixVersions });
      releaseLine = releaseText({ original: { key: topBug[0] }, release });
    }

    renderResult({
      verdict: verdictName,
      topScore,
      top3,
      evidence,
      issueUrl,
      github: Boolean(ref),
      shareLink: checkLink(ref, document.baseURI),
      example,
      releaseLine,
      release,
      version,
      newReport,
      canEdit: Boolean(state.activeButtonExample),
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

function updateExampleButtons() {
  for (const item of state.exampleButtons) {
    item.button.setAttribute('aria-pressed', item.example === state.activeButtonExample ? 'true' : 'false');
  }
}

function forgetExample() {
  if (state.activeButtonExample) {
    state.activeButtonExample = null;
    updateExampleButtons();
  }
  if (!state.activeExample) return;
  state.activeExample = null;
  renderExampleInfo();
}

function renderProof(cal) {
  if (proofFiguresEl) {
    proofFiguresEl.replaceChildren();
    const total = Number(cal?.github?.repeats) || 0;
    for (const bar of proofBars(cal)) {
      const row = el('div', `proof-row${bar.strong ? ' proof-row-strong' : ''}`);
      const head = el('div', 'proof-row-head');
      head.append(el('span', 'proof-bar-label', bar.label));
      head.append(el('span', 'proof-bar-number', String(bar.value)));
      row.append(head);
      const track = el('div', 'proof-track');
      const fill = el('div', 'proof-fill');
      const width = total ? Math.max(0, Math.min(100, (bar.value / total) * 100)) : 0;
      fill.style.width = `${width}%`;
      track.append(fill);
      row.append(track);
      row.setAttribute('role', 'img');
      row.setAttribute('aria-label', `${bar.label}: ${bar.value} of ${total}`);
      proofFiguresEl.append(row);
    }
  }
  if (proofSummaryEl) {
    const caption = proofCaption(cal);
    proofSummaryEl.textContent = caption || '';
    proofSummaryEl.hidden = !caption;
  }
  if (proofApacheEl) {
    const summary = proofApacheSummary(cal);
    proofApacheEl.textContent = summary || '';
    proofApacheEl.hidden = !summary;
  }
}

function scrollToElement(node) {
  if (!node) return;
  node.scrollIntoView({ block: 'start' });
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
  state.activeButtonExample = example;
  updateExampleButtons();
  renderExampleInfo();
  updateAnyField();
  form.hidden = true;
  const saved = example.key ? state.savedResults[example.key] : null;
  if (saved && !state.modelReady) showSaved(example, saved, { scroll });
  else runCheck({ scroll });
}

function openOwnForm() {
  // Clicked before the project list arrived: init opens the form once it is ready.
  if (!projectSelect.options.length) {
    state.ownFormWanted = true;
    return;
  }
  // Drop any check still running, so its result cannot land in the empty form.
  runId += 1;
  clearTimeout(issueTimer);
  issueSeq += 1;
  state.filledIssue = null;
  state.activeExample = null;
  state.activeButtonExample = null;
  state.current = null;
  state.searchEls = null;
  state.searching = null;
  updateExampleButtons();
  renderExampleInfo();
  titleInput.value = '';
  descInput.value = '';
  versionInput.value = '';
  repoInput.value = '';
  repoStatus.textContent = '';
  statusEl.textContent = '';
  resultEl.replaceChildren();
  // Most people arrive with a GitHub issue. The Apache projects are in the same list.
  projectSelect.value = ANY_PROJECT;
  updateAnyField();
  form.hidden = false;
  scrollToElement(form);
  repoInput.focus({ preventScroll: true });
}

// A shared link runs the check and shows only the result. The form stays filled in behind it.
function openCheckLink() {
  const ref = parseCheckLink(window.location.hash);
  if (!ref || !projectSelect.options.length) return false;
  openOwnForm();
  repoInput.value = `https://github.com/${ref.owner}/${ref.repo}/issues/${ref.issue}`;
  form.hidden = true;
  document.activeElement?.blur();
  runCheck();
  // Start the model download now rather than after GitHub has sent the issue.
  warmModel(ref.repo);
  scrollToElement(document.getElementById('try'));
  return true;
}

function openExampleForm() {
  const example = state.activeButtonExample;
  if (example) {
    projectSelect.value = Array.from(projectSelect.options).some((option) => option.value === example.project)
      ? example.project
      : ANY_PROJECT;
    repoInput.value = projectSelect.value === ANY_PROJECT ? (example.repo || '') : '';
    titleInput.value = example.title || '';
    descInput.value = example.body || '';
    versionInput.value = example.version || '';
    updateAnyField();
  }
  form.hidden = false;
  scrollToElement(form);
  titleInput.focus({ preventScroll: true });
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
  state.exampleButtons = [];
  for (const example of state.examples) {
    const button = el('button', '', example.name || 'Example');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => applyExample(example, { scroll: true }));
    examplesEl.append(button);
    state.exampleButtons.push({ example, button });
  }
  const own = el('button', 'own-button', 'Check your own bug');
  own.type = 'button';
  own.id = 'own-button';
  own.addEventListener('click', openOwnForm);
  examplesEl.append(own);
}

function markReady() {
  document.documentElement.dataset.ready = '1';
  const loadError = document.getElementById('load-error');
  if (loadError) loadError.remove();
}

async function init() {
  try {
    const [projects, examples, calibration, thresholds, savedResults] = await Promise.all([
      fetchJson('index-data/projects.json'),
      fetchJson('index-data/examples.json'),
      fetchJson('index-data/calibration.json'),
      fetchJson('index-data/thresholds.json'),
      fetchJson('index-data/saved-results.json').catch(() => ({})),
    ]);
    state.projects = Array.isArray(projects) ? projects : [];
    state.examples = Array.isArray(examples) ? examples : [];
    state.calibration = calibration;
    state.thresholds = thresholds;
    state.savedResults = savedResults || {};
    renderProof(calibration);
    populateProjects();
    populateExamples();
    updateAnyField();
  } catch {
    showStartupError('Could not load the app data. Check your connection, reload the page and try again.');
    markReady();
    return;
  }
  if (state.projects.length && state.ownFormWanted) {
    openOwnForm();
    markReady();
    return;
  }
  if (state.projects.length && openCheckLink()) {
    markReady();
    return;
  }
  if (state.examples.length && state.projects.length) {
    applyExample(state.examples[0]);
  } else if (state.projects.length) {
    projectSelect.value = state.projects[0].project;
  }
  markReady();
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

window.addEventListener('hashchange', openCheckLink);

if (heroOwnButton) heroOwnButton.addEventListener('click', openOwnForm);

init();
