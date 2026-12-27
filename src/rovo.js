import { analyseIssue, reportIssue } from './jira';
import { releaseText, resolveIssueKey } from './radar';

const day = (iso) => (iso ? String(iso).slice(0, 10) : null);

function brief(r) {
  const fix = (m) => ({
    key: m.key,
    summary: m.summary,
    wordMatch: m.score === null ? 'none, matched by meaning' : `${Math.round(m.score * 100)}%`,
    resolved: day(m.resolved),
    fixShipped: day(m.shipped),
    fixVersions: m.fixVersions,
    fixedBy: m.assignee ? m.assignee.displayName : null,
    evidence: { sharedWords: m.sharedWords, sharedComponents: m.sharedComponents }
  });
  return {
    issue: r.issueKey,
    summary: r.summary,
    level: r.verdict,
    verdict: r.headline,
    aiComparison: r.ai.status === 'match' ? { sameFault: r.ai.reason, thisReportSays: r.ai.newQuote, earlierReportSaid: r.ai.earlierQuote } : { result: r.ai.status, note: r.ai.reason || r.ai.why },
    release: releaseText(r),
    earlierFix: r.original ? fix(r.original) : null,
    timesFixedBefore: r.timesFixedBefore,
    history: r.history.map(fix),
    resolvedIssuesChecked: r.searched,
    searchFailed: r.searchError ? 'The search of earlier fixes failed, so say that nothing could be checked.' : undefined,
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

// For a person who doubts the automatic answer: the same bugs the check was shown, so the
// agent can go through them again and discuss them.
export const rovoCandidates = (payload) =>
  run(payload, async (k) => {
    const r = await analyseIssue(k, { asUser: true });
    return {
      issue: r.issueKey,
      summary: r.summary,
      description: r.description,
      fixedBugs: r.candidates.map((c) => ({ key: c.key, summary: c.summary, description: String(c.description || '').slice(0, 300), shipped: day(c.shipped || c.resolved), fixVersions: c.fixVersions, components: c.components, fixedBy: c.assignee ? c.assignee.displayName : null }))
    };
  }, 'look up earlier fixes for');

export const rovoReport = (payload) =>
  run(payload, async (k) => {
    const earlierKey = payload.earlierIssueKey ? resolveIssueKey({ issueKey: payload.earlierIssueKey }) : null;
    if (payload.earlierIssueKey && !earlierKey) return { error: `${payload.earlierIssueKey} is not an issue key.` };
    const before = await analyseIssue(k, { asUser: true });
    if (before.reported) return { ...brief(before), done: `${k} already has a Regression Radar comment, so nothing was posted.` };
    const quotes = payload.newQuote && payload.earlierQuote ? { newQuote: payload.newQuote, earlierQuote: payload.earlierQuote, reason: String(payload.reason || '').slice(0, 240) } : null;
    const r = await reportIssue(k, { force: true, asUser: true, earlierKey, quotes });
    if (r.quoteRefused) return { error: `Nothing was posted. To link ${earlierKey}, pass words copied exactly from ${k} as newQuote and from ${earlierKey} as earlierQuote.` };
    if (r.chosenMissing) return { error: `${earlierKey} is not one of the fixed bugs compared with ${k}, so nothing was posted.` };
    return { ...brief(r), done: r.original ? `${r.warning ? `${r.warning} ` : ''}The evidence for ${r.original.key} is in a comment on ${k}${r.fixer ? ` that mentions ${r.fixer.displayName}` : '; nobody was mentioned because the earlier fix has no assignee'}.` : `Nothing was posted: no earlier fix matches ${k}.` };
  }, 'report on');
