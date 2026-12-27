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

// Does the version the bug was reported on already contain the earlier fix?
//   returned: yes, so the fix did not hold (a true regression)
//   upgrade:  no, the reporter is on an older version and may only need to upgrade
//   unknown:  versions are missing or cannot be compared
function semver(name) {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(String(name || '').trim());
  return m ? { branch: Number(m[1]) * 10000 + Number(m[2]), patch: Number(m[3] || 0) } : null;
}

function holdsFix(affected, fixVersions) {
  if (fixVersions.some((v) => v.name === affected.name)) return true;
  const a = semver(affected.name);
  const fixed = fixVersions.map((v) => semver(v.name)).filter(Boolean);
  if (a && fixed.length) {
    const same = fixed.filter((v) => v.branch === a.branch);
    if (same.length) return a.patch >= Math.min(...same.map((v) => v.patch));
    if (a.branch > Math.max(...fixed.map((v) => v.branch))) return true;
    if (a.branch < Math.min(...fixed.map((v) => v.branch))) return false;
    return null;
  }
  const dates = fixVersions.map((v) => v.releaseDate).filter(Boolean).sort();
  if (!a && affected.releaseDate && dates.length) return affected.releaseDate >= dates[0];
  return null;
}

// On the reporter's own branch if there is a fix there, otherwise the lowest release that has it.
function upgradeTarget(affected, fixVersions) {
  const a = semver(affected.name);
  const ranked = fixVersions.filter((v) => semver(v.name)).sort((x, y) => semver(x.name).branch - semver(y.name).branch || semver(x.name).patch - semver(y.name).patch);
  const own = a && ranked.find((v) => semver(v.name).branch === a.branch);
  return (own || ranked[0] || fixVersions[0]).name;
}

export function releaseCheck(affects = [], fix = null) {
  const fixVersions = (fix && fix.versions) || [];
  if (!affects.length || !fixVersions.length) return { status: 'unknown' };
  const results = affects.map((v) => ({ v, holds: holdsFix(v, fixVersions) }));
  const back = results.find((r) => r.holds === true);
  if (back) return { status: 'returned', affected: back.v.name };
  if (results.every((r) => r.holds === false)) return { status: 'upgrade', affected: results[0].v.name, target: upgradeTarget(results[0].v, fixVersions) };
  return { status: 'unknown' };
}

export function releaseText(r) {
  if (!r.original || !r.release) return null;
  if (r.release.status === 'returned') return `Reported on ${r.release.affected}, which already contains that fix, so the fix may not have held.`;
  if (r.release.status === 'upgrade') return `Reported on ${r.release.affected}, which does not contain that fix. Upgrading to ${r.release.target} may be all that is needed.`;
  if (r.release.status === 'unknown') return 'The versions on these two bugs cannot be compared, so check whether this release has the fix.';
  return null;
}

export function analyse(bug, fixes) {
  const matches = rankFixes(bug, fixes);
  const v = verdict(matches);
  const top = matches[0] || null;
  const release = releaseCheck(bug.affects, top);
  if (top && release.status === 'upgrade') v.label = `${v.level === 'likely' ? 'Probably' : 'Possibly'} already fixed by ${top.key}`;
  const strong = matches.filter((m) => m.score >= LIKELY_SCORE);
  const dates = matches.slice(0, 5).map((m) => m.shipped || m.resolved).filter(Boolean).sort();
  return {
    issueKey: bug.key,
    summary: bug.summary,
    affects: bug.affects || [],
    verdict: v.level,
    headline: v.label,
    original: top,
    release,
    fixer: top && top.assignee ? top.assignee : null,
    timesFixedBefore: matches.filter((m) => m.score >= LIKELY_SCORE).length,
    firstFixed: dates[0] || null,
    lastFixed: dates[dates.length - 1] || null,
    history: matches.slice(0, 5),
    related: matches.length,
    searched: fixes.length
  };
}

