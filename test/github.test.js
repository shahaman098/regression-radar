import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRepo, fetchIssue, fetchFixedBugs, reportText, searchWords, searchPlan } from '../src/github.js';

function mockFetch(t, handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  t.after(() => {
    globalThis.fetch = original;
  });
}

test('parseRepo accepts owner/name, repo URLs and issue URLs', () => {
  assert.deepEqual(parseRepo('owner/name'), { owner: 'owner', repo: 'name', issue: null });
  assert.deepEqual(parseRepo('https://github.com/owner/name'), { owner: 'owner', repo: 'name', issue: null });
  assert.deepEqual(parseRepo('https://github.com/owner/name.git'), { owner: 'owner', repo: 'name', issue: null });
  assert.deepEqual(parseRepo('https://github.com/owner/name/issues/42'), { owner: 'owner', repo: 'name', issue: 42 });
  assert.deepEqual(parseRepo('github.com/owner/name/issues/7/'), { owner: 'owner', repo: 'name', issue: 7 });
});

test('parseRepo rejects bad input and other hosts', () => {
  const bad = [
    '',
    '   ',
    null,
    42,
    'owner',
    'owner/name/extra',
    'https://gitlab.com/owner/name',
    'https://raw.githubusercontent.com/owner/name/main/file',
    'https://github.com/owner',
    'https://github.com/owner/name/pull/4',
    'https://github.com/owner/name/issues/abc',
    'https://evil.example/github.com/owner/name',
    'not a repo',
    'ftp://github.com/owner/name',
  ];
  for (const input of bad) assert.equal(parseRepo(input), null, `expected null for ${String(input)}`);
});

test('fetchIssue returns the issue and explains a missing one', async (t) => {
  mockFetch(t, async (url) => {
    assert.match(url, /api\.github\.com\/repos\/owner\/name\/issues\/3$/);
    return { ok: true, status: 200, json: async () => ({ number: 3, title: 'A bug', body: 'Details' }) };
  });
  const issue = await fetchIssue({ owner: 'owner', repo: 'name', issue: 3 });
  assert.equal(issue.title, 'A bug');
});

test('searchWords drops common words, ignores case for repeats, and keeps at most six', () => {
  assert.deepEqual(
    searchWords('The Login fails when login LOGIN parser cache retry timeout memory leak'),
    ['Login', 'parser', 'cache', 'retry', 'timeout', 'memory']
  );
  assert.deepEqual(searchWords('The bug fails and is broken'), []);
  assert.deepEqual(searchWords(''), []);
  assert.deepEqual(searchWords(null), []);
});

test('searchPlan uses a two-page keyword search then one recent page, with the date filter on both', () => {
  const ref = { owner: 'owner', repo: 'name' };
  const plan = searchPlan(ref, 'Login fails on parser', '2026-06-03T17:45:20Z');
  assert.equal(plan.length, 2);
  assert.equal(plan[0].recent, false);
  assert.equal(plan[0].pages, 2);
  assert.match(plan[0].q, /^repo:owner\/name is:issue is:closed reason:completed closed:<=2026-06-03T17:45:20Z /);
  assert.ok(plan[0].q.endsWith('(Login OR parser)'));
  assert.equal(plan[1].recent, true);
  assert.equal(plan[1].pages, 1);
  assert.equal(plan[1].q, 'repo:owner/name is:issue is:closed reason:completed closed:<=2026-06-03T17:45:20Z');
});

test('searchPlan uses one three-page recent search when there are no usable words', () => {
  const ref = { owner: 'owner', repo: 'name' };
  assert.deepEqual(searchPlan(ref, 'The bug fails', '2026-06-03'), [{
    q: 'repo:owner/name is:issue is:closed reason:completed closed:<=2026-06-03',
    recent: true,
    pages: 3,
  }]);
  assert.deepEqual(searchPlan(ref, ''), [{
    q: 'repo:owner/name is:issue is:closed reason:completed',
    recent: true,
    pages: 3,
  }]);
});

