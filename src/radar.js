// Regression Radar core: pure logic, no Forge imports, unit-tested with `node --test`.

const STOP = new Set(
  'a an and are as at be but by can do does for from has have how i if in into is it its me my no not of on or our so that the their then there these they this to was we were what when where which while who why will with you your after before just also still cannot cant dont doesnt wont please get got issue bug error fails failing failed when fix fixed fixes flaky test tests failure upgrade cve regression regressed broken works working'.split(' ')
);

// "PasswordObfuscator" also counts as "password" and "obfuscator".
function splitCamel(raw) {
  return (raw.match(/\b[A-Za-z]*[a-z][A-Z][A-Za-z]*\b/g) || []).map((t) => t.replace(/([a-z])([A-Z])/g, '$1 $2')).join(' ');
}

export function normalise(text) {
  const raw = String(text || '');
  return `${raw} ${splitCamel(raw)}`.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Light suffix stripping so "obfuscate", "obfuscated", "obfuscation" and
// "obfuscator" all meet at "obfusc".
const SUFFIXES = ['ations', 'ation', 'ators', 'ator', 'ated', 'ates', 'ate', 'ing', 'ed', 'es', 's'];
export function stem(w) {
  for (const suf of SUFFIXES) {
    if (w.endsWith(suf) && w.length - suf.length >= 4 && !(suf === 's' && w.endsWith('ss'))) return w.slice(0, -suf.length);
  }
  return w;
}

// Returns stems for scoring; with { raw: true } returns the word as first written,
// which is what Jira's text search needs.
export function keywords(text, max = 5, { raw = false } = {}) {
  const counts = new Map();
  const first = new Map();
  for (const w of normalise(text).split(' ')) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    const t = stem(w);
    if (STOP.has(t)) continue;
    counts.set(t, (counts.get(t) || 0) + 1);
    if (!first.has(t)) first.set(t, w);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, max)
    .map(([t]) => (raw ? first.get(t) : t));
}

// Weighted overlap: rare words (high IDF across the candidate set) count more than
// words that appear in every ticket, such as "test" or "error".
export function similarity(a, b, idf = null) {
  const A = new Set(keywords(a, 50));
  const B = new Set(keywords(b, 50));
  if (!A.size || !B.size) return { score: 0, shared: [] };
  const w = (t) => (idf && idf.has(t) ? idf.get(t) : 1);
  let inter = 0;
  let union = 0;
  const shared = [];
  for (const t of new Set([...A, ...B])) {
    union += w(t);
    if (A.has(t) && B.has(t)) { inter += w(t); shared.push(t); }
  }
  // Show evidence as the reporter wrote it, not as a stem.
  const words = normalise(a).split(' ');
  const display = shared.map((t) => words.find((x) => stem(x) === t) || t);
  return { score: union ? inter / union : 0, shared: display };
}

export function idfOf(docs) {
  const df = new Map();
  for (const d of docs) for (const t of new Set(keywords(d, 50))) df.set(t, (df.get(t) || 0) + 1);
  const n = docs.length || 1;
  const idf = new Map();
  for (const [t, c] of df) idf.set(t, Math.log(1 + n / c));
  return idf;
}

export const MIN_SCORE = 0.2;
export const LIKELY_SCORE = 0.35;
const COMPONENT_BONUS = 0.1;
const DESCRIPTION_WEIGHT = 0.6;

// Score each resolved bug against the new bug. The summaries carry the score, so a
// long description cannot dilute it; the description and a shared component only add
// a small bonus. Every match carries its evidence.
export function rankFixes(bug, fixes, { min = MIN_SCORE } = {}) {
  const bugComponents = new Set((bug.components || []).map((c) => c.toLowerCase()));
  const idf = idfOf(fixes.map((f) => f.summary));
  return fixes
    .map((f) => {
      const s = similarity(bug.summary, f.summary, idf);
      const d = bug.description ? similarity(bug.description, f.summary, idf) : { score: 0, shared: [] };
      const sharedComponents = (f.components || []).filter((c) => bugComponents.has(c.toLowerCase()));
      const score = Math.min(1, Math.max(s.score, DESCRIPTION_WEIGHT * d.score) + (sharedComponents.length ? COMPONENT_BONUS : 0));
      return { ...f, score, sharedWords: [...new Set([...s.shared, ...d.shared])], sharedComponents };
    })
    .filter((f) => f.score >= min && f.sharedWords.length > 0)
    .sort((a, b) => b.score - a.score);
}

