import api, { route } from '@forge/api';
import { classify, rankDuplicates, suggestOwner, buildJql, commentText, adfComment } from './triage';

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
  return res.status === 204 ? null : res.json();
}

export async function analyseIssue(issueKey) {
  const issue = await jira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,project,labels`);
  const summary = issue.fields.summary || '';
  const description = adfToText(issue.fields.description);
  const projectKey = issue.fields.project && issue.fields.project.key;
  const result = classify(summary, description);

  let candidates = [];
  const jql = buildJql(projectKey, issueKey, summary);
  if (jql) {
    let found = { issues: [] };
    try {
      found = await jira(route`/rest/api/3/search/jql?jql=${jql}&maxResults=${25}&fields=summary,status,assignee`);
    } catch (e) {
      console.error(`Triage Desk search failed: ${e.message}`);
    }
    candidates = (found.issues || []).map((i) => ({
      key: i.key,
      summary: i.fields.summary || '',
      status: (i.fields.status && i.fields.status.name) || '',
      assignee: i.fields.assignee ? { accountId: i.fields.assignee.accountId, displayName: i.fields.assignee.displayName } : null
    }));
  }

  return {
    issueKey,
    summary,
    ...result,
    searched: candidates.length,
    duplicates: rankDuplicates(summary, candidates),
    owner: suggestOwner(candidates),
    applied: (issue.fields.labels || []).some((l) => l.startsWith('triage-'))
  };
}

export async function applyTriage(issueKey) {
  const result = await analyseIssue(issueKey);
  await jira(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ update: { labels: result.labels.map((l) => ({ add: l })) } })
  });
  await jira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(adfComment(commentText(result)))
  });
  return { ...result, applied: true };
}