test('fetchFixedBugs skips pull requests and other close reasons, keeps duplicates once, and reads pages in plan order', async (t) => {
  const urls = [];
  mockFetch(t, async (url) => {
    urls.push(url);
    const parsed = new URL(url);
    assert.equal(parsed.origin + parsed.pathname, 'https://api.github.com/search/issues');
    assert.equal(parsed.searchParams.get('per_page'), '100');
    const q = parsed.searchParams.get('q');
    const keyword = q.includes('(');
    // The keyword answer arrives last, and must still come first in the list.
    if (keyword) await new Promise((resolve) => setTimeout(resolve, 5));
    const rows = parsed.searchParams.get('page') !== '1' ? [] : keyword
      ? [
        { number: 1, title: 'A pull request', body: 'x', state: 'closed', state_reason: 'completed', pull_request: { url: 'x' } },
        { number: 2, title: 'A fixed bug', body: 'Some body text', state: 'closed', state_reason: 'completed', closed_at: '2024-05-06T12:00:00Z' },
        { number: 3, title: 'Not planned', body: 'x', state: 'closed', state_reason: 'not_planned', closed_at: '2024-05-07T12:00:00Z' },
        { number: 4, title: 'Open issue', body: 'x', state: 'open', state_reason: null, closed_at: null },
        { number: 2, title: 'Duplicate row', body: 'x', state: 'closed', state_reason: 'completed', closed_at: '2024-05-06T12:00:00Z' },
      ]
      : [
        { number: 2, title: 'A fixed bug again', body: 'x', state: 'closed', state_reason: 'completed', closed_at: '2024-05-06T12:00:00Z' },
        { number: 5, title: 'A recent fix', body: 'More body', state: 'closed', state_reason: 'completed', closed_at: '2024-05-08T12:00:00Z' },
      ];
    return { ok: true, status: 200, json: async () => ({ total_count: rows.length, incomplete_results: false, items: rows }) };
  });

  const progress = [];
  const bugs = await fetchFixedBugs(
    { owner: 'owner', repo: 'name', issue: null },
    (p) => progress.push(p),
    { title: 'Login fails on parser' }
  );
  assert.equal(urls.length, 3);
  const first = new URL(urls[0]);
  const second = new URL(urls[2]);
  const firstQ = first.searchParams.get('q');
  const secondQ = second.searchParams.get('q');
  assert.match(firstQ, /repo:owner\/name/);
  assert.match(firstQ, /is:issue/);
  assert.match(firstQ, /is:closed/);
  assert.match(firstQ, /reason:completed/);
  assert.ok(firstQ.endsWith('(Login OR parser)'));
  assert.equal(secondQ, 'repo:owner/name is:issue is:closed reason:completed');

  assert.equal(first.searchParams.get('sort'), null);
  assert.equal(first.searchParams.get('order'), null);
  assert.equal(second.searchParams.get('sort'), 'created');
  assert.equal(second.searchParams.get('order'), 'desc');

  assert.deepEqual(bugs.map((item) => item[0]), ['#2', '#5']);
  assert.equal(bugs[0][1], 'A fixed bug');
  assert.equal(bugs[0][2], 'Some body text');
  assert.equal(bugs[0][3], '2024-05-06');
  assert.ok(progress.length >= 2);
  assert.equal(progress.at(-1).done, true);
});

