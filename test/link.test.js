import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLink, parseCheckLink, fetchFixedBugs } from '../src/github.js';

const page = 'https://shahaman098.github.io/regression-radar/?x=1#proof';
const ref = { owner: 'sveltejs', repo: 'svelte', issue: 18375 };

test('a check link opens the same issue again', () => {
  const link = checkLink(ref, page);
  assert.equal(link, 'https://shahaman098.github.io/regression-radar/#check=sveltejs/svelte/issues/18375');
  assert.deepEqual(parseCheckLink(new URL(link).hash), ref);
});

test('there is no link without an issue number', () => {
  assert.equal(checkLink({ owner: 'a', repo: 'b', issue: null }, page), '');
  assert.equal(checkLink(null, page), '');
});

test('other page links and broken check links are ignored', () => {
  for (const hash of ['', '#proof', '#check=', '#check=a/b', '#check=a/b/pull/3', '#check=a/b/issues/0',
    '#check=../../x/issues/1', '#check=a/<img>/issues/1', '#check=%zz/b/issues/1', null]) {
    assert.equal(parseCheckLink(hash), null, String(hash));
  }
});

test('a repository that moved is searched under its new name', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const reply = (status, body) => ({ ok: status === 200, status, headers: new Headers(), json: async () => body });
  const searched = [];
  globalThis.fetch = async (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/repos/facebook/react') return reply(200, { full_name: 'react/react' });
    const query = searchParams.get('q');
    searched.push(query);
    if (query.includes('repo:facebook/react')) return reply(422, { message: 'Validation Failed' });
    return reply(200, { items: [{ number: 7, title: 'Old bug', body: '', state: 'closed', state_reason: 'completed', closed_at: '2020-01-02T00:00:00Z' }] });
  };
  const rows = await fetchFixedBugs({ owner: 'facebook', repo: 'react' }, undefined, { title: 'effect cleanup' });
  assert.deepEqual(rows.map((row) => row[0]), ['#7']);
  assert.ok(searched.some((query) => query.includes('repo:react/react')));
});

test('a repository that does not exist is still reported as not found', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url) => ({ ok: false, status: url.includes('/search/') ? 422 : 404, headers: new Headers(), json: async () => ({}) });
  await assert.rejects(fetchFixedBugs({ owner: 'no', repo: 'such' }, undefined, { title: 'x crash' }), /Not found on GitHub/);
});
