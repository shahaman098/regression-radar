// Builds the held-out set from issues.apache.org/jira, using projects the matcher was not tuned on.
//   repeat:   a bug closed as Duplicate of a bug that was ALREADY FIXED when it was filed (Apache's own link is the answer)
//   ordinary: a bug fixed in its own right, with no "duplicates" link
// For each bug it runs the app's own two searches, limited to fixes made before the bug was filed.
// Usage: node eval/collect-heldout.mjs > eval/heldout.json
import { buildJql } from '../src/radar.js';

const PROJECTS = ['IGNITE', 'CAMEL', 'NIFI', 'IMPALA', 'HDFS', 'CALCITE', 'GROOVY', 'YARN'];
const PER_PROJECT = 8;
const FIELDS = 'summary,description,resolutiondate,fixVersions,components,issuetype,resolution,created,issuelinks,versions';
const API = 'https://issues.apache.org/jira/rest/api/2/search';

async function search(jql, maxResults, fields = FIELDS) {
  for (let i = 0; i < 4; i += 1) {
    const res = await fetch(`${API}?${new URLSearchParams({ jql, maxResults, fields })}`, { signal: AbortSignal.timeout(40000) }).catch(() => null);
    if (res && res.ok) return (await res.json()).issues;
    if (res && res.status === 400) throw new Error(`${jql}: ${(await res.text()).slice(0, 200)}`);
    await new Promise((r) => { setTimeout(r, 2000 * (i + 1)); });
  }
  throw new Error(`gave up: ${jql.slice(0, 120)}`);
}
const when = (iso) => iso.slice(0, 16).replace('T', ' ');
const slim = (i) => ({
  key: i.key,
  summary: i.fields.summary,
  description: String(i.fields.description || '').slice(0, 1500),
  components: (i.fields.components || []).map((c) => c.name)
});
const fix = (i) => ({ ...slim(i), description: String(i.fields.description || '').slice(0, 300), resolved: i.fields.resolutiondate, versions: [], fixVersions: [] });

async function candidates(P, issue) {
  const b = slim(issue);
  const before = `resolution = Fixed AND issuetype = Bug AND resolutiondate < "${when(issue.fields.created)}"`;
  const jql = buildJql(P, b.key, `${b.summary} ${b.summary} ${b.description}`);
  if (!jql) return [];
  const [found, recent] = await Promise.all([
    search(jql.replace('statusCategory = Done', before), 100, 'summary,description,resolutiondate,components'),
    search(`project = ${P} AND ${before} ORDER BY resolutiondate DESC`, 100, 'summary,description,resolutiondate,components')
  ]);
  const seen = new Set(found.map((f) => f.key));
  return [...found, ...recent.filter((r) => !seen.has(r.key))].map(fix);
}

async function project(P) {
  const out = [];
  const dups = await search(`project = ${P} AND issuetype = Bug AND resolution = Duplicate AND created >= 2015-01-01 AND issueLinkType = duplicates ORDER BY created DESC`, 200);
  const pairs = dups.flatMap((d) => {
    const l = (d.fields.issuelinks || []).filter((x) => x.outwardIssue && x.type.outward === 'duplicates' && x.outwardIssue.key.startsWith(`${P}-`));
    return l.length === 1 ? [[d, l[0].outwardIssue.key]] : [];
  });
  const originals = pairs.length ? await search(`key in (${pairs.map((p) => p[1]).join(',')}) AND resolution = Fixed AND issuetype = Bug`, 200, 'resolutiondate') : [];
  const fixed = new Map(originals.map((o) => [o.key, o.fields.resolutiondate]));
  const repeats = pairs
    .filter(([d, o]) => fixed.has(o) && fixed.get(o) < d.fields.created && !`${d.fields.summary} ${d.fields.description}`.includes(o))
    .slice(0, PER_PROJECT);
  const plain = (await search(`project = ${P} AND issuetype = Bug AND resolution = Fixed AND created >= 2015-01-01 ORDER BY created DESC`, 60))
    .filter((i) => !(i.fields.issuelinks || []).some((l) => /duplicate/i.test(l.type.name))).slice(0, repeats.length);
  for (const [issue, truth] of [...repeats, ...plain.map((i) => [i, null])]) {
    out.push({ project: P, kind: truth ? 'repeat' : 'ordinary', truth, bug: slim(issue), fixes: await candidates(P, issue) });
  }
  console.error(P, repeats.length, 'repeats,', plain.length, 'ordinary');
  return out;
}

const all = await Promise.all(PROJECTS.map((P) => project(P).catch((e) => { console.error(P, e.message); return []; })));
console.log(JSON.stringify(all.flat()));
