import { analyseIssue, reportIssue } from './jira';
import { releaseText, resolveIssueKey } from './radar';

const day = (iso) => (iso ? String(iso).slice(0, 10) : null);

function brief(r) {
  const fix = (m) => ({
    key: m.key,
    summary: m.summary,
    match: m.score === null ? 'chosen by meaning' : `${Math.round(m.score * 100)}%`,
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
    release: releaseText(r),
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

// Word matching misses a bug that was reported in different words. This hands Rovo the
// fixed bugs from the same search so the agent can compare what they mean.
export const rovoCandidates = (payload) =>
  run(payload, async (k) => {
    const r = await analyseIssue(k, { asUser: true });
    return {
      issue: r.issueKey,
      summary: r.summary,
      description: r.description,
      fixedBugs: r.candidates.slice(0, 40).map((c) => ({ key: c.key, summary: c.summary, shipped: day(c.shipped || c.resolved), fixVersions: c.fixVersions, components: c.components, fixedBy: c.assignee ? c.assignee.displayName : null }))
    };
  }, 'look up earlier fixes for');

export const rovoReport = (payload) =>
  run(payload, async (k) => {
    const earlierKey = payload.earlierIssueKey ? resolveIssueKey({ issueKey: payload.earlierIssueKey }) : null;
    if (payload.earlierIssueKey && !earlierKey) return { error: `${payload.earlierIssueKey} is not an issue key.` };
    const before = await analyseIssue(k, { asUser: true });
    if (before.reported) return { ...brief(before), done: `${k} already has a Regression Radar comment, so nothing was posted.` };
    const r = await reportIssue(k, { force: true, asUser: true, earlierKey });
    if (r.chosenMissing) return { error: `${earlierKey} is not one of the fixed bugs compared with ${k}, so nothing was posted.` };
    return { ...brief(r), done: r.original ? `${k} is linked to ${r.original.key}, with the evidence in a comment${r.fixer ? ` that mentions ${r.fixer.displayName}` : '; nobody was mentioned because the earlier fix has no assignee'}.` : `Nothing was posted: no earlier fix matches ${k}.` };
  }, 'report on');
