import { analyseIssue, reportIssue } from './jira';
import { resolveIssueKey } from './radar';

const day = (iso) => (iso ? String(iso).slice(0, 10) : null);

function brief(r) {
  const fix = (m) => ({
    key: m.key,
    summary: m.summary,
    match: `${Math.round(m.score * 100)}%`,
    resolved: day(m.resolved),
    fixShipped: day(m.shipped),
    fixVersions: m.fixVersions,
    fixedBy: m.assignee ? m.assignee.displayName : null,
    evidence: { sharedWords: m.sharedWords, sharedComponents: m.sharedComponents }
  });
  return {
    issue: r.issueKey,
    summary: r.summary,
    verdict: r.headline,
    earlierFix: r.original ? fix(r.original) : null,
    timesFixedBefore: r.timesFixedBefore,
    history: r.history.map(fix),
    resolvedIssuesChecked: r.searched,
    alreadyReported: r.reported
  };
}

async function run(payload, fn, verb) {
  const key = resolveIssueKey(payload);
  if (!key) return { error: `Tell me which issue to ${verb}, for example SUP-12, or open this chat on an issue.` };
  try {
    return await fn(key);
  } catch (e) {
    return { error: `Could not ${verb} ${key}: ${e.message}` };
  }
}

export const rovoCheck = (payload) => run(payload, async (k) => brief(await analyseIssue(k, { asUser: true })), 'check');

export const rovoHistory = (payload) =>
  run(payload, async (k) => {
    const b = brief(await analyseIssue(k, { asUser: true }));
    return { issue: b.issue, timesFixedBefore: b.timesFixedBefore, history: b.history, resolvedIssuesChecked: b.resolvedIssuesChecked };
  }, 'look up history for');

export const rovoReport = (payload) =>
  run(payload, async (k) => {
    const r = await reportIssue(k, { force: true, asUser: true });
    return { ...brief(r), done: r.original ? `Linked ${k} to ${r.original.key}, posted the evidence and notified ${r.fixer ? r.fixer.displayName : 'the team'}.` : `Posted on ${k} that no earlier fix matches.` };
  }, 'report on');
