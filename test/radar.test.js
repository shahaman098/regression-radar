import test from 'node:test';
import assert from 'node:assert/strict';
import { keywords, similarity, rankFixes, verdict, analyse, buildJql, resolveIssueKey, adfComment, linkBody, recurrence, releaseCheck, withChosenFix } from '../src/radar.js';
import { SAMPLE_BUGS, TRY_TITLE } from '../src/sample.js';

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

test('JQL searches resolved work only, one clause per word, sanitised', () => {
  const jql = buildJql('APP', 'APP-77', 'session token "expires" password');
  assert.match(jql, /^project = APP AND key != APP-77 AND statusCategory = Done AND \(text ~ "\w+"( OR text ~ "\w+")+\) ORDER BY resolutiondate DESC$/);
  assert.equal(buildJql('A;DROP', '', 'token'), 'project = ADROP AND statusCategory = Done AND (text ~ "token") ORDER BY resolutiondate DESC');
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
  assert.match(flat, /Related earlier fixes in this area/);
  const empty = JSON.stringify(adfComment(analyse({ key: 'X-1', summary: 'dark mode' }, [])).body);
  assert.match(empty, /no earlier fix/);
});

test('link body relates the new bug to the earlier fix', () => {
  assert.deepEqual(linkBody('APP-77', 'APP-10'), { type: { name: 'Relates' }, inwardIssue: { key: 'APP-77' }, outwardIssue: { key: 'APP-10' } });
});

test('a long description cannot drown a strong summary match', () => {
  const long = 'Steps to reproduce: start the cluster, configure the driver, open a session. '.repeat(40);
  const r = analyse({ key: 'APP-78', summary: 'Session token expires after password reset', description: long, components: [] }, fixes);
  assert.equal(r.verdict, 'likely');
});

test('real case: a Cassandra regression is matched to the fix it undid', () => {
  const pool = [
    { key: 'CASSANDRA-21113', summary: 'PasswordObfuscator fails to obfuscate certain passwords', resolved: '2026-03-01T00:00:00Z', components: [] },
    { key: 'CASSANDRA-20001', summary: 'Compaction throughput drops when many SSTables are flushed', resolved: '2026-02-01T00:00:00Z', components: [] },
    { key: 'CASSANDRA-20002', summary: 'cqlsh prints wrong prompt after DROP KEYSPACE', resolved: '2026-01-01T00:00:00Z', components: [] }
  ];
  const r = analyse({ key: 'CASSANDRA-21559', summary: 'Regression in PasswordObfuscator for dollar-quoted passwords', components: [] }, pool);
  assert.equal(r.original.key, 'CASSANDRA-21113');
  assert.notEqual(r.verdict, 'none');
});

test('JQL sends whole words to Jira, never stems', () => {
  assert.match(buildJql('APP', 'APP-1', 'token expires expired'), /text ~ "expires"/);
  assert.doesNotMatch(buildJql('APP', 'APP-1', 'token expires expired'), /"expir"/);
});

test('only a likely match mentions the earlier fixer', () => {
  const r = analyse(bug, fixes);
  const possible = { ...r, verdict: 'possible', headline: 'Possible regression of APP-10' };
  assert.doesNotMatch(JSON.stringify(adfComment(possible).body), /"type":"mention"/);
});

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

test('an already fixed bug is not called a regression', () => {
  const r = analyse({ ...bug, affects: [{ name: '3.1' }] }, fixes.map((f) => ({ ...f, versions: f.fixVersions.map((name) => ({ name })) })));
  assert.equal(r.release.status, 'upgrade');
  assert.match(r.headline, /already fixed by APP-/);
  assert.match(JSON.stringify(adfComment(r).body), /Upgrading to 3\.\d/);
});