export function verdict(matches) {
  const top = matches[0];
  if (!top) return { level: 'none', label: 'No earlier fix looks like this bug' };
  if (top.score >= LIKELY_SCORE) return { level: 'likely', label: `Likely regression of ${top.key}` };
  return { level: 'possible', label: `Possible regression of ${top.key}` };
}

export function analyse(bug, fixes) {
  const matches = rankFixes(bug, fixes);
  const v = verdict(matches);
  const top = matches[0] || null;
  const strong = matches.filter((m) => m.score >= LIKELY_SCORE);
  const dates = matches.slice(0, 5).map((m) => m.shipped || m.resolved).filter(Boolean).sort();
  return {
    issueKey: bug.key,
    summary: bug.summary,
    verdict: v.level,
    headline: v.label,
    original: top,
    fixer: top && top.assignee ? top.assignee : null,
    timesFixedBefore: matches.filter((m) => m.score >= LIKELY_SCORE).length,
    firstFixed: dates[0] || null,
    lastFixed: dates[dates.length - 1] || null,
    history: matches.slice(0, 5),
    related: matches.length,
    searched: fixes.length
  };
}

// Jira treats several words in one text clause as all-required, so each keyword gets
// its own clause, OR-ed together; ranking then happens in the app with evidence.
export function buildJql(projectKey, issueKey, text) {
  const words = keywords(text, 6, { raw: true });
  if (!words.length || !projectKey) return null;
  const project = String(projectKey).replace(/[^A-Za-z0-9_]/g, '');
  const key = String(issueKey || '').replace(/[^A-Za-z0-9_-]/g, '');
  const notSelf = key ? ` AND key != ${key}` : '';
  const any = words.map((w) => `text ~ "${w}"`).join(' OR ');
  return `project = ${project}${notSelf} AND statusCategory = Done AND (${any}) ORDER BY resolutiondate DESC`;
}

export function resolveIssueKey(payload) {
  const raw = (payload && payload.issueKey) || (payload && payload.context && payload.context.jira && payload.context.jira.issueKey);
  if (!raw) return null;
  const key = String(raw).trim().toUpperCase();
  return /^[A-Z][A-Z0-9_]+-\d+$/.test(key) ? key : null;
}

function day(iso) {
  return iso ? String(iso).slice(0, 10) : 'unknown date';
}

// ADF comment. The original fixer is @mentioned so they are notified.
export function adfComment(r) {
  const para = (content) => ({ type: 'paragraph', content });
  const text = (t, marks) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
  const bold = [{ type: 'strong' }];
  const o = r.original;
  const content = [];
  if (!o) {
    content.push(para([text('Regression Radar: ', bold), text(`no earlier fix in this project looks like this bug (checked ${r.searched} resolved issues).`)]));
    return { body: { type: 'doc', version: 1, content } };
  }
  const versions = (o.fixVersions || []).join(', ');
  content.push(para([
    text('Regression Radar: ', bold),
    text(`${r.headline} (${Math.round(o.score * 100)}% match). ${o.shipped ? `Its fix shipped on ${day(o.shipped)}` : `It was resolved on ${day(o.resolved)}`}${versions ? ` in ${versions}` : ''}.`)
  ]));
  if (r.fixer && r.verdict === 'likely') {
    content.push(para([text('Fixed last time by '), { type: 'mention', attrs: { id: r.fixer.accountId, text: `@${r.fixer.displayName}` } }, text('.')]));
  }
  content.push(para([text(`Evidence: shared words ${o.sharedWords.join(', ')}${o.sharedComponents.length ? `; same component ${o.sharedComponents.join(', ')}` : ''}.`)]));
  if (r.history.length > 1) {
    content.push(para([text(`Related earlier fixes in this area (${day(r.firstFixed)} to ${day(r.lastFixed)}): ${r.history.map((h) => `${h.key} ${Math.round(h.score * 100)}%`).join(', ')}.`)]));
  }
  return { body: { type: 'doc', version: 1, content } };
}

export function linkBody(newKey, originalKey) {
  return { type: { name: 'Relates' }, inwardIssue: { key: newKey }, outwardIssue: { key: originalKey } };
}