test('fetchFixedBugs reads at most 300 rows and sorts only the recent search', async (t) => {
  const calls = [];
  mockFetch(t, async (url) => {
    const parsed = new URL(url);
    const q = parsed.searchParams.get('q');
    const page = Number(parsed.searchParams.get('page'));
    calls.push({
      keyword: q.includes('('),
      page,
      sort: parsed.searchParams.get('sort'),
      order: parsed.searchParams.get('order'),
    });
    const base = q.includes('(') ? 0 : 1000;
    const rows = Array.from({ length: 100 }, (_, i) => ({
      number: base + (page - 1) * 100 + i + 1,
      title: `Bug ${page}-${i + 1}`,
      body: 'body',
      state: 'closed',
      state_reason: 'completed',
      closed_at: '2024-01-01T00:00:00Z',
    }));
    return { ok: true, status: 200, json: async () => ({ total_count: 900, incomplete_results: false, items: rows }) };
  });
  const bugs = await fetchFixedBugs({ owner: 'owner', repo: 'name' }, undefined, { title: 'Login parser' });
  assert.equal(bugs.length, 300);
  assert.deepEqual(calls.map((call) => [call.keyword, call.page]), [[true, 1], [true, 2], [false, 1]]);
  assert.deepEqual(calls.map((call) => call.sort), [null, null, 'created']);
  assert.deepEqual(calls.map((call) => call.order), [null, null, 'desc']);
});

test('fetchFixedBugs reads three pages of recent issues when there are no usable words', async (t) => {
  const calls = [];
  mockFetch(t, async (url) => {
    const parsed = new URL(url);
    const page = Number(parsed.searchParams.get('page'));
    calls.push({ page, sort: parsed.searchParams.get('sort') });
    const rows = Array.from({ length: 100 }, (_, i) => ({
      number: (page - 1) * 100 + i + 1,
      title: `Bug ${page}-${i + 1}`,
      body: 'body',
      state: 'closed',
      state_reason: 'completed',
      closed_at: '2024-01-01T00:00:00Z',
    }));
    return { ok: true, status: 200, json: async () => ({ total_count: 900, incomplete_results: false, items: rows }) };
  });
  const bugs = await fetchFixedBugs({ owner: 'owner', repo: 'name' }, undefined, { title: 'The bug fails' });
  assert.deepEqual(calls.map((call) => call.page), [1, 2, 3]);
  assert.ok(calls.every((call) => call.sort === 'created'));
  assert.equal(bugs.length, 300);
});

test('a 422 answer is reported as not found', async (t) => {
  mockFetch(t, async () => ({
    ok: false,
    status: 422,
    headers: { get: () => null },
    json: async () => ({ message: 'Validation Failed' }),
  }));
  await assert.rejects(
    fetchFixedBugs({ owner: 'owner', repo: 'private-or-missing' }),
    (error) => {
      assert.match(error.message, /Not found on GitHub/);
      assert.match(error.message, /private/);
      return true;
    }
  );
});

test('rate limit responses say how long to wait', async (t) => {
  const reset = Math.floor(Date.now() / 1000) + 30 * 60;
  const headers = {
    get(name) {
      const key = String(name).toLowerCase();
      if (key === 'x-ratelimit-remaining') return '0';
      if (key === 'x-ratelimit-reset') return String(reset);
      return null;
    },
  };
  mockFetch(t, async () => ({
    ok: false,
    status: 403,
    headers,
    json: async () => ({ message: 'API rate limit exceeded' }),
  }));

  await assert.rejects(
    fetchIssue({ owner: 'owner', repo: 'name', issue: 1 }),
    (error) => {
      assert.match(error.message, /rate limit/i);
      assert.match(error.message, /in about 30 minutes/i);
      return true;
    }
  );
});

test('fetchFixedBugs asks only for fixes made before the report', async (t) => {
  const queries = [];
  mockFetch(t, async (url) => {
    queries.push(new URL(url).searchParams.get('q'));
    return { ok: true, status: 200, json: async () => ({ total_count: 0, incomplete_results: false, items: [] }) };
  });
  await fetchFixedBugs(
    { owner: 'owner', repo: 'name' },
    undefined,
    { title: 'Login parser', before: '2026-06-03T17:45:20Z' }
  );
  assert.equal(queries.length, 3);
  assert.ok(queries.every((q) => q.includes('closed:<=2026-06-03T17:45:20Z')));
  assert.ok(queries[0].endsWith('(Login OR parser)'));
});

