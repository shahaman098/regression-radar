export const VERDICT_TEXT = {
  likely: 'Strong match. Read this one first.',
  possible: 'Possible match. Compare them.',
  none: 'Nothing close enough',
};

export const UNLINKED_TEXT = "On 27 December 2026 the two reports were not linked on Apache's tracker.";

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function formatFiledDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? '').trim());
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return '';
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return '';
  }
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

export function exampleNoteParts(example) {
  if (!example || !example.key) return null;
  const date = formatFiledDate(example.filed);
  if (!date) return null;
  return {
    before: `A real report, filed on ${date} as `,
    key: String(example.key),
    after: '. Searching only fixes made before that day.',
  };
}

export function calibrationLine(cal, verdictName) {
  if (!cal) return null;
  const entry = cal[verdictName];
  if (verdictName === 'likely' && entry && isNumber(entry.right) && isNumber(entry.of)) {
    return `In our test, a strong match was the exact bug Apache's team had linked ${entry.right} times out of ${entry.of}.`;
  }
  if (verdictName === 'possible' && entry && isNumber(entry.right) && isNumber(entry.of)) {
    return `In our test, a possible match was the exact linked bug ${entry.right} times out of ${entry.of}. Treat it as a lead.`;
  }
  if (verdictName === 'none' && entry && isNumber(entry.missed) && isNumber(entry.of)) {
    return `In our test, an earlier fix still existed ${entry.missed} times out of ${entry.of} when nothing close was found.`;
  }
  return null;
}

export function proofFigures(cal) {
  const github = cal?.github;
  if (!github) return [];
  const figures = [];
  const repeats = github.repeats;
  if (isNumber(github.recall?.top3) && isNumber(repeats)) {
    figures.push({
      number: `${github.recall.top3} of ${repeats}`,
      label: 'repeat bugs had the original fix in our top 3',
    });
  }
  if (isNumber(github.recallWordsOnly?.top3) && isNumber(repeats)) {
    figures.push({
      number: `${github.recallWordsOnly.top3} of ${repeats}`,
      label: 'with keyword ranking',
    });
  }
  if (isNumber(github.recallGitHub?.top3) && isNumber(repeats)) {
    figures.push({
      number: `${github.recallGitHub.top3} of ${repeats}`,
      label: "in GitHub's own order",
    });
  }
  return figures;
}

export function proofSummary(cal) {
  const github = cal?.github;
  if (!github || !Array.isArray(github.projects) || !isNumber(github.repeats)) return null;
  return `Measured on 27 December 2026 on ${github.projects.length} GitHub projects the model never trained on, among them Rust, Godot and Home Assistant. Each repeat is an issue the maintainers closed as a duplicate of an earlier fix. All three rankings had the same issues to choose from.`;
}

export function proofApacheSummary(cal) {
  if (!cal || !Array.isArray(cal.projects)) return null;
  if (!isNumber(cal.repeats) || !isNumber(cal.recall?.top3) || !isNumber(cal.recallWordsOnly?.top3)) return null;
  if (!isNumber(cal.likely?.right) || !isNumber(cal.likely?.of)) return null;
  return `On ${cal.projects.length} Apache projects the original was in the top 3 for ${cal.recall.top3} of ${cal.repeats} repeats, against ${cal.recallWordsOnly.top3} with keywords. There, a strong match was the exact bug the team had linked ${cal.likely.right} times out of ${cal.likely.of}. Some of the others look like the same fault coming back with nobody linking the two.`;
}

export function leaveOutKey(bugs, vectors, key, dims = 384) {
  const list = Array.isArray(bugs) ? bugs : [];
  if (!key) return { bugs: list, vectors };
  const wanted = String(key);
  const kept = [];
  const source = vectors && typeof vectors.subarray === 'function'
    ? vectors
    : Int8Array.from(vectors || []);
  const out = new Int8Array(list.length * dims);
  let row = 0;
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const itemKey = Array.isArray(item) ? item[0] : item?.key;
    if (String(itemKey ?? '') === wanted) continue;
    kept.push(item);
    if (source.length >= (i + 1) * dims) {
      out.set(source.subarray(i * dims, (i + 1) * dims), row * dims);
    }
    row += 1;
  }
  return { bugs: kept, vectors: out.subarray(0, row * dims) };
}

// --- Gap between the earlier fix and the new report -------------------------

function parseDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = Date.UTC(year, month - 1, day);
  const check = new Date(date);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return { year, month, day, time: date };
}

