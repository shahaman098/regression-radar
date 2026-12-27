import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchFixedBugs, fetchIssue } from '../src/github.js';

function mockFetch(t, handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  t.after(() => { globalThis.fetch = original; });
}

test('requests carry a token only when one is given', async (t) => {
  const seen = [];
  mockFetch(t, async (url, init) => {
    seen.push({ url, auth: init?.headers?.Authorization ?? null });
    return { ok: true, status: 200, json: async () => ({ number: 1, title: 'x', items: [] }) };
  });

  await fetchIssue({ owner: 'o', repo: 'r', issue: 1 });
  await fetchIssue({ owner: 'o', repo: 'r', issue: 1 }, { token: 'secret-token' });
  assert.equal(seen[0].auth, null);
  assert.equal(seen[1].auth, 'Bearer secret-token');

  const start = seen.length;
  await fetchFixedBugs({ owner: 'o', repo: 'r' }, undefined, { title: 'Login' });
  const plain = seen.slice(start);
  assert.ok(plain.length >= 2);
  assert.ok(plain.every((item) => item.auth === null));

  const startToken = seen.length;
  await fetchFixedBugs({ owner: 'o', repo: 'r' }, undefined, { title: 'Login', token: 'secret-token' });
  const withToken = seen.slice(startToken);
  assert.ok(withToken.length >= 2);
  assert.ok(withToken.every((item) => item.auth === 'Bearer secret-token'));
});
