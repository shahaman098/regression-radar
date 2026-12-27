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
