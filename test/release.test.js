import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseCheck, releaseText } from '../src/release.js';

const shipped = { versions: [{ name: '4.0.21', releaseDate: '2026-08-07' }, { name: '5.0.9', releaseDate: '2026-08-07' }] };

test('release check: a version that contains the fix means it came back', () => {
  assert.deepEqual(releaseCheck([{ name: '4.0.21' }], shipped), { status: 'returned', affected: '4.0.21' });
  assert.equal(releaseCheck([{ name: '4.0.25' }], shipped).status, 'returned');
  assert.equal(releaseCheck([{ name: '5.1.0' }], shipped).status, 'returned');
});

test('release check: an older version means upgrade, on the same branch when possible', () => {
  assert.deepEqual(releaseCheck([{ name: '5.0.3' }], shipped), { status: 'upgrade', affected: '5.0.3', target: '5.0.9' });
  assert.deepEqual(releaseCheck([{ name: '3.11.2' }], shipped), { status: 'upgrade', affected: '3.11.2', target: '4.0.21' });
});

test('release check says unknown rather than guess', () => {
  assert.equal(releaseCheck([{ name: '4.1.2' }], shipped).status, 'unknown');
  assert.equal(releaseCheck([], shipped).status, 'unknown');
  assert.equal(releaseCheck([{ name: 'Sprint 9' }], shipped).status, 'unknown');
});

test('release check matches exact names and falls back to release dates', () => {
  assert.deepEqual(releaseCheck([{ name: 'Sprint 9' }], { versions: [{ name: 'Sprint 9' }] }), { status: 'returned', affected: 'Sprint 9' });
  assert.deepEqual(
    releaseCheck([{ name: 'Sprint 8', releaseDate: '2026-07-27' }], { versions: [{ name: 'Sprint 9', releaseDate: '2026-08-07' }] }),
    { status: 'upgrade', affected: 'Sprint 8', target: 'Sprint 9' }
  );
  assert.equal(releaseCheck([{ name: 'APP-1' }], { versions: [] }).status, 'unknown');
});

test('release text explains returned, upgrade and unknown', () => {
  assert.equal(releaseText({ original: { key: 'A-1' }, release: { status: 'returned', affected: '4.0.21' } }), 'Reported on 4.0.21, which already contains that fix, so the fix may not have held.');
  assert.equal(releaseText({ original: { key: 'A-1' }, release: { status: 'upgrade', affected: '5.0.3', target: '5.0.9' } }), 'Reported on 5.0.3, which does not contain that fix. Upgrading to 5.0.9 may be all that is needed.');
  assert.equal(releaseText({ original: { key: 'A-1' }, release: { status: 'unknown' } }), 'The versions on these two bugs cannot be compared, so check whether this release has the fix.');
  assert.equal(releaseText({ release: { status: 'returned' } }), null);
  assert.equal(releaseText({ original: { key: 'A-1' }, release: { status: 'other' } }), null);
  assert.equal(releaseText({}), null);
});
