import Resolver from '@forge/resolver';
import { analyseIssue, applyTriage } from './jira';

const resolver = new Resolver();

function issueKeyFrom(req) {
  const ext = req.context && req.context.extension;
  return ext && ext.issue && ext.issue.key;
}

resolver.define('analyse', async (req) => {
  const key = issueKeyFrom(req);
  if (!key) return { error: 'No issue in context' };
  try {
    return await analyseIssue(key);
  } catch (e) {
    return { error: e.message };
  }
});

resolver.define('apply', async (req) => {
  const key = issueKeyFrom(req);
  if (!key) return { error: 'No issue in context' };
  try {
    return await applyTriage(key);
  } catch (e) {
    return { error: e.message };
  }
});

export const handler = resolver.getDefinitions();

// Product trigger: triage every new issue automatically.
export async function onIssueCreated(event) {
  const key = event && event.issue && (event.issue.key || event.issue.id);
  if (!key) return;
  try {
    await applyTriage(key);
  } catch (e) {
    console.error(`Triage Desk failed for ${key}: ${e.message}`);
  }
}

export { rovoAnalyse, rovoApply } from './rovo';
