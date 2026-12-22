import { analyseIssue, applyTriage } from './jira';
import { resolveIssueKey } from './triage';

function summarise(r) {
  return {
    issue: r.issueKey,
    summary: r.summary,
    suggestedPriority: r.priority,
    type: r.type,
    area: r.area,
    labels: r.labels,
    possibleDuplicates: r.duplicates.map((d) => ({ key: d.key, summary: d.summary, status: d.status, match: `${Math.round(d.score * 100)}%` })),
    suggestedOwner: r.owner ? `${r.owner.displayName} (handled ${r.owner.count} similar)` : null,
    reasons: r.reasons,
    alreadyTriaged: r.applied
  };
}

export async function rovoAnalyse(payload) {
  const key = resolveIssueKey(payload);
  if (!key) return { error: 'Tell me which issue, for example SUP-12, or open this chat on an issue.' };
  try {
    return summarise(await analyseIssue(key));
  } catch (e) {
    return { error: `Could not read ${key}: ${e.message}` };
  }
}

export async function rovoApply(payload) {
  const key = resolveIssueKey(payload);
  if (!key) return { error: 'Tell me which issue to triage, for example SUP-12.' };
  try {
    const r = await applyTriage(key);
    return { ...summarise(r), done: `Added ${r.labels.join(', ')} and posted a triage comment on ${key}.` };
  } catch (e) {
    return { error: `Could not update ${key}: ${e.message}` };
  }
}
