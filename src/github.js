const API = 'https://api.github.com';
const RETRY_AFTER_MS = 800;
// One page of issues can be large, so leave time for a slow connection.
const GIVE_UP_AFTER_MS = 30000;
const SLOW_TEXT = 'GitHub took too long to answer. Your connection may be slow. Wait a minute and try again, or try a built-in project.';

export class GitHubError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const REPO = /^[A-Za-z0-9._-]+$/;

function validPair(owner, repo) {
  const name = String(repo ?? '').replace(/\.git$/i, '');
  if (!owner || !name || !OWNER.test(owner) || !REPO.test(name)) return null;
  if (name === '.' || name === '..') return null;
  return { owner, repo: name, issue: null };
}

// Accepts owner/name, owner/name#123, a github.com repo URL, or a github.com issue URL.
export function parseRepo(input) {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw || /\s/.test(raw)) return null;

  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  const looksLikeUrl = hasScheme || /^(www\.)?github\.com\//i.test(raw);

  if (!looksLikeUrl) {
    const match = /^([^/]+)\/([^/#]+)(?:(?:#|\/issues\/)([1-9]\d*))?$/.exec(raw);
    if (!match) return null;
    const short = validPair(match[1], match[2]);
    return short && match[3] ? { ...short, issue: Number(match[3]) } : short;
  }

  let url;
  try {
    url = new URL(hasScheme ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;

  let parts;
  try {
    parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  if (parts.length < 2) return null;
  const pair = validPair(parts[0], parts[1]);
  if (!pair) return null;
  if (parts.length === 2) return pair;
  if (parts.length === 4 && parts[2] === 'issues' && /^\d+$/.test(parts[3])) {
    const issue = Number(parts[3]);
    if (issue > 0) return { owner: pair.owner, repo: pair.repo, issue };
  }
  return null;
}

// A link that opens the site and checks one GitHub issue. It sits after the #, so it is never sent to a server.
export function checkLink(ref, page) {
  if (!ref?.issue) return '';
  const url = new URL(page);
  url.search = '';
  url.hash = `check=${ref.owner}/${ref.repo}/issues/${ref.issue}`;
  return url.href;
}

export function parseCheckLink(hash) {
  const match = /^#check=(.+)$/.exec(String(hash ?? ''));
  const ref = match ? parseRepo(`https://github.com/${match[1]}`) : null;
  return ref?.issue ? ref : null;
}

function header(res, name) {
  return res?.headers?.get ? res.headers.get(name) : null;
}

const FORM_HEADINGS = [
  'describe the bug', 'bug description', 'what happened\\??', 'summary', 'description', 'issue description',
  'tested versions?', 'system information', 'steps to reproduce( \\([^)]*\\))?', 'reproduction( steps)?',
  'what version of [^?#]*\\?', 'what steps can reproduce the bug\\??', 'what is the expected behavior\\?',
  'what do you see instead\\?', 'the problem', 'initial checks', 'pandas version checks',
  'verify canary release', 'provide environment information', 'logs', 'minimal reproduction[^#]{0,30}', 'code',
  'check for existing issues', 'describe the bug / provide steps to reproduce it',
].join('|');

// Some issue forms open with a checklist, versions or settings. That fills the 300 characters we compare,
// so unrelated reports looked the same. Skip to the part where the bug is described.
const FORM_OPENINGS = [
  // Go, old and new form
  ['Go version go version|What version of Go are you using', 'What did you do\\??'],
  // Node.js
  ['Version', 'What steps will reproduce the bug\\?'],
  // LangChain
  ['Submission checklist|Checked other resources', 'Description'],
  // TensorFlow
  ['Issue type', 'Current behavior\\?'],
  // Electron
  ['Preflight Checklist', '(?:Expected Behavior|Problem Description)'],
  // Flutter's infrastructure form
  ['Help us understand the severity of this issue', 'What do you need help with'],
].map(([first, bug]) => new RegExp(`^ ?#{1,6} (?:${first}).*?#{1,6} ${bug}(?= |$)`, 'i'));

// Many projects use an issue form. Its headings, tick boxes and links say nothing about the bug.
export function reportText(body) {
  let text = collapse(collapse(body).replace(/<!--.*?-->/g, ' '));
  for (const opening of FORM_OPENINGS) text = text.replace(opening, ' ');
  return collapse(text
    .replace(/!\[[^\]]*\]\([^)]*\)|<img[^>]*>|https?:\/\/\S+/g, ' ')
    .replace(/- \[[ xX]\] [^-#]*/g, ' ')
    .replace(new RegExp(`#{1,6} (${FORM_HEADINGS})`, 'gi'), ' '));
}

function waitText(seconds) {
  if (seconds <= 90) return 'about a minute';
  return `about ${Math.ceil(seconds / 60)} minutes`;
}

async function failureMessage(res) {
  const status = res.status;
  const remaining = header(res, 'x-ratelimit-remaining');
  const reset = Number(header(res, 'x-ratelimit-reset'));
  const retryAfter = Number(header(res, 'retry-after'));
  let bodyMessage = '';
  try {
    const body = await res.json();
    if (body && typeof body.message === 'string') bodyMessage = body.message;
  } catch {
    // No JSON body. The status is enough.
  }

  const limited = status === 429
    || (status === 403 && (remaining === '0' || /rate limit/i.test(bodyMessage) || retryAfter > 0));

  if (limited) {
    if (Number.isFinite(reset) && reset > 0) {
      return `GitHub rate limit reached. Try again in ${waitText(reset - Date.now() / 1000)}, or try a built-in project.`;
    }
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
      return `GitHub rate limit reached. Try again in ${waitText(retryAfter)}, or try a built-in project.`;
    }
    return 'GitHub rate limit reached. Wait a few minutes and try again, or try a built-in project.';
  }
  if (status === 404 || status === 422) {
    return 'Not found on GitHub. Check the owner, repository and issue number. The repository may also be private.';
  }
  if (status === 410) {
    return 'That issue is not available. It was deleted, or the project does not use GitHub Issues.';
  }
  if (status === 401 || status === 403) {
    return 'GitHub refused the request. The repository may be private, or try again later.';
  }
  const detail = bodyMessage ? ` GitHub says: ${bodyMessage}.` : '';
  return `GitHub returned an error (${status}).${detail} Try again in a moment.`;
}

function authHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function requestJson(url, token) {
  let res;
  try {
    res = await fetch(url, { headers: authHeaders(token), signal: AbortSignal.timeout(GIVE_UP_AFTER_MS) });
  } catch (error) {
    // Asking again after a timeout would only use up GitHub's search limit.
    if (error?.name === 'TimeoutError') throw new GitHubError(SLOW_TEXT);
    // One short pause and a second try, so a brief dropout does not end the check.
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
    try {
      res = await fetch(url, { headers: authHeaders(token), signal: AbortSignal.timeout(GIVE_UP_AFTER_MS) });
    } catch {
      throw new GitHubError('Could not reach GitHub. Check your connection and try again.');
    }
  }
  if (!res.ok) throw new GitHubError(await failureMessage(res), res.status);
  try {
    return await res.json();
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new GitHubError(SLOW_TEXT);
    throw new GitHubError('GitHub sent a reply we could not read. Try again in a moment.');
  }
}

function collapse(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

export async function fetchIssue(ref, { token } = {}) {
  if (!ref || !ref.owner || !ref.repo || !ref.issue) {
    throw new GitHubError('Choose a repository issue link first.');
  }
  const url = `${API}/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}/issues/${encodeURIComponent(ref.issue)}`;
  const issue = await requestJson(url, token);
  if (issue && issue.pull_request) {
    throw new GitHubError('That link is a pull request, not an issue. Paste an issue link instead.');
  }
  return issue;
}

const COMMON = new Set(('the a an and or not in on of to for with when is are be from by as at it its this that does do '
  + 'after before into using use used while if can cannot cant should no all any but has have was were will error bug issue '
  + 'fails failed fail broken working work works than then only via still new').split(' '));

// Up to six words of the title for GitHub's search, which accepts at most five ORs.
export function searchWords(title) {
  const words = [];
  for (const word of String(title ?? '').match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) || []) {
    const lower = word.toLowerCase();
    if (!COMMON.has(lower) && !words.some((w) => w.toLowerCase() === lower)) words.push(word);
  }
  return words.slice(0, 6);
}

// Two ways to look for fixed bugs: issues of any age that share a word with the report (best matches
// first), and the most recently opened ones. The model then ranks everything that comes back.
export function searchPlan(ref, title, before) {
  const base = `repo:${ref.owner}/${ref.repo} is:issue is:closed reason:completed${before ? ` closed:<=${before}` : ''}`;
  const words = searchWords(title);
  if (!words.length) return [{ q: base, recent: true, pages: 3 }];
  return [
    { q: `${base} (${words.join(' OR ')})`, recent: false, pages: 2 },
    { q: base, recent: true, pages: 1 },
  ];
}

// GitHub's search does not follow a repository that moved, such as facebook/react, so look up its new name.
async function movedTo(ref, token) {
  const repo = await requestJson(`${API}/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`, token);
  const now = parseRepo(repo?.full_name);
  const same = now && `${now.owner}/${now.repo}`.toLowerCase() === `${ref.owner}/${ref.repo}`.toLowerCase();
  return now && !same ? now : null;
}

export async function fetchFixedBugs(ref, onProgress, options = {}) {
  if (!ref || !ref.owner || !ref.repo) {
    throw new GitHubError('Choose a GitHub repository first.');
  }
  try {
    return await searchFixedBugs(ref, onProgress, options);
  } catch (error) {
    if (error?.status !== 422) throw error;
    const moved = await movedTo(ref, options.token);
    if (!moved) throw error;
    return searchFixedBugs(moved, onProgress, options);
  }
}

async function searchFixedBugs(ref, onProgress, { title = '', before = null, token = null } = {}) {
  const requests = searchPlan(ref, title, before).flatMap((part) => (
    Array.from({ length: part.pages }, (_, i) => ({ part, page: i + 1 }))
  ));
  let step = 0;
  let received = 0;
  if (onProgress) onProgress({ page: 1, found: 0, done: false });
  // Ask for every page at once, then read them in plan order so the list is always the same.
  const pages = await Promise.all(requests.map(async ({ part, page }) => {
    const params = new URLSearchParams({ q: part.q, per_page: '100', page: String(page), advanced_search: 'true' });
    if (part.recent) {
      params.set('sort', 'created');
      params.set('order', 'desc');
    }
    const result = await requestJson(`${API}/search/issues?${params}`, token);
    const rows = result?.items;
    if (!Array.isArray(rows)) {
      throw new GitHubError('GitHub sent an unexpected answer. Try again in a moment.');
    }
    step += 1;
    received += rows.length;
    if (onProgress) onProgress({ page: step, found: received, done: true });
    return rows;
  }));

  const bugs = [];
  const seen = new Set();
  for (const item of pages.flat()) {
    if (!item || item.pull_request) continue;
    if (item.state !== undefined && item.state !== 'closed') continue;
    if (item.state_reason !== 'completed') continue;
    if (seen.has(item.number)) continue;
    seen.add(item.number);
    const resolved = String(item.closed_at || item.updated_at || '').slice(0, 10);
    bugs.push([`#${item.number}`, collapse(item.title), reportText(item.body).slice(0, 300), resolved, []]);
  }
  return bugs;
}

export function noFixedBugsText(ref, before) {
  const name = `${ref.owner}/${ref.repo}`;
  const day = before ? new Date(before) : null;
  if (day && !Number.isNaN(day.getTime())) {
    const date = day.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    return `${name} had no issues marked as fixed before this report was filed on ${date}, so there is nothing to compare. Try a newer issue.`;
  }
  return `No closed issues marked as completed were found in ${name}. Try another repository, or check that its fixed issues are closed as completed.`;
}
