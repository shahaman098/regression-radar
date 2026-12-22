import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, rankDuplicates, suggestOwner, buildJql, commentText, adfComment, keywords } from '../src/triage.js';

test('production checkout outage is a high priority incident in payments', () => {
  const r = classify('Checkout is down for all users in production', 'Customers get a 500 error when paying by card');
  assert.equal(r.type, 'incident');
  assert.equal(r.area, 'payments');
  assert.equal(r.priority, 'Highest');
  assert.ok(r.labels.includes('area-payments'));
});

test('a typo is a low priority', () => {
  const r = classify('Typo on the settings page button', 'minor cosmetic issue');
  assert.equal(r.area, 'frontend');
  assert.ok(['Lowest', 'Low'].includes(r.priority));
});

test('feature request is classified as feature', () => {
  const r = classify('Add support for CSV export on the dashboard', 'It would be great to allow export');
  assert.equal(r.type, 'feature');
  assert.equal(r.area, 'data');
});

test('unknown text falls back to task/general/Medium', () => {
  const r = classify('Quarterly sync', '');
  assert.deepEqual([r.type, r.area, r.priority], ['task', 'general', 'Medium']);
});

test('duplicates are ranked by overlap and filtered', () => {
  const c = [
    { key: 'A-1', summary: 'Login fails with SSO token expired', status: 'Done' },
    { key: 'A-2', summary: 'Update the README', status: 'To Do' },
    { key: 'A-3', summary: 'SSO login fails after token refresh', status: 'In Progress' }
  ];
  const d = rankDuplicates('SSO login fails when token expires', c);
  assert.equal(d.length, 2);
  assert.ok(d.every((x) => x.key !== 'A-2'));
  assert.ok(d[0].score >= d[1].score);
});

test('owner is the most frequent assignee', () => {
  const o = suggestOwner([
    { assignee: { accountId: '1', displayName: 'Ana' } },
    { assignee: { accountId: '2', displayName: 'Ben' } },
    { assignee: { accountId: '1', displayName: 'Ana' } },
    { assignee: null }
  ]);
  assert.equal(o.displayName, 'Ana');
  assert.equal(o.count, 2);
  assert.equal(suggestOwner([]), null);
});

test('JQL is scoped, excludes the issue and strips quotes', () => {
  const j = buildJql('SUP', 'SUP-12', 'Payment "refund" fails on checkout page');
  assert.match(j, /^project = SUP AND key != SUP-12 AND text ~ "/);
  assert.ok(!j.slice(j.indexOf('"') + 1, j.lastIndexOf('"')).includes('"'));
  assert.equal(buildJql('SUP', 'SUP-1', 'a an the'), null);
});

test('keywords drop stop words and numbers', () => {
  assert.deepEqual(keywords('the 500 error on the login page error'), ['error', 'login', 'page']);
});

test('comment and ADF are well formed', () => {
  const text = commentText({ priority: 'High', type: 'bug', area: 'auth', duplicates: [{ key: 'A-1', score: 0.5, status: 'Done' }], owner: { displayName: 'Ana', count: 2 }, reasons: ['x'] });
  assert.match(text, /A-1 \(50% match, Done\)/);
  const adf = adfComment(text);
  assert.equal(adf.body.type, 'doc');
  assert.equal(adf.body.content.length, text.split('\n').length);
});

import { resolveIssueKey } from '../src/triage.js';
test('Rovo issue key comes from input, then the open issue, and is validated', () => {
  assert.equal(resolveIssueKey({ issueKey: ' sup-12 ' }), 'SUP-12');
  assert.equal(resolveIssueKey({ context: { jira: { issueKey: 'OPS-7' } } }), 'OPS-7');
  assert.equal(resolveIssueKey({ issueKey: 'drop table' }), null);
  assert.equal(resolveIssueKey({}), null);
});