// Rovo can pick an earlier fix that the automatic check did not. Only a bug it was shown is
// accepted, and only with a real quote from each report, so an invented match changes nothing.
export function withChosenFix(r, chosenKey, quotes = null, holds = () => false) {
  // Only a match whose quotes were already checked can skip the check here.
  if (!chosenKey || (r.ai?.status === 'match' && r.original?.key === chosenKey)) return r;
  const fix = (r.candidates || []).find((c) => c.key === chosenKey);
  if (!fix) return { ...r, original: null, chosenMissing: true };
  if (!quotes || !holds(quotes, r, fix)) return { ...r, quoteRefused: true };
  const release = releaseCheck(r.affects, fix);
  return {
    ...r,
    original: { ...fix, score: null, sharedWords: [], sharedComponents: [] },
    ai: { status: 'match', key: fix.key, reason: quotes.reason || '', newQuote: quotes.newQuote, earlierQuote: quotes.earlierQuote, by: 'rovo' },
    fixer: fix.assignee || null,
    release,
    verdict: 'possible',
    headline: `${release.status === 'upgrade' ? 'Possibly already fixed by' : 'Possible regression of'} ${fix.key}`,
    history: [],
    timesFixedBefore: 0,
    firstFixed: null,
    lastFixed: null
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
    text(`${r.headline}. ${o.shipped || o.resolved ? `${o.shipped ? `Its fix shipped on ${day(o.shipped)}` : `It was resolved on ${day(o.resolved)}`}${versions ? ` in ${versions}` : ''}.` : ''}`)
  ]));
  // Automatic comments only ping someone on a likely match; a person who asks gets the ping.
  if (r.fixer && (r.verdict === 'likely' || r.notify)) {
    content.push(para([text('Fixed last time by '), { type: 'mention', attrs: { id: r.fixer.accountId, text: `@${r.fixer.displayName}` } }, text('.')]));
  }
  const releaseLine = releaseText(r);
  if (releaseLine) content.push(para([text(releaseLine, bold)]));
  const ai = r.ai && r.ai.status === 'match' && r.ai.key === o.key ? r.ai : null;
  if (ai) {
    if (ai.reason) content.push(para([text('Same fault: ', bold), text(ai.reason)]));
    content.push(para([text('This report says: '), text(`\u201c${ai.newQuote}\u201d`, [{ type: 'em' }])]));
    content.push(para([text(`${o.key} said: `), text(`\u201c${ai.earlierQuote}\u201d`, [{ type: 'em' }])]));
  }
  if (o.sharedWords.length) content.push(para([text(`Shared words (${Math.round(o.score * 100)}%): ${o.sharedWords.join(', ')}${o.sharedComponents.length ? `; same component ${o.sharedComponents.join(', ')}` : ''}.`)]));
  if (r.history.length > 1) {
    content.push(para([text(`Related earlier fixes in this area (${day(r.firstFixed)} to ${day(r.lastFixed)}): ${r.history.map((h) => `${h.key} ${Math.round(h.score * 100)}%`).join(', ')}.`)]));
  }
  if (ai) content.push(para([text('AI compared the reports. Code checked that both quotes are real and did the version check.', [{ type: 'em' }])]));
  return { body: { type: 'doc', version: 1, content } };
}

export function linkBody(newKey, originalKey) {
  return { type: { name: 'Relates' }, inwardIssue: { key: newKey }, outwardIssue: { key: originalKey } };
}

// Project view: groups fixed bugs that match each other, so a team can see what it
// keeps fixing. Two fixes belong together when they are at least a "possible" match and
// share two words that are rare in this project, so "org.apache.cassandra" alone never
// joins them.
export function recurrence(fixes) {
  const docs = fixes.map((f) => f.summary);
  const idf = idfOf(docs);
  const df = new Map();
  for (const d of docs) for (const t of new Set(keywords(d, 50))) df.set(t, (df.get(t) || 0) + 1);
  const rare = (w) => (df.get(stem(w)) || 0) <= Math.max(3, fixes.length * 0.03);
  const when = (f) => String(f.shipped || f.resolved || '');
  const ordered = [...fixes].sort((a, b) => when(a).localeCompare(when(b)));
  const parent = ordered.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i]; return i; };
  const words = new Map();
  ordered.forEach((f, i) => {
    for (let j = 0; j < i; j += 1) {
      const s = similarity(f.summary, ordered[j].summary, idf);
      const strong = s.shared.filter(rare);
      if (s.score < MIN_SCORE || strong.length < 2) continue;
      const [a, b] = [find(j), find(i)].sort((x, y) => x - y);
      parent[b] = a;
      words.set(a, [...new Set([...(words.get(a) || []), ...(words.get(b) || []), ...strong])]);
    }
  });
  const byRoot = new Map();
  ordered.forEach((f, i) => { const r = find(i); byRoot.set(r, [...(byRoot.get(r) || []), f]); });
  const groups = [...byRoot.entries()].filter(([, list]) => list.length > 1).map(([r, list]) => ({ fixes: list, words: words.get(r) || [] }));
  const byComponent = new Map();
  for (const g of groups) for (const f of g.fixes.slice(1)) for (const c of f.components && f.components.length ? f.components : ['No component']) byComponent.set(c, (byComponent.get(c) || 0) + 1);
  return {
    checked: fixes.length,
    repeats: groups.reduce((n, g) => n + g.fixes.length - 1, 0),
    groups: groups
      .map((g) => ({ words: g.words.slice(0, 4), count: g.fixes.length, first: when(g.fixes[0]).slice(0, 10), last: when(g.fixes[g.fixes.length - 1]).slice(0, 10), fixes: g.fixes.map((f) => ({ key: f.key, summary: f.summary })) }))
      .sort((a, b) => b.count - a.count || b.last.localeCompare(a.last)),
    components: [...byComponent.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 8)
  };
}
