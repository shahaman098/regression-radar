import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMENT_MARKER,
  escapeTitle,
  decideComment,
  hasMarker,
  commentText,
  summaryText,
} from '../action/report.mjs';

const top = (key, title, resolved = '2026-05-20', score = 0.95) => ({
  bug: [`#${key}`, title, 'snippet', resolved, []],
  score,
  cosine: 0.8,
});

test('escapeTitle escapes Markdown, HTML and neutralises mentions and references', () => {
  const escaped = escapeTitle('Fix *bold* [link](x) <script> @alice #123');
  assert.ok(!escaped.includes('*bold*'));
  assert.ok(escaped.includes('\\*bold\\*'));
  assert.ok(escaped.includes('\\[link\\]\\(x\\)'));
  assert.ok(escaped.includes('&lt;script&gt;'));
  assert.ok(escaped.includes('@\u200Balice'));
  assert.ok(escaped.includes('#\u200B123'));
});

test('decideComment only comments for likely when comment is true and no marker exists', () => {
  assert.equal(decideComment({ verdict: 'likely', comment: 'true', alreadyCommented: false }), true);
  assert.equal(decideComment({ verdict: 'likely', comment: 'false', alreadyCommented: false }), false);
  assert.equal(decideComment({ verdict: 'likely', comment: 'true', alreadyCommented: true }), false);
  assert.equal(decideComment({ verdict: 'possible', comment: 'true', alreadyCommented: false }), false);
  assert.equal(decideComment({ verdict: 'none', comment: 'true', alreadyCommented: false }), false);
});

test('hasMarker finds the hidden comment marker', () => {
  assert.equal(hasMarker([{ body: 'hello' }, { body: `${COMMENT_MARKER}\nhi` }]), true);
  assert.equal(hasMarker([{ body: 'hello' }]), false);
  assert.equal(hasMarker(null), false);
});

test('commentText names the closest fix with link and date, and at most two others', () => {
  const text = commentText({
    owner: 'sveltejs',
    repo: 'svelte',
    top3: [
      top(18369, 'Fix precedence *bug*'),
      top(100, 'Second @bob'),
      top(101, 'Third'),
      top(102, 'Fourth'),
    ],
  });
  assert.ok(text.startsWith(COMMENT_MARKER));
  assert.ok(text.includes('https://github.com/sveltejs/svelte/issues/18369'));
  assert.ok(text.includes('20 May 2026'));
  assert.ok(text.includes('automatic suggestion'));
  assert.ok(text.includes('may be wrong'));
  assert.ok(text.includes('#100'));
  assert.ok(text.includes('#101'));
  assert.ok(!text.includes('#102'));
  assert.ok(!text.includes('@bob'));
  assert.ok(!text.includes('*bug*'));
});

test('commentText omits the others list when only one fix matches', () => {
  const text = commentText({ owner: 'o', repo: 'r', top3: [top(1, 'Only')] });
  assert.ok(text.includes('#1'));
  assert.ok(!text.includes('Other close matches'));
  assert.equal(commentText({ owner: 'o', repo: 'r', top3: [] }), null);
});

test('summaryText always shows the verdict and up to three linked fixes', () => {
  const text = summaryText({
    owner: 'o',
    repo: 'r',
    verdict: 'likely',
    top3: [top(1, 'One'), top(2, 'Two'), top(3, 'Three'), top(4, 'Four')],
  });
  assert.match(text, /## Regression Radar/);
  assert.match(text, /likely/);
  for (const n of [1, 2, 3]) {
    assert.ok(text.includes(`https://github.com/o/r/issues/${n}`));
  }
  assert.ok(!text.includes('/issues/4'));

  const empty = summaryText({ owner: 'o', repo: 'r', verdict: 'none', top3: [] });
  assert.match(empty, /none/);
  assert.match(empty, /No earlier fixes/);
});
