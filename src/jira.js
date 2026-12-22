import api, { route } from '@forge/api';
import { analyse, buildJql, adfComment, linkBody, recurrence, withChosenFix } from './radar';
import { SAMPLE, SAMPLE_BUGS } from './sample';

export const MARK = 'regression-radar';
export const SUSPECT = 'regression-suspect';
export const FIXED = 'already-fixed';

function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  return (node.content || []).map(adfToText).join(' ');
}

// Reads for a person (panel, Rovo) run as that person, so nobody sees an issue
// through the app that Jira would hide from them. The trigger runs as the app.
async function jira(path, options, asUser = false) {
  const res = await (asUser ? api.asUser() : api.asApp()).requestJira(path, options);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Jira ${res.status}: ${body.slice(0, 200)}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const person = (u) => (u ? { accountId: u.accountId, displayName: u.displayName } : null);

const NOT_FIXED = /won.?t|duplicate|cannot reproduce|can.?t reproduce|not a bug|invalid|incomplete|declined|abandoned/i;
const isBug = (type) => !type || /bug|defect/i.test(type.name || '');

const FIX_FIELDS = 'summary,assignee,resolutiondate,fixVersions,components,issuetype,resolution';

// Only real fixes count: bugs resolved as fixed, not stories, duplicates or "won't do".
function toFixes(found) {
  return ((found && found.issues) || [])
    .filter((i) => isBug(i.fields.issuetype) && !(i.fields.resolution && NOT_FIXED.test(i.fields.resolution.name || '')))
    .map((i) => {
      const versions = (i.fields.fixVersions || []).map((v) => ({ name: v.name, releaseDate: v.releaseDate || null }));
      return {
        key: i.key,
        summary: i.fields.summary || '',
        resolved: i.fields.resolutiondate || null,
        versions,
        fixVersions: versions.map((v) => v.name),
        shipped: versions.map((v) => v.releaseDate).filter(Boolean).sort()[0] || null,
        components: (i.fields.components || []).map((c) => c.name),
        assignee: person(i.fields.assignee)
      };
    });
}

// Project page: what this project keeps fixing, from its 300 most recently fixed bugs.
export async function projectRadar(projectKey) {
  const jql = `project = "${String(projectKey).replace(/[^A-Za-z0-9_]/g, '')}" AND statusCategory = Done ORDER BY resolutiondate DESC`;
  const issues = [];
  let token = null;
  for (let page = 0; page < 3; page += 1) {
    const url = token
      ? route`/rest/api/3/search/jql?jql=${jql}&maxResults=${100}&fields=${FIX_FIELDS}&nextPageToken=${token}`
      : route`/rest/api/3/search/jql?jql=${jql}&maxResults=${100}&fields=${FIX_FIELDS}`;
    const found = await jira(url, undefined, true);
    issues.push(...((found && found.issues) || []));
    token = found && found.nextPageToken;
    if (!token) break;
  }
  const open = await jira(
    route`/rest/api/3/search/jql?jql=${`project = "${String(projectKey).replace(/[^A-Za-z0-9_]/g, '')}" AND labels = ${SUSPECT} AND statusCategory != Done ORDER BY created DESC`}&maxResults=${20}&fields=summary,versions,created,issuelinks`,
    undefined,
    true
  );
  const returned = ((open && open.issues) || []).map((i) => ({
    key: i.key,
    summary: i.fields.summary || '',
    affected: (i.fields.versions || []).map((v) => v.name).join(', '),
    earlier: (i.fields.issuelinks || []).map((l) => (l.outwardIssue || l.inwardIssue || {}).key).filter(Boolean)
  }));
  return { projectKey, returned, ...recurrence(toFixes({ issues })) };
}

export async function analyseIssue(issueKey, { asUser = false } = {}) {
  const issue = await jira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,project,labels,components,issuetype,versions`, undefined, asUser);
  const f = issue.fields;
  const bug = {
    key: issue.key || issueKey,
    summary: f.summary || '',
    description: adfToText(f.description),
    components: (f.components || []).map((c) => c.name),
    affects: (f.versions || []).map((v) => ({ name: v.name, releaseDate: v.releaseDate || null }))
  };
  const projectKey = f.project && f.project.key;

  let fixes = [];
  let candidates = [];
  let searchError = null;
  const jql = buildJql(projectKey, bug.key, `${bug.summary} ${bug.summary} ${bug.description}`);
  if (jql) {
    try {
      // The keyword search finds the candidates. The project's latest fixes are the
      // background that tells a rare word from one this project uses in every ticket.
      const latest = `project = "${projectKey}" AND key != ${bug.key} AND statusCategory = Done ORDER BY resolutiondate DESC`;
      const [found, recent] = await Promise.all(
        [jql, latest].map((q) => jira(route`/rest/api/3/search/jql?jql=${q}&maxResults=${100}&fields=${FIX_FIELDS}`, undefined, asUser))
      );
      candidates = toFixes(found);
      const seen = new Set(candidates.map((c) => c.key));
      fixes = [...candidates, ...toFixes(recent).filter((c) => !seen.has(c.key))];
    } catch (e) {
      searchError = e.message;
      console.error(`Regression Radar search failed: ${e.message}`);
    }
  }
  return { ...analyse(bug, fixes), description: bug.description.slice(0, 1500), candidates, isBug: isBug(f.issuetype), searchError, reported: (f.labels || []).includes(MARK), isSample: (f.labels || []).includes(SAMPLE) };
}

// Writes the verdict back to Jira: labels, an evidence comment that @mentions the
// original fixer, and a "relates to" link to the earlier fix. Runs at most once per issue.
// Automatic runs (force=false) only speak up for a bug with a likely match; a person
// can still post a possible match from the panel or Rovo.
export async function reportIssue(issueKey, { force = false, asUser = false, earlierKey = null } = {}) {
  const r = withChosenFix(await analyseIssue(issueKey, { asUser }), earlierKey);
  if (r.isSample && !force) return r;
  if (r.reported || !r.original) return r;
  if (!force && (!r.isBug || r.verdict !== 'likely')) return r;
  const labels = [MARK, r.release.status === 'upgrade' ? FIXED : SUSPECT];
  await jira(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ update: { labels: labels.map((l) => ({ add: l })) } })
  }, asUser);
  await jira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(adfComment({ ...r, notify: force }))
  }, asUser);
  if (r.original) {
    try {
      await jira(route`/rest/api/3/issueLink`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(linkBody(r.issueKey, r.original.key))
      }, asUser);
    } catch (e) {
      console.error(`Regression Radar link failed: ${e.message}`);
    }
  }
  return { ...r, reported: true };
}

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

// Creates and closes the sample bugs, as the person who asked, so an empty project has
// a history to compare with. Does nothing if they are already there.
export async function loadSamples(projectKey) {
  const key = String(projectKey).replace(/[^A-Za-z0-9_]/g, '');
  const jql = `project = "${key}" AND labels = ${SAMPLE}`;
  const have = await jira(route`/rest/api/3/search/jql?jql=${jql}&maxResults=${1}&fields=summary`, undefined, true);
  if (have.issues.length) return { created: 0 };
  const meta = await jira(route`/rest/api/3/issue/createmeta/${key}/issuetypes`, undefined, true);
  const bug = (meta.issueTypes || []).find((t) => !t.subtask && /bug|defect/i.test(t.name));
  if (!bug) throw new Error('This project has no Bug work type. Add one, or try a software project.');
  const keys = [];
  for (const b of SAMPLE_BUGS) {
    const issue = await jira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        fields: {
          project: { key },
          issuetype: { id: bug.id },
          summary: b.summary,
          labels: [SAMPLE],
          description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: b.description }] }] }
        }
      })
    }, true);
    keys.push(issue.key);
  }
  for (const k of keys) {
    const { transitions } = await jira(route`/rest/api/3/issue/${k}/transitions`, undefined, true);
    const done = transitions.find((t) => t.to && t.to.statusCategory && t.to.statusCategory.key === 'done');
    if (!done) throw new Error(`Created ${keys.join(', ')}, but this workflow has no direct step to Done. Close them by hand to continue.`);
    await jira(route`/rest/api/3/issue/${k}/transitions`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ transition: { id: done.id } }) }, true);
  }
  return { created: keys.length };
}
