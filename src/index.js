import Resolver from '@forge/resolver';
import { analyseIssue, reportIssue } from './jira';

const resolver = new Resolver();

function issueKeyFrom(req) {
  const ext = req.context && req.context.extension;
  return ext && ext.issue && ext.issue.key;
}

async function safe(fn) {
  try {
    return await fn();
  } catch (e) {
    return { error: e.message };
  }
}

resolver.define('analyse', (req) => {
  const key = issueKeyFrom(req);
  return key ? safe(() => analyseIssue(key, { asUser: true })) : { error: 'No issue in context' };
});

resolver.define('report', (req) => {
  const key = issueKeyFrom(req);
  return key ? safe(() => reportIssue(key, { force: true, asUser: true })) : { error: 'No issue in context' };
});

export const handler = resolver.getDefinitions();

// Product trigger: check every new issue against the project's earlier fixes.
export async function onIssueCreated(event) {
  const key = event && event.issue && (event.issue.key || event.issue.id);
  if (!key) return;
  try {
    await reportIssue(key);
  } catch (e) {
    console.error(`Regression Radar failed for ${key}: ${e.message}`);
  }
}

export { rovoCheck, rovoHistory, rovoReport } from './rovo';
