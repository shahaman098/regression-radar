import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VERDICT_TEXT, UNLINKED_TEXT, formatFiledDate, exampleNoteParts,
  calibrationLine, proofFigures, proofSummary, proofApacheSummary, leaveOutKey,
  gapText, plainText, nextStep, versionAnswer, replyText, proofBars, proofCaption, REPLY_ENDING,
} from '../src/logic.js';

test('verdict words and the unlinked line are exact', () => {
  assert.deepEqual(VERDICT_TEXT, {
    likely: 'Strong match. Read this one first.',
    possible: 'Possible match. Compare them.',
    none: 'Nothing close enough',
  });
  assert.equal(UNLINKED_TEXT, "On 27 December 2026 the two reports were not linked on Apache's tracker.");
});

test('formatFiledDate writes a full day month year', () => {
  assert.equal(formatFiledDate('2019-04-18'), '18 April 2019');
  assert.equal(formatFiledDate('2018-11-06'), '6 November 2018');
  assert.equal(formatFiledDate('2026-02-23T12:30:00Z'), '23 February 2026');
  assert.equal(formatFiledDate('2019-02-30'), '');
  assert.equal(formatFiledDate(''), '');
});

test('exampleNoteParts describes only a real report', () => {
  const example = { key: 'KAFKA-8255', filed: '2019-04-18' };
  assert.deepEqual(exampleNoteParts(example), {
    before: 'A real report, filed on 18 April 2019 as ',
    key: 'KAFKA-8255',
    after: '. Searching only fixes made before that day.',
  });
  assert.equal(exampleNoteParts({ key: '', filed: '2019-04-18' }), null);
  assert.equal(exampleNoteParts({ key: 'KAFKA-1', filed: '' }), null);
});

test('calibrationLine uses the numbers and wording for each verdict', () => {
  const cal = {
    likely: { of: 51, right: 21 },
    possible: { of: 189, right: 31 },
    none: { of: 436, missed: 82 },
  };
  assert.equal(
    calibrationLine(cal, 'likely'),
    "In our test, a strong match was the exact bug Apache's team had linked 21 times out of 51."
  );
  assert.equal(
    calibrationLine(cal, 'possible'),
    'In our test, a possible match was the exact linked bug 31 times out of 189. Treat it as a lead.'
  );
  assert.equal(
    calibrationLine(cal, 'none'),
    'In our test, an earlier fix still existed 82 times out of 436 when nothing close was found.'
  );

  const other = {
    likely: { of: 7, right: 3 },
    possible: { of: 9, right: 2 },
    none: { of: 11, missed: 4 },
  };
  assert.match(calibrationLine(other, 'likely'), /3 times out of 7\.$/);
  assert.match(calibrationLine(other, 'possible'), /2 times out of 9\. Treat it as a lead\.$/);
  assert.match(calibrationLine(other, 'none'), /4 times out of 11 when nothing close was found\.$/);
  assert.equal(calibrationLine(null, 'likely'), null);
});

test('proof figures and summaries come from calibration numbers', () => {
  const cal = {
    repeats: 169,
    ordinary: 507,
    projects: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
    recall: { top1: 69, top3: 95, top10: 113 },
    recallWordsOnly: { top1: 66, top3: 82, top10: 104 },
    likely: { of: 51, right: 21 },
    github: {
      repeats: 234,
      projects: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
      recall: { top1: 84, top3: 110, top10: 147 },
      recallWordsOnly: { top1: 53, top3: 79, top10: 117 },
      recallGitHub: { top1: 23, top3: 40, top10: 59 },
    },
  };
  assert.deepEqual(proofFigures(cal), [
    { number: '110 of 234', label: 'repeat bugs had the original fix in our top 3' },
    { number: '79 of 234', label: 'with keyword ranking' },
    { number: '40 of 234', label: "in GitHub's own order" },
  ]);
  assert.equal(
    proofSummary(cal),
    'Measured on 27 December 2026 on 9 GitHub projects the model never trained on, among them Rust, Godot and Home Assistant. Each repeat is an issue the maintainers closed as a duplicate of an earlier fix. All three rankings had the same issues to choose from.'
  );
  assert.equal(
    proofApacheSummary(cal),
    'On 8 Apache projects the original was in the top 3 for 95 of 169 repeats, against 82 with keywords. There, a strong match was the exact bug the team had linked 21 times out of 51. Some of the others look like the same fault coming back with nobody linking the two.'
  );

  const other = {
    repeats: 5,
    projects: ['A', 'B'],
    recall: { top3: 4 },
    recallWordsOnly: { top3: 3 },
    likely: { right: 2, of: 6 },
    github: {
      repeats: 10,
      projects: ['a', 'b', 'c'],
      recall: { top3: 7 },
      recallWordsOnly: { top3: 5 },
      recallGitHub: { top3: 2 },
    },
  };
  assert.deepEqual(proofFigures(other).map((item) => item.number), ['7 of 10', '5 of 10', '2 of 10']);
  assert.match(proofSummary(other), /^Measured on 27 December 2026 on 3 GitHub projects .* All three rankings had the same issues to choose from\.$/);
  assert.match(proofApacheSummary(other), /^On 2 Apache projects the original was in the top 3 for 4 of 5 repeats, against 3 with keywords\..*2 times out of 6\. Some of the others look like the same fault coming back with nobody linking the two\.$/);
});

