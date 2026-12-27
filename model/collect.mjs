// Downloads fixed bugs and real "duplicates" links from the public Apache Jira, one file per project.
// A pair is kept only if the original was ALREADY FIXED when the duplicate was filed, which is the
// situation the app is for. Usage: node model/collect.mjs OUT_DIR PROJECT...
import fs from 'node:fs';

const [out, ...projects] = process.argv.slice(2);
const API = 'https://issues.apache.org/jira/rest/api/2/search';
const PAGE = 1000;
const text = (t, n) => String(t || '').replace(/\{(code|noformat|quote)[^}]*\}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

async function page(jql, startAt, fields) {
  for (let i = 0; i < 5; i += 1) {
    const res = await fetch(`${API}?${new URLSearchParams({ jql, startAt, maxResults: PAGE, fields })}`, { signal: AbortSignal.timeout(90000) }).catch(() => null);
    if (res && res.ok) return res.json();
    if (res && res.status === 400) throw new Error((await res.text()).slice(0, 200));
    await new Promise((r) => { setTimeout(r, 3000 * (i + 1)); });
  }
  throw new Error(`gave up: ${jql}`);
}
async function all(jql, fields) {
  const rows = [];
  for (;;) {
    const p = await page(jql, rows.length, fields);
    rows.push(...p.issues);
    if (!p.issues.length || rows.length >= p.total) return rows;
  }
}
const slim = (i) => ({
  key: i.key, title: text(i.fields.summary, 300), body: text(i.fields.description, 1200), created: i.fields.created,
  resolved: i.fields.resolutiondate, components: (i.fields.components || []).map((c) => c.name)
});

for (const P of projects) {
  const base = `project = ${P} AND issuetype = Bug`;
  const [fixed, dups] = [
    await all(`${base} AND resolution = Fixed ORDER BY key`, 'summary,description,created,resolutiondate,components,fixVersions,issuelinks'),
    await all(`${base} AND resolution = Duplicate AND issueLinkType = duplicates ORDER BY key`, 'summary,description,created,resolutiondate,components,issuelinks')
  ];
  const when = new Map(fixed.map((i) => [i.key, i.fields.resolutiondate]));
  const repeats = dups.flatMap((d) => {
    const l = (d.fields.issuelinks || []).filter((x) => x.outwardIssue && x.type.outward === 'duplicates');
    const o = l.length === 1 && l[0].outwardIssue.key;
    if (!o || !when.has(o) || !(when.get(o) < d.fields.created) || `${d.fields.summary} ${d.fields.description}`.includes(o)) return [];
    return [{ ...slim(d), truth: o }];
  });
  const linked = (i) => (i.fields.issuelinks || []).some((l) => /duplicate/i.test(l.type.name));
  fs.writeFileSync(`${out}/${P}.json`, JSON.stringify({ project: P, fixed: fixed.map((i) => ({ ...slim(i), versions: (i.fields.fixVersions || []).map((v) => v.name), linked: linked(i) })), repeats }));
  console.log(P, fixed.length, 'fixed,', repeats.length, 'repeats');
}