function daysInMonth(year, monthIndex) {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function addMonths(from, months) {
  const total = from.year * 12 + (from.month - 1) + months;
  const year = Math.floor(total / 12);
  const monthIndex = total - year * 12;
  const day = Math.min(from.day, daysInMonth(year, monthIndex));
  return Date.UTC(year, monthIndex, day);
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

// "9 years and 3 months later", "5 months later", "12 days later".
export function gapText(fromDate, toDate) {
  const from = parseDay(fromDate);
  const to = parseDay(toDate);
  if (!from || !to) return '';
  if (to.time < from.time) return '';
  const dayMs = 86400000;
  const days = Math.round((to.time - from.time) / dayMs);
  if (days === 0) return 'Same day';
  if (days < 30) return `${plural(days, 'day')} later`;
  let months = (to.year - from.year) * 12 + (to.month - from.month);
  if (to.day < from.day) months -= 1;
  if (months < 1) return `${plural(days, 'day')} later`;
  const anchor = addMonths(from, months);
  const nextAnchor = addMonths(from, months + 1);
  const rest = (to.time - anchor) / dayMs;
  const span = (nextAnchor - anchor) / dayMs;
  if (rest >= span / 2) months += 1;
  for (let guard = 0; guard < 24 && anchor > to.time; guard += 1) months -= 1;
  if (months >= 12) {
    const years = Math.floor(months / 12);
    const restMonths = months % 12;
    if (restMonths === 0) return `${plural(years, 'year')} later`;
    return `${plural(years, 'year')} and ${plural(restMonths, 'month')} later`;
  }
  return `${plural(months, 'month')} later`;
}

// --- Plain text of a Markdown or Jira description ---------------------------

export function plainText(input, max = 320) {
  let text = String(input ?? '');
  text = text.replace(/\r\n?/g, '\n');
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^|\]]+)\|([^\]]+)\]/g, '$1');
  text = text.replace(/\{code(?::[^}]*)?\}|\{noformat(?::[^}]*)?\}|\{quote\}|\{panel(?::[^}]*)?\}/g, ' ');
  text = text.replace(/<\/?[A-Za-z][^>]*>/g, ' ');
  text = text.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '');
  text = text.replace(/(^|\s)#{2,}\s+/g, '$1');
  text = text.replace(/^[ \t]*>[ \t]?/gm, '');
  text = text.replace(/^[ \t]*[-*+][ \t]+/gm, '');
  text = text.replace(/`([^`]*)`/g, '$1');
  text = text.replace(/\{\{([^}]*)\}\}/g, '$1');
  text = text.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2');
  text = text.replace(/\*(?=\S)([^*\n]*?\S)\*/g, '$1');
  text = text.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1');
  text = text.replace(/[`*]/g, '');
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const room = Math.max(0, max - 1);
  let cut = text.slice(0, room);
  const space = cut.lastIndexOf(' ');
  if (space > room - 40) cut = cut.slice(0, space);
  return `${cut.trimEnd()}…`;
}

// --- What to do next and how to answer the version question ---------------

export function nextStep(verdictName, releaseStatus) {
  if (releaseStatus === 'returned') return 'Reopen the old bug or link it. The fix may not have held.';
  if (releaseStatus === 'upgrade') return 'Ask the reporter to try the newer version first.';
  if (verdictName === 'likely' || verdictName === 'possible') return 'Open the earlier fix and compare the cause.';
  return 'Treat it as new, and keep in mind that this tool misses many repeats.';
}

export function versionAnswer({ github = false, version = '', answer = null } = {}) {
  if (github) return 'GitHub does not record which release holds a fix.';
  if (!String(version ?? '').trim()) return 'Add a version to check this.';
  if (answer) return answer;
  return 'No earlier fix matched, so there is no version to check.';
}

// --- A ready-written reply, copied and never posted -------------------------

export const REPLY_ENDING = 'Found with Regression Radar. Please check that the cause is the same.';

function lowerFirst(sentence) {
  const text = String(sentence ?? '').trim();
  if (!text) return '';
  return text[0].toLowerCase() + text.slice(1);
}

export function replyText({ key, url, versionAnswer: answer = '' } = {}) {
  const name = String(key ?? '').trim();
  if (!name) return null;
  const link = url ? `${name} (${url})` : name;
  const middle = answer ? ` This was ${lowerFirst(answer).replace(/\.$/, '')}.` : '';
  return `This may be a repeat of an earlier fix, ${link}.${middle} ${REPLY_ENDING}`;
}

// --- Proof bars for the GitHub test ----------------------------------------

export function proofBars(cal) {
  const github = cal?.github;
  if (!github) return [];
  const rows = [
    { label: "GitHub's own order", value: github.recallGitHub?.top3, strong: false },
    { label: 'Keywords', value: github.recallWordsOnly?.top3, strong: false },
    { label: 'Regression Radar', value: github.recall?.top3, strong: true },
  ];
  return rows.filter((row) => isNumber(row.value));
}

export function proofCaption(cal) {
  const github = cal?.github;
  if (!github || !isNumber(github.repeats) || !Array.isArray(github.projects)) return null;
  return `How often the original fix was in the top 3, for ${github.repeats} real repeats from ${github.projects.length} GitHub projects the model never trained on, such as Rust, Godot and Home Assistant.`;
}