test('project view groups repeat fixes and leaves one-off fixes out', () => {
  const r = recurrence(fixes);
  assert.equal(r.groups.length, 1);
  assert.deepEqual(r.groups[0].fixes.map((f) => f.key), ['APP-10', 'APP-31']);
  assert.deepEqual(r.components, [{ name: 'auth', count: 1 }]);
  assert.equal(r.repeats, 1);
});

test('recurrence chains all three password fixes into one group', () => {
  // 100 bugs in all, like the demo project: how rare a word is depends on project size.
  const noise = Array.from({ length: 97 }, (_, i) => ({ key: `N-${i}`, summary: `Zz${i.toString(36)}qx crash`, shipped: '2020-01-01', components: [] }));
  const r = recurrence([
    { key: 'C-1', summary: 'Password obfuscation for DCL audit log statements', shipped: '2021-07-26', components: ['Core'] },
    { key: 'C-2', summary: 'PasswordObfuscator should not assume PASSWORD is the last item in the WITH clause', shipped: '2022-02-07', components: ['Core'] },
    { key: 'C-3', summary: 'PasswordObfuscator fails to obfuscate certain passwords', shipped: '2026-08-07', components: ['Core'] },
    ...noise
  ]);
  assert.deepEqual(r.groups[0].fixes.map((f) => f.key), ['C-1', 'C-2', 'C-3']);
});

test('recurrence ignores words that most tickets in the project share', () => {
  const r = recurrence('alpha beta gamma delta epsilon zeta theta kappa'.split(' ').map((w, i) => ({ key: `T-${i}`, summary: `org.apache.cassandra.distributed ${w}`, shipped: '2024-01-01', components: [] })));
  assert.equal(r.groups.length, 0);
});

test('the sample bugs give a likely match for the title the page suggests', () => {
  const fixes = SAMPLE_BUGS.map((b, i) => ({ key: `S-${i + 1}`, summary: b.summary, components: [], versions: [], fixVersions: [] }));
  const r = analyse({ key: 'S-9', summary: TRY_TITLE, components: [] }, fixes);
  assert.equal(r.verdict, 'likely');
  assert.ok(['S-1', 'S-2'].includes(r.original.key));
});

test('a fix Rovo picked by meaning is used only if it was among the compared bugs', () => {
  const fix = { key: 'C-1', summary: 'Password obfuscation for audit log', versions: [{ name: '4.0.0' }], fixVersions: ['4.0.0'], components: [], assignee: { accountId: 'a', displayName: 'A' }, shipped: '2021-07-26' };
  const base = { ...analyse({ key: 'C-9', summary: 'Credentials visible in clear text', affects: [{ name: '4.0.3' }] }, [fix]), candidates: [fix] };
  const quotes = { newQuote: 'Credentials visible', earlierQuote: 'Password obfuscation', reason: 'Secrets are readable in the log.' };
  const r = withChosenFix(base, 'C-1', quotes, () => true);
  assert.equal(r.original.key, 'C-1');
  assert.equal(r.release.status, 'returned');
  const text = JSON.stringify(adfComment(r));
  assert.match(text, /Credentials visible/);
  assert.doesNotMatch(text, /NaN|null%|Shared words/);
  assert.doesNotMatch(text, /mention/);
  assert.match(JSON.stringify(adfComment({ ...r, notify: true })), /"mention"/);
  assert.equal(withChosenFix(base, 'C-404').original, null);
});

test('naming the bug the word match found does not skip the quote check', () => {
  const fix = { key: 'APP-10', versions: [], assignee: null };
  const quotes = { newQuote: 'a', earlierQuote: 'b' };
  const words = { original: fix, candidates: [fix], affects: [], ai: { status: 'none' }, verdict: 'possible' };
  assert.equal(withChosenFix(words, 'APP-10', quotes, () => false).quoteRefused, true);
  const checked = { ...words, ai: { status: 'match', key: 'APP-10' }, verdict: 'likely' };
  assert.equal(withChosenFix(checked, 'APP-10', quotes, () => false), checked);
});
