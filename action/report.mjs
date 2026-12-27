import { formatFiledDate, VERDICT_TEXT } from '../src/logic.js';

export const COMMENT_MARKER = '<!-- regression-radar -->';

function collapse(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

// Titles come from strangers. Collapse whitespace, escape Markdown and HTML,
// and break @mentions and #references with a zero-width space.
export function escapeTitle(text) {
  return collapse(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\`*_{}\[\]()#+\-.!|~])/g, '\\$1')
    .replace(/#/g, '#\u200B')
    .replace(/@/g, '@\u200B');
}

function issueHref(owner, repo, key) {
  if (!owner || !repo) return null;
  const match = /^#?(\d+)$/.exec(String(key ?? '').trim());
  if (!match) return null;
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${match[1]}`;
}

function fixFrom(item) {
  if (!item) return null;
  const bug = Array.isArray(item.bug) ? item.bug : Array.isArray(item) ? item : null;
  if (!bug) return null;
  return {
    key: String(bug[0] ?? ''),
    title: String(bug[1] ?? ''),
    resolved: bug[3] ? String(bug[3]) : '',
    score: typeof item.score === 'number' ? item.score : null,
  };
}

function dateLabel(resolved) {
  return formatFiledDate(resolved) || collapse(resolved) || 'date not recorded';
}

function linkLabel(fix, owner, repo) {
  const title = escapeTitle(fix.title || fix.key || 'earlier fix');
  const digits = /^#?(\d+)$/.exec(String(fix.key ?? '').trim());
  const key = digits ? `#${digits[1]}` : escapeTitle(fix.key);
  const href = issueHref(owner, repo, fix.key);
  const label = href ? `[${key} ${title}](${href})` : `${key} ${title}`;
  return `${label}, closed ${escapeTitle(dateLabel(fix.resolved))}`;
}

export function decideComment({ verdict: verdictName, comment = 'true', alreadyCommented = false } = {}) {
  const wanted = comment === true || String(comment).trim().toLowerCase() === 'true';
  return verdictName === 'likely' && wanted && !alreadyCommented;
}

export function hasMarker(comments) {
  if (!Array.isArray(comments)) return false;
  return comments.some((comment) => typeof comment?.body === 'string' && comment.body.includes(COMMENT_MARKER));
}

// One short comment for a strong match. Returns null when there is no fix to name.
export function commentText({ owner, repo, top3 } = {}) {
  const fixes = (Array.isArray(top3) ? top3 : []).map(fixFrom).filter(Boolean);
  if (!fixes.length) return null;
  const [first, ...rest] = fixes;
  const lines = [
    COMMENT_MARKER,
    `Possible earlier fix: ${linkLabel(first, owner, repo)}. This is an automatic suggestion and may be wrong.`,
  ];
  const others = rest.slice(0, 2);
  if (others.length) {
    lines.push('', 'Other close matches:');
    for (const fix of others) lines.push(`- ${linkLabel(fix, owner, repo)}`);
  }
  return lines.join('\n');
}

// Always written to the job summary, whatever the verdict.
export function summaryText({ owner, repo, verdict: verdictName = 'none', top3 } = {}) {
  const fixes = (Array.isArray(top3) ? top3 : []).map(fixFrom).filter(Boolean).slice(0, 3);
  const meaning = VERDICT_TEXT[verdictName] || VERDICT_TEXT.none;
  const lines = [
    '## Regression Radar',
    '',
    `**Verdict:** \`${verdictName}\`: ${meaning}`,
    '',
  ];
  if (fixes.length) {
    lines.push(verdictName === 'none' ? 'Closest earlier fixes (probably different):' : 'Closest earlier fixes:');
    lines.push('');
    fixes.forEach((fix, index) => {
      lines.push(`${index + 1}. ${linkLabel(fix, owner, repo)}`);
    });
  } else {
    lines.push('No earlier fixes were found to compare.');
  }
  return lines.join('\n');
}
