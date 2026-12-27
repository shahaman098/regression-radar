import Resolver from '@forge/resolver';
import { analyseIssue, loadSamples, projectRadar, reportIssue } from './jira';
import { releaseText } from './radar';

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

// The panel does not need the raw candidate list.
const forPanel = ({ candidates, description, bugText, ...r }) => ({ ...r, releaseText: releaseText(r) });

resolver.define('project', (req) => {
  const ext = req.context && req.context.extension;
  const key = ext && ext.project && ext.project.key;
  return key ? safe(() => projectRadar(key)) : { error: 'No project in context' };
});

resolver.define('samples', (req) => {
  const ext = req.context && req.context.extension;
  const key = ext && ext.project && ext.project.key;
  return key ? safe(() => loadSamples(key)) : { error: 'No project in context' };
});

resolver.define('analyse', (req) => {
  const key = issueKeyFrom(req);
  return key ? safe(async () => forPanel(await analyseIssue(key, { asUser: true }))) : { error: 'No issue in context' };
});

resolver.define('report', (req) => {
  const key = issueKeyFrom(req);
  return key ? safe(async () => forPanel(await reportIssue(key, { force: true, asUser: true }))) : { error: 'No issue in context' };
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

export { rovoCheck, rovoCandidates, rovoReport } from './rovo';
