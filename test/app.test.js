import './forge-stubs.mjs';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const { onIssueCreated, handler, rovoCheck, rovoReport } = await import('../src/index.js');

const adf = (text) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
let world;
let asked;
const answer = (a) => ({ choices: [{ message: { tool_calls: [{ function: { name: 'answer', arguments: a } }] } }] });
const GOOD = { earlierKey: 'APP-10', reason: 'Changing a password ends the session.', newQuote: 'Kicked back to the sign in page', earlierQuote: 'signed out as soon as they choose a new password' };
const NONE = { earlierKey: 'none', reason: 'No earlier bug has this fault.', newQuote: '', earlierQuote: '' };

beforeEach(() => {
  asked = [];
  world = { labels: [], comments: [], links: [], property: null, fail: null, writes: [], version: '3.3.0', secured: false, newSecured: false, summary: 'Kicked back to the sign in page after changing credentials', text: 'Happens every time.', resolved: '2026-06-02' };
  globalThis.fakeChat = async (p) => { asked.push(p); return answer(GOOD); };
  globalThis.fakeJira = async (path, options, who) => {
    const url = decodeURIComponent(path);
    const method = options.method || 'GET';
    const body = options.body ? JSON.parse(options.body) : null;
    if (method !== 'GET') world.writes.push(`${who} ${method} ${url.replace(/.*APP-77/, '')}`);
    if (world.fail && method !== 'GET' && url.includes(world.fail)) return { status: 500, body: {} };
    if (url.includes('/properties/')) {
      if (method === 'PUT') { world.property = body; return { status: 200 }; }
      return world.property ? { status: 200, body: { value: world.property } } : { status: 404, body: {} };
    }
    if (url.includes('/comment')) { world.comments.push(body); return { status: 201, body: {} }; }
    if (url.includes('/issueLink')) { world.links.push(body); return { status: 201 }; }
    if (method === 'PUT') { world.labels.push(...body.update.labels.map((l) => l.add)); return { status: 204 }; }
    if (url.includes('/search/jql')) {
      return { status: 200, body: { issues: [{ key: 'APP-10', fields: { summary: 'Login session token expires right after password reset', description: adf('People are signed out as soon as they choose a new password.'), resolutiondate: world.resolved, fixVersions: [{ name: '3.2.0' }], issuetype: { name: 'Bug' }, assignee: { accountId: 'a1', displayName: 'Ana' }, ...(world.secured ? { security: { id: '1' } } : {}) } }] } };
    }
    return { status: 200, body: { key: 'APP-77', fields: { summary: world.summary, description: adf(world.text), project: { key: 'APP' }, labels: world.labels, issuetype: { name: 'Bug' }, versions: [{ name: world.version }], created: '2026-09-01', ...(world.newSecured ? { security: { id: '1' } } : {}) } } };
  };
});

const created = () => onIssueCreated({ issue: { key: 'APP-77' } });
const panel = (name) => handler[name]({ context: { extension: { issue: { key: 'APP-77' } } } });

test('a new reworded bug gets one comment with both quotes, a mention, a link and labels', async () => {
  await created();
  assert.equal(world.comments.length, 1);
  const text = JSON.stringify(world.comments[0]);
  for (const part of ['Kicked back to the sign in page', 'signed out as soon as', '"mention"', '3.3.0, which already contains that fix']) assert.ok(text.includes(part), part);
  assert.equal(world.links.length, 1);
  assert.deepEqual(world.labels, ['regression-radar', 'regression-suspect']);
});

test('no match, a made-up quote, or a failed model: nothing is posted', async () => {
  for (const reply of [async () => answer(NONE), async () => answer({ ...GOOD, earlierQuote: 'nobody ever wrote this' }), async () => { throw new Error('429'); }]) {
    globalThis.fakeChat = reply;
    world.property = null;
    await created();
  }
  assert.equal(world.comments.length + world.links.length + world.labels.length, 0);
});

test('the event delivered twice still posts once', async () => {
  await created();
  await created();
  assert.equal(world.comments.length, 1);
});

test('the panel reuses the saved verdict instead of asking the model again', async () => {
  await created();
  const p = await panel('analyse');
  assert.equal(asked.length, 1);
  assert.equal(p.headline, 'Looks like the same bug as APP-10');
  assert.equal(p.reported, true);
});

test('a saved verdict that was tampered with is thrown away', async () => {
  await created();
  world.property.ai.earlierQuote = 'edited by hand to say something else';
  await panel('analyse');
  assert.equal(asked.length, 2);
});

test('if the comment fails, the bug is not marked and a retry works', async () => {
  world.fail = '/comment';
  await created();
  assert.deepEqual(world.labels, []);
  world.fail = null;
  await created();
  assert.equal(world.comments.length, 1);
});

test('if only the link fails, the person is told', async () => {
  world.fail = '/issueLink';
  const r = await panel('report');
  assert.match(r.warning, /could not link/);
  assert.equal(world.comments.length, 1);
});

test('a bug behind a security level is never compared or quoted', async () => {
  world.secured = true;
  await created();
  assert.equal(asked.length, 0);
  assert.equal(world.comments.length, 0);
});

test('a confidential new bug is never sent to the model', async () => {
  world.newSecured = true;
  await created();
  const p = await panel('analyse');
  assert.equal(asked.length, 0);
  assert.equal(world.comments.length, 0);
  assert.match(p.ai.why, /security level/);
});

test('a refused answer is not remembered, so the next look asks again', async () => {
  globalThis.fakeChat = async (p) => { asked.push(p); return answer({ ...GOOD, newQuote: 'never written' }); };
  await created();
  await panel('analyse');
  assert.equal(asked.length, 2);
  assert.equal(world.property, null);
});

test('something fixed after the bug was filed is not an earlier fix', async () => {
  world.resolved = '2026-10-01';
  await created();
  assert.equal(asked.length, 0);
  assert.equal(world.comments.length, 0);
});

test('a report with no usable search words is still compared with the latest fixes', async () => {
  world.summary = 'It is not';
  world.text = '';
  globalThis.fakeChat = async (p) => { asked.push(p); return answer(NONE); };
  const p = await panel('analyse');
  assert.equal(p.searchError, null);
  assert.equal(asked.length, 1);
  assert.match(JSON.stringify(asked[0]), /APP-10/);
});

test('a match chosen in Rovo stays "possible" after a reload', async () => {
  globalThis.fakeChat = async () => answer(NONE);
  await rovoReport({ issueKey: 'APP-77', earlierIssueKey: 'APP-10', newQuote: GOOD.newQuote, earlierQuote: GOOD.earlierQuote });
  assert.equal(world.comments.length, 1);
  assert.equal((await panel('analyse')).verdict, 'possible');
});

test('Rovo gets the same checked answer, and writes as the person who asked', async () => {
  const c = await rovoCheck({ issueKey: 'APP-77' });
  assert.equal(c.level, 'likely');
  assert.equal(c.aiComparison.earlierReportSaid, GOOD.earlierQuote);
  const r = await rovoReport({ issueKey: 'APP-77', earlierIssueKey: 'APP-10' });
  assert.match(r.done, /APP-10 is in a comment on APP-77/);
  assert.ok(world.writes.some((w) => w.startsWith('user POST') && w.includes('/comment')));
  assert.match((await rovoReport({ issueKey: 'APP-77', earlierIssueKey: 'APP-404' })).done, /already has/);
});