test('leaveOutKey removes the bug and keeps vector rows aligned', () => {
  const bugs = [['A-1'], ['A-2'], ['A-3']];
  const vectors = new Int8Array([1, 2, 3, 4, 5, 6]);
  const result = leaveOutKey(bugs, vectors, 'A-2', 2);
  assert.deepEqual(result.bugs.map((item) => item[0]), ['A-1', 'A-3']);
  assert.deepEqual(Array.from(result.vectors), [1, 2, 5, 6]);

  const all = leaveOutKey(bugs, vectors, 'A-9', 2);
  assert.deepEqual(all.bugs.map((item) => item[0]), ['A-1', 'A-2', 'A-3']);
  assert.deepEqual(Array.from(all.vectors), [1, 2, 3, 4, 5, 6]);

  const none = leaveOutKey(bugs, vectors, '', 2);
  assert.equal(none.bugs, bugs);
  assert.equal(none.vectors, vectors);
});


test('gapText rounds to months and years, and uses days under a month', () => {
  assert.equal(gapText('2016-11-24', '2026-02-23'), '9 years and 3 months later');
  assert.equal(gapText('2026-02-01', '2026-02-20'), '19 days later');
  assert.equal(gapText('2026-02-01', '2026-02-02'), '1 day later');
  assert.equal(gapText('2026-02-01', '2026-02-01'), 'Same day');
  assert.equal(gapText('2026-02-01', '2026-03-05'), '1 month later');
  assert.equal(gapText('2025-12-27', '2026-12-27'), '1 year later');
  assert.equal(gapText('2020-01-15', '2022-03-20'), '2 years and 2 months later');
  assert.equal(gapText('2026-01-01', '2020-01-01'), '');
  assert.equal(gapText('', '2026-01-01'), '');
});

test('plainText strips Markdown and Jira signs and caps the length', () => {
  const text = plainText('### Problem\n*The* `testFoo` hangs. {code}See [the log|https://example.com] and **bold** text.{code}');
  assert.equal(text, 'Problem The testFoo hangs. See the log and bold text.');
  assert.ok(!/[#*`{}]/.test(text));
  const long = plainText('word '.repeat(200));
  assert.ok(long.length <= 320);
  assert.ok(long.endsWith('…'));
  assert.equal(plainText('short', 320), 'short');
});

test('nextStep and versionAnswer follow the brief', () => {
  assert.equal(nextStep('likely', 'returned'), 'Reopen the old bug or link it. The fix may not have held.');
  assert.equal(nextStep('likely', 'upgrade'), 'Ask the reporter to try the newer version first.');
  assert.equal(nextStep('possible', 'unknown'), 'Open the earlier fix and compare the cause.');
  assert.equal(nextStep('likely', null), 'Open the earlier fix and compare the cause.');
  assert.equal(nextStep('none', null), 'Treat it as new, and keep in mind that this tool misses many repeats.');
  assert.equal(versionAnswer({ github: true, version: '3.5.0', answer: 'x' }), 'GitHub does not record which release holds a fix.');
  assert.equal(versionAnswer({ version: '' }), 'Add a version to check this.');
  assert.equal(versionAnswer({ version: '3.5.0', answer: 'Reported on 3.5.0.' }), 'Reported on 3.5.0.');
});

test('replyText names the fix with its link and the version answer', () => {
  const url = 'https://issues.apache.org/jira/browse/YARN-5920';
  const withVersion = replyText({
    key: 'YARN-5920', url,
    versionAnswer: 'Reported on 3.5.0, which already contains that fix, so the fix may not have held.',
  });
  assert.ok(withVersion.includes('YARN-5920'));
  assert.ok(withVersion.includes(url));
  assert.ok(withVersion.includes('This was reported on 3.5.0, which already contains that fix'));
  assert.ok(withVersion.endsWith(REPLY_ENDING));
  assert.equal(withVersion.split('. ').length - 1, 3, 'four sentences');
  const plain = replyText({ key: 'KAFKA-8255', url: 'https://example.com/1' });
  assert.equal(plain, `This may be a repeat of an earlier fix, KAFKA-8255 (https://example.com/1). ${REPLY_ENDING}`);
  assert.equal(replyText({}), null);
});

test('proofBars and proofCaption come from the GitHub calibration numbers', () => {
  const cal = {
    github: {
      repeats: 234,
      projects: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
      recall: { top3: 110 }, recallWordsOnly: { top3: 79 }, recallGitHub: { top3: 40 },
    },
  };
  assert.deepEqual(proofBars(cal), [
    { label: "GitHub's own order", value: 40, strong: false },
    { label: 'Keywords', value: 79, strong: false },
    { label: 'Regression Radar', value: 110, strong: true },
  ]);
  assert.equal(proofCaption(cal), 'How often the original fix was in the top 3, for 234 real repeats from 9 GitHub projects the model never trained on, such as Rust, Godot and Home Assistant.');
  assert.deepEqual(proofBars(null), []);
  assert.equal(proofCaption(null), null);
});