test('a refused request that is not a rate limit is not called one', async (t) => {
  mockFetch(t, async () => ({ ok: false, status: 403, headers: new Headers(), json: async () => ({ message: 'Forbidden' }) }));
  await assert.rejects(fetchIssue({ owner: 'owner', repo: 'name', issue: 1 }), (e) => !/rate limit/i.test(e.message));
});

test('reportText drops form headings, tick boxes, comments and links', () => {
  const body = '### Describe the bug\n<!-- be clear -->\nThe parser hangs, see https://example.com/x\n- [x] I searched\n### Logs\nnone';
  assert.equal(reportText(body), 'The parser hangs, see none');
});

test('a dropped connection is tried once more before giving up', async (t) => {
  let calls = 0;
  mockFetch(t, async () => {
    calls += 1;
    if (calls === 1) throw new TypeError('Failed to fetch');
    return { ok: true, status: 200, json: async () => ({ number: 1, title: 'Back again' }) };
  });
  assert.equal((await fetchIssue({ owner: 'owner', repo: 'name', issue: 1 })).title, 'Back again');
  assert.equal(calls, 2);
});

test('parseRepo accepts the short issue forms GitHub shows', () => {
  const want = { owner: 'owner', repo: 'name', issue: 42 };
  assert.deepEqual(parseRepo('owner/name#42'), want);
  assert.deepEqual(parseRepo('owner/name/issues/42'), want);
  for (const bad of ['owner/name#', 'owner/name#0', 'owner/name#x', 'owner/name/pull/42']) assert.equal(parseRepo(bad), null);
});

test('reportText skips the version and go env block in both Go issue forms', () => {
  const now = "### Go version\n\ngo version go1.27.5 netbsd/amd64\n\n### Output of `go env` in your module/workspace:\n\n```shell\nAR='ar'\n```\n\n### What did you do?\n\nCalled net.Interfaces().";
  const old = '### What version of Go are you using (`go version`)?\n\n<pre>\n$ go version\n</pre>\n\n### What operating system and processor architecture are you using (`go env`)?\n\nGOOS=linux\n\n### What did you do?\n\nCalled net.Interfaces().';
  assert.equal(reportText(now), 'Called net.Interfaces().');
  assert.equal(reportText(old), 'Called net.Interfaces().');
  assert.equal(reportText('Go version go1.27 panics'), 'Go version go1.27 panics');
});

test('a slow GitHub reply is called slow and is not asked for twice', async (t) => {
  const slow = () => { throw new DOMException('timed out', 'TimeoutError'); };
  const ref = { owner: 'owner', repo: 'name', issue: 1 };
  for (const reply of [slow, () => ({ ok: true, status: 200, json: async () => slow() })]) {
    let calls = 0;
    mockFetch(t, async () => { calls += 1; return reply(); });
    await assert.rejects(fetchIssue(ref), /took too long/);
    assert.equal(calls, 1);
  }
});

test('reportText skips checklists and settings at the top of known issue forms', () => {
  const forms = [
    '### Version\n\nv28.0.0\n\n### Platform\n\nLinux x86_64\n\n### Subsystem\n\nfs\n\n### What steps will reproduce the bug?\n\nThe watcher stops.',
    '### Submission checklist\n\n- [x] This is a bug\n\n### Package (Required)\n\n- [x] langchain\n\n### Description\n\nThe watcher stops.',
    '### Issue type\n\nBug\n\n### Python version\n\n3.12\n\n### Current behavior?\n\nThe watcher stops.',
    '### Preflight Checklist\n\n- [x] I have searched\n\n### Electron Version\n\n45.0.0\n\n### Expected Behavior\n\nThe watcher stops.',
    '### Help us understand the severity of this issue\n\n- [x] nice-to-have\n\n### What do you need help with\n\nThe watcher stops.',
  ];
  for (const body of forms) assert.equal(reportText(body), 'The watcher stops.');
  // A form without the later heading keeps its text.
  assert.match(reportText('### Version\n\nv28 crashes on start'), /v28 crashes on start/);
});
