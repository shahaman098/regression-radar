import api, { route } from '@forge/api';
import { analyse, buildJql, adfComment, linkBody } from './radar';

export const MARK = 'regression-radar';
export const SUSPECT = 'regression-suspect';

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

export async function analyseIssue(issueKey, { asUser = false } = {}) {
  const issue = await jira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,project,labels,components,issuetype`, undefined, asUser);
  const f = issue.fields;
  const bug = {
    key: issue.key || issueKey,
    summary: f.summary || '',
    description: adfToText(f.description),
    components: (f.components || []).map((c) => c.name)
  };
  const projectKey = f.project && f.project.key;

  let fixes = [];
  let searchError = null;
  const jql = buildJql(projectKey, bug.key, `${bug.summary} ${bug.summary} ${bug.description}`);
  if (jql) {
    try {
      const found = await jira(route`/rest/api/3/search/jql?jql=${jql}&maxResults=${100}&fields=summary,assignee,resolutiondate,fixVersions,components,status,issuetype,resolution`, undefined, asUser);
      // Only real fixes count: bugs resolved as fixed, not stories, duplicates or "won't do".
      const fixed = (found && found.issues ? found.issues : []).filter(
        (i) => isBug(i.fields.issuetype) && !(i.fields.resolution && NOT_FIXED.test(i.fields.resolution.name || ''))
      );
      fixes = fixed.map((i) => ({
        key: i.key,
        summary: i.fields.summary || '',
        status: (i.fields.status && i.fields.status.name) || '',
        resolved: i.fields.resolutiondate || null,
        fixVersions: (i.fields.fixVersions || []).map((v) => v.name),
        shipped: (i.fields.fixVersions || []).map((v) => v.releaseDate).filter(Boolean).sort()[0] || null,
        components: (i.fields.components || []).map((c) => c.name),
        assignee: person(i.fields.assignee)
      }));
    } catch (e) {
      searchError = e.message;
      console.error(`Regression Radar search failed: ${e.message}`);
    }
  }
  return { ...analyse(bug, fixes), isBug: isBug(f.issuetype), searchError, reported: (f.labels || []).includes(MARK) };
}

// Writes the verdict back to Jira: labels, an evidence comment that @mentions the
// original fixer, and a "relates to" link to the earlier fix. Runs at most once per issue.
// Automatic runs (force=false) only speak up for a bug with a likely match; a person
// can still post a possible match from the panel or Rovo.
export async function reportIssue(issueKey, { force = false, asUser = false } = {}) {
  const r = await analyseIssue(issueKey, { asUser });
  if (r.reported && !force) return r;
  if (!force && (!r.isBug || r.verdict !== 'likely')) return r;
  const labels = [MARK, ...(r.verdict === 'none' ? [] : [SUSPECT])];
  await jira(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ update: { labels: labels.map((l) => ({ add: l })) } })
  });
  await jira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(adfComment(r))
  });
  if (r.original) {
    try {
      await jira(route`/rest/api/3/issueLink`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(linkBody(r.issueKey, r.original.key))
      });
    } catch (e) {
      console.error(`Regression Radar link failed: ${e.message}`);
    }
  }
  return { ...r, reported: true };
}
