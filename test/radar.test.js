import test from 'node:test';
import assert from 'node:assert/strict';
import { keywords, similarity, rankFixes, verdict, analyse, buildJql, resolveIssueKey, adfComment, linkBody } from '../src/radar.js';

const ana = { accountId: 'a1', displayName: 'Ana' };
const ben = { accountId: 'b2', displayName: 'Ben' };
const fixes = [
  { key: 'APP-10', summary: 'Login session token expires immediately after password reset', resolved: '2026-06-02T10:00:00Z', fixVersions: ['3.2'], components: ['auth'], assignee: ana },
  { key: 'APP-31', summary: 'Session token expired right after password reset on mobile', resolved: '2026-09-14T10:00:00Z', fixVersions: ['3.4'], components: ['auth'], assignee: ben },
  { key: 'APP-40', summary: 'Invoice PDF export shows wrong currency symbol', resolved: '2026-10-01T10:00:00Z', fixVersions: ['3.5'], components: ['billing'], assignee: ben }
];
const bug = { key: 'APP-77', summary: 'Users logged out: session token expires after password reset', description: '', components: ['auth'] };

test('keywords drop stop words and numbers', () => {
  assert.deepEqual(keywords('The login fails 500 for the user user'), ['user', 'login']);
});

test('similarity reports the shared words as evidence', () => {
  const s = similarity('session token expires', 'token expires early');
  assert.deepEqual(s.shared.sort(), ['expires', 'token']);
  assert.ok(s.score > 0.4);
  assert.deepEqual(similarity('', 'x'), { score: 0, shared: [] });
});

test('earlier fixes are ranked, unrelated ones are dropped', () => {
  const ranked = rankFixes(bug, fixes);
  assert.deepEqual(ranked.map((r) => r.key).sort(), ['APP-10', 'APP-31']);
  assert.ok(ranked[0].sharedComponents.includes('auth'));
});

test('verdict levels', () => {
  assert.equal(verdict([]).level, 'none');
  assert.equal(verdict([{ key: 'A-1', score: 0.5 }]).level, 'likely');
  assert.equal(verdict([{ key: 'A-1', score: 0.25 }]).level, 'possible');
});

test('analyse names the fix, the fixer and the recurrence', () => {
  const r = analyse(bug, fixes);
  assert.equal(r.verdict, 'likely');
  assert.equal(r.timesFixedBefore, 2);
  assert.equal(r.firstFixed, '2026-06-02T10:00:00Z');
  assert.equal(r.lastFixed, '2026-09-14T10:00:00Z');
  assert.ok(['Ana', 'Ben'].includes(r.fixer.displayName));
  assert.equal(r.searched, 3);
});

test('a bug with no earlier fix gets no verdict', () => {
  const r = analyse({ key: 'APP-90', summary: 'Add dark mode toggle to settings page' }, fixes);
  assert.equal(r.verdict, 'none');
  assert.equal(r.original, null);
});

test('JQL searches resolved work only and is sanitised', () => {
  const jql = buildJql('APP', 'APP-77', 'session token "expires" password');
  assert.match(jql, /^project = APP AND key != APP-77 AND statusCategory = Done AND text ~ "/);
  assert.ok(!jql.slice(jql.indexOf('"') + 1, jql.lastIndexOf('"')).includes('"'));
  assert.equal(buildJql('A;DROP', '', 'token'), 'project = ADROP AND statusCategory = Done AND text ~ "token" ORDER BY resolutiondate DESC');
  assert.equal(buildJql(null, 'A-1', 'token'), null);
});

test('issue key comes from the input, then the open issue, and is validated', () => {
  assert.equal(resolveIssueKey({ issueKey: ' app-12 ' }), 'APP-12');
  assert.equal(resolveIssueKey({ context: { jira: { issueKey: 'OPS-7' } } }), 'OPS-7');
  assert.equal(resolveIssueKey({ issueKey: 'drop table' }), null);
  assert.equal(resolveIssueKey({}), null);
});

test('comment is valid ADF, mentions the fixer and lists the history', () => {
  const r = analyse(bug, fixes);
  const doc = adfComment(r).body;
  assert.equal(doc.type, 'doc');
  const flat = JSON.stringify(doc);
  assert.match(flat, /"type":"mention"/);
  assert.match(flat, /fixed 2 times before/);
  const empty = JSON.stringify(adfComment(analyse({ key: 'X-1', summary: 'dark mode' }, [])).body);
  assert.match(empty, /no earlier fix/);
});

test('link body relates the new bug to the earlier fix', () => {
  assert.deepEqual(linkBody('APP-77', 'APP-10'), { type: { name: 'Relates' }, inwardIssue: { key: 'APP-77' }, outwardIssue: { key: 'APP-10' } });
});
