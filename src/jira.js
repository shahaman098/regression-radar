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

async function jira(path, options) {
  const res = await api.asApp().requestJira(path, options);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Jira ${res.status}: ${body.slice(0, 200)}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const person = (u) => (u ? { accountId: u.accountId, displayName: u.displayName } : null);

export async function analyseIssue(issueKey) {
  const issue = await jira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,project,labels,components`);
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
      const found = await jira(route`/rest/api/3/search/jql?jql=${jql}&maxResults=${50}&fields=summary,assignee,resolutiondate,fixVersions,components,status`);
      fixes = (found && found.issues ? found.issues : []).map((i) => ({
        key: i.key,
        summary: i.fields.summary || '',
        status: (i.fields.status && i.fields.status.name) || '',
        resolved: i.fields.resolutiondate || null,
        fixVersions: (i.fields.fixVersions || []).map((v) => v.name),
        components: (i.fields.components || []).map((c) => c.name),
        assignee: person(i.fields.assignee)
      }));
    } catch (e) {
      searchError = e.message;
      console.error(`Regression Radar search failed: ${e.message}`);
    }
  }
  return { ...analyse(bug, fixes), searchError, reported: (f.labels || []).includes(MARK) };
}

// Writes the verdict back to Jira: labels, an evidence comment that @mentions the
// original fixer, and a "relates to" link to the earlier fix. Runs at most once per issue.
export async function reportIssue(issueKey, { force = false } = {}) {
  const r = await analyseIssue(issueKey);
  if (r.reported && !force) return r;
  if (r.verdict === 'none' && !force) return r;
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
