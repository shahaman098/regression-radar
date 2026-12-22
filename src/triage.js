// Pure triage logic: no Forge imports, so it is unit-tested with `node --test`.

const STOP = new Set(
  'a an and are as at be but by can do does for from has have how i if in into is it its me my no not of on or our so that the their then there these they this to was we were what when where which while who why will with you your after before when just also still cannot cant dont doesnt wont please get got'.split(' ')
);

export const TYPES = {
  bug: ['error', 'crash', 'crashes', 'broken', 'fails', 'failed', 'failing', 'exception', 'bug', 'wrong', 'regression', '500', '404', 'stack', 'trace', 'null', 'undefined', 'timeout', 'freeze', 'hang'],
  incident: ['outage', 'down', 'production', 'prod', 'customers', 'all users', 'sev1', 'p1', 'urgent', 'unavailable', 'data loss', 'security', 'breach', 'leak'],
  feature: ['add', 'support', 'allow', 'would like', 'feature', 'request', 'new', 'option', 'ability', 'enhancement', 'improve'],
  question: ['how do', 'how to', 'is it possible', 'question', 'clarify', 'help', 'where is', 'what is', '?'],
  chore: ['upgrade', 'bump', 'dependency', 'refactor', 'cleanup', 'clean up', 'rename', 'deprecate', 'migrate', 'docs', 'readme']
};

export const AREAS = {
  frontend: ['ui', 'button', 'page', 'css', 'layout', 'modal', 'react', 'browser', 'mobile', 'screen', 'click', 'render'],
  backend: ['api', 'endpoint', 'server', 'database', 'db', 'query', 'sql', 'service', 'queue', 'worker', 'cache'],
  auth: ['login', 'logout', 'sign in', 'signin', 'password', 'sso', 'oauth', 'token', 'session', 'permission', '2fa'],
  payments: ['payment', 'checkout', 'invoice', 'billing', 'card', 'refund', 'stripe', 'subscription'],
  infra: ['deploy', 'ci', 'pipeline', 'docker', 'kubernetes', 'k8s', 'aws', 'build', 'terraform', 'dns', 'certificate'],
  data: ['report', 'export', 'csv', 'dashboard', 'analytics', 'metric', 'etl', 'import']
};

const SEVERITY_UP = ['all users', 'production', 'prod', 'outage', 'data loss', 'security', 'breach', 'customers', 'cannot login', 'payment', 'checkout', 'blocked', 'urgent', 'down'];
const SEVERITY_DOWN = ['typo', 'cosmetic', 'minor', 'nice to have', 'sometimes', 'occasionally', 'docs'];

export function normalise(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9?\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function hits(text, words) {
  const t = ` ${text} `;
  return words.filter((w) => (w === '?' ? text.includes('?') : t.includes(` ${w} `)));
}

function best(text, table) {
  let top = { name: null, score: 0, matched: [] };
  for (const [name, words] of Object.entries(table)) {
    const m = hits(text, words);
    if (m.length > top.score) top = { name, score: m.length, matched: m };
  }
  return top;
}

export function keywords(text, max = 5) {
  const counts = new Map();
  for (const w of normalise(text).replace(/\?/g, ' ').split(' ')) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    counts.set(w, (counts.get(w) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).slice(0, max).map(([w]) => w);
}

export function classify(summary, description = '') {
  const text = normalise(`${summary} ${description}`);
  const type = best(text, TYPES);
  const area = best(text, AREAS);
  const up = hits(text, SEVERITY_UP);
  const down = hits(text, SEVERITY_DOWN);
  let level = 2 + up.length - down.length + (type.name === 'incident' ? 1 : 0);
  level = Math.max(0, Math.min(4, level));
  const priority = ['Lowest', 'Low', 'Medium', 'High', 'Highest'][level];
  const reasons = [];
  if (type.matched.length) reasons.push(`type "${type.name}" from: ${type.matched.join(', ')}`);
  if (area.matched.length) reasons.push(`area "${area.name}" from: ${area.matched.join(', ')}`);
  if (up.length) reasons.push(`raised priority for: ${up.join(', ')}`);
  if (down.length) reasons.push(`lowered priority for: ${down.join(', ')}`);
  return {
    type: type.name || 'task',
    area: area.name || 'general',
    priority,
    confidence: Math.min(1, (type.score + area.score) / 4),
    reasons,
    labels: [`triage-${type.name || 'task'}`, `area-${area.name || 'general'}`]
  };
}

function tokens(text) {
  return new Set(keywords(text, 50));
}

export function similarity(a, b) {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let shared = 0;
  for (const t of A) if (B.has(t)) shared += 1;
  return shared / (A.size + B.size - shared);
}

export function rankDuplicates(summary, candidates, { min = 0.2, limit = 3 } = {}) {
  return candidates
    .map((c) => ({ ...c, score: similarity(summary, c.summary) }))
    .filter((c) => c.score >= min)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function suggestOwner(candidates) {
  const tally = new Map();
  for (const c of candidates) {
    if (!c.assignee) continue;
    const t = tally.get(c.assignee.accountId) || { ...c.assignee, count: 0 };
    t.count += 1;
    tally.set(c.assignee.accountId, t);
  }
  const ranked = [...tally.values()].sort((a, b) => b.count - a.count);
  return ranked[0] || null;
}

export function buildJql(projectKey, issueKey, summary) {
  const words = keywords(summary, 4).map((w) => w.replace(/"/g, ''));
  if (!words.length || !projectKey) return null;
  const safeProject = String(projectKey).replace(/[^A-Za-z0-9_]/g, '');
  const safeKey = String(issueKey || '').replace(/[^A-Za-z0-9_-]/g, '');
  const notSelf = safeKey ? ` AND key != ${safeKey}` : '';
  return `project = ${safeProject}${notSelf} AND text ~ "${words.join(' ')}" ORDER BY updated DESC`;
}

export function commentText(result) {
  const lines = [
    `Triage Desk: looks like a ${result.priority} priority ${result.type} in ${result.area}.`
  ];
  if (result.duplicates.length) {
    lines.push(`Possible duplicates: ${result.duplicates.map((d) => `${d.key} (${Math.round(d.score * 100)}% match, ${d.status})`).join('; ')}.`);
  } else {
    lines.push('No likely duplicates found in this project.');
  }
  if (result.owner) lines.push(`Suggested owner: ${result.owner.displayName}, who handled ${result.owner.count} similar issue(s).`);
  if (result.reasons.length) lines.push(`Why: ${result.reasons.join('; ')}.`);
  return lines.join('\n');
}

export function adfComment(text) {
  return {
    body: {
      type: 'doc',
      version: 1,
      content: text.split('\n').map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] }))
    }
  };
}

// Rovo passes the action inputs as payload keys, plus payload.context.jira when
// the chat is opened on an issue. Prefer an explicit key, then the open issue.
export function resolveIssueKey(payload) {
  const raw = (payload && payload.issueKey) || (payload && payload.context && payload.context.jira && payload.context.jira.issueKey);
  if (!raw) return null;
  const key = String(raw).trim().toUpperCase();
  return /^[A-Z][A-Z0-9_]+-\d+$/.test(key) ? key : null;
}

