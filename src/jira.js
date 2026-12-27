import api, { route } from '@forge/api';
import { chat } from '@forge/llm';
import { analyse, buildJql, adfComment, linkBody, recurrence, withChosenFix } from './radar';
import { ANSWER_TOOL, buildMessages, checkAnswer, combine, quotesHold, readAnswer, shortlist } from './compare';
import { SAMPLE, SAMPLE_BUGS } from './sample';

export const MARK = 'regression-radar';
export const SUSPECT = 'regression-suspect';
export const FIXED = 'already-fixed';
const MODEL = 'claude-haiku-5-5';
const PROPERTY = 'regression-radar';
const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  return (node.content || []).map(adfToText).join(' ');
}

// Reads for a person (panel, Rovo) run as that person, so nobody sees an issue
// through the app that Jira would hide from them. The trigger runs as the app.
async function jira(path, options, asUser = false) {
  const res = await (asUser ? api.asUser() : api.asApp()).requestJira(path, options);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Jira ${res.status}: ${body.slice(0, 200)}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const person = (u) => (u ? { accountId: u.accountId, displayName: u.displayName } : null);

const NOT_FIXED = /won.?t|duplicate|cannot reproduce|can.?t reproduce|not a bug|invalid|incomplete|declined|abandoned/i;
const isBug = (type) => !type || /bug|defect/i.test(type.name || '');

const FIX_FIELDS = 'summary,assignee,resolutiondate,fixVersions,components,issuetype,resolution,security';
const COMPARE_FIELDS = `${FIX_FIELDS},description`;

// Only real fixes count: bugs resolved as fixed, not stories, duplicates or "won't do".
// Bugs behind a security level are left out, so nothing from them can reach a comment.
function toFixes(found) {
  return ((found && found.issues) || [])
    .filter((i) => isBug(i.fields.issuetype) && !i.fields.security && !(i.fields.resolution && NOT_FIXED.test(i.fields.resolution.name || '')))
    .map((i) => {
      const versions = (i.fields.fixVersions || []).map((v) => ({ name: v.name, releaseDate: v.releaseDate || null }));
      return {
        key: i.key,
        summary: i.fields.summary || '',
        description: adfToText(i.fields.description).slice(0, 600),
        resolved: i.fields.resolutiondate || null,
        versions,
        fixVersions: versions.map((v) => v.name),
        shipped: versions.map((v) => v.releaseDate).filter(Boolean).sort()[0] || null,
        components: (i.fields.components || []).map((c) => c.name),
        assignee: person(i.fields.assignee)
      };
    });
}

// Project page: what this project keeps fixing, from its 300 most recently fixed bugs.
export async function projectRadar(projectKey) {
  const jql = `project = "${String(projectKey).replace(/[^A-Za-z0-9_]/g, '')}" AND statusCategory = Done ORDER BY resolutiondate DESC`;
  const issues = [];
  let token = null;
  for (let page = 0; page < 3; page += 1) {
    const url = token
      ? route`/rest/api/3/search/jql?jql=${jql}&maxResults=${100}&fields=${FIX_FIELDS}&nextPageToken=${token}`
      : route`/rest/api/3/search/jql?jql=${jql}&maxResults=${100}&fields=${FIX_FIELDS}`;
    const found = await jira(url, undefined, true);
    issues.push(...((found && found.issues) || []));
    token = found && found.nextPageToken;
    if (!token) break;
  }
  const open = await jira(
    route`/rest/api/3/search/jql?jql=${`project = "${String(projectKey).replace(/[^A-Za-z0-9_]/g, '')}" AND labels = "${SUSPECT}" AND statusCategory != Done ORDER BY created DESC`}&maxResults=${20}&fields=summary,versions,created,issuelinks`,
    undefined,
    true
  );
  const returned = ((open && open.issues) || []).map((i) => ({
    key: i.key,
    summary: i.fields.summary || '',
    affected: (i.fields.versions || []).map((v) => v.name).join(', '),
    earlier: (i.fields.issuelinks || []).map((l) => (l.outwardIssue || l.inwardIssue || {}).key).filter(Boolean)
  }));
  return { projectKey, returned, ...recurrence(toFixes({ issues })) };
}

// The verdict is kept on the issue, so the panel, Rovo and the comment always agree and the
// model is asked once per version of a report, not once per page view.
async function readSaved(issueKey) {
  try {
    const p = await jira(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY}`);
    return (p && p.value) || null;
  } catch (e) {
    return null;
  }
}

async function save(issueKey, value) {
  try {
    await jira(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(value) });
  } catch (e) {
    console.error(`Regression Radar could not save its verdict: ${e.message}`);
  }
}

// Changes when the report changes, so an edited bug is read again.
function fingerprint(bug) {
  let h = 5381;
  for (const c of JSON.stringify([bug.summary, bug.description])) h = (h * 33 + c.charCodeAt(0)) % 4294967296;
  return h.toString(36);
}

async function compareByMeaning(bug, list) {
  if (!list.length) return { status: 'none', reason: 'This project has no fixed bugs to compare with.' };
  try {
    const response = await chat({
      model: MODEL,
      messages: buildMessages(bug, list),
      tools: [ANSWER_TOOL],
      tool_choice: { type: 'function', function: { name: 'answer' } },
      max_completion_tokens: 600
    });
    return checkAnswer(readAnswer(response), bug, list);
  } catch (e) {
    console.error(`Regression Radar AI check failed: ${(e.context && e.context.responseText) || e.message}`);
    return { status: 'unavailable', why: 'the AI check could not run' };
  }
}

export async function analyseIssue(issueKey, { asUser = false } = {}) {
  const issue = await jira(route`/rest/api/3/issue/${issueKey}?fields=summary,description,project,labels,components,issuetype,versions,created,security`, undefined, asUser);
  const f = issue.fields;
  const bug = {
    key: issue.key || issueKey,
    summary: f.summary || '',
    description: adfToText(f.description),
    components: (f.components || []).map((c) => c.name),
    affects: (f.versions || []).map((v) => ({ name: v.name, releaseDate: v.releaseDate || null }))
  };
  const projectKey = f.project && f.project.key;

  let fixes = [];
  let candidates = [];
  let searchError = null;
  const jql = buildJql(projectKey, bug.key, `${bug.summary} ${bug.summary} ${bug.description}`);
  if (projectKey) {
    try {
      // The keyword search finds the candidates. The project's latest fixes are the
      // background that tells a rare word from one this project uses in every ticket.
      const latest = `project = "${projectKey}" AND key != ${bug.key} AND statusCategory = Done ORDER BY resolutiondate DESC`;
      const [found, recent] = await Promise.all(
        [jql, latest].map((q) => q && jira(route`/rest/api/3/search/jql?jql=${q}&maxResults=${100}&fields=${COMPARE_FIELDS}`, undefined, asUser))
      );
      // A bug can only be a repeat of something fixed before it was filed.
      const before = (list) => list.filter((x) => !x.resolved || !f.created || new Date(x.resolved) <= new Date(f.created));
      candidates = before(toFixes(found));
      const seen = new Set(candidates.map((c) => c.key));
      fixes = [...candidates, ...before(toFixes(recent)).filter((c) => !seen.has(c.key))];
    } catch (e) {
      searchError = e.message;
      console.error(`Regression Radar search failed: ${e.message}`);
    }
  }
  const words = analyse(bug, fixes);
  const list = shortlist(fixes, words.history);
  const print = fingerprint(bug);
  const saved = await readSaved(bug.key);
  const isSample = (f.labels || []).includes(SAMPLE);
  // A saved match goes through the same checks again, so an edited property or an earlier bug
  // this person cannot see never reaches the page.
  const fresh = saved && saved.print === print && saved.ai;
  const reusable = fresh && (saved.ai.status !== 'match' || checkAnswer({ ...saved.ai, earlierKey: saved.ai.key }, bug, list).status === 'match');
  let ai = reusable ? saved.ai : null;
  // A bug behind a security level is never sent to the model.
  if (f.security) ai = { status: 'unavailable', why: 'this bug has a security level, so it is not sent to the AI' };
  if (!ai && !searchError && !isSample && isBug(f.issuetype)) {
    ai = await compareByMeaning(bug, list);
    if (ai.status === 'match' || ai.status === 'none') await save(bug.key, { print, ai, posted: Boolean(saved && saved.posted) });
  }
  const posted = Boolean(saved && saved.posted) || (f.labels || []).includes(MARK);
  return { ...combine(words, ai, fixes), print, compared: list.length, bugText: bug, description: bug.description.slice(0, 1500), candidates: list, isBug: isBug(f.issuetype), searchError, reported: posted, isSample };
}

// Writes the verdict back to Jira: labels, an evidence comment that @mentions the
// original fixer, and a "relates to" link to the earlier fix. Runs at most once per issue.
// Automatic runs (force=false) only speak up for a bug with a likely match; a person
// can still post a possible match from the panel or Rovo.
export async function reportIssue(issueKey, { force = false, asUser = false, earlierKey = null, quotes = null } = {}) {
  const r = withChosenFix(await analyseIssue(issueKey, { asUser }), earlierKey, quotes, (q, a, fix) => quotesHold(q, a.bugText, fix));
  if (r.isSample && !force) return r;
  if (r.reported || !r.original || r.quoteRefused) return r;
  if (!force && (!r.isBug || r.verdict !== 'likely')) return r;
  // The comment comes first and is recorded at once. If a later step fails, nobody is told
  // the evidence is on the issue when it is not, and a retry cannot post it twice.
  await jira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(adfComment({ ...r, notify: force }))
  }, asUser);
  await save(issueKey, { print: r.print, ai: r.ai, posted: true });
  let warning = null;
  const steps = [
    ['link the two bugs', () => jira(route`/rest/api/3/issueLink`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(linkBody(r.issueKey, r.original.key)) }, asUser)],
    ['add the labels', () => jira(route`/rest/api/3/issue/${issueKey}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ update: { labels: [MARK, r.release.status === 'upgrade' ? FIXED : SUSPECT].map((l) => ({ add: l })) } }) }, asUser)]
  ];
  for (const [what, step] of steps) {
    try {
      await step();
    } catch (e) {
      warning = `The comment was posted, but the app could not ${what}.`;
      console.error(`Regression Radar could not ${what}: ${e.message}`);
    }
  }
  return { ...r, reported: true, warning };
}

// Creates and closes the sample bugs, as the person who asked, so an empty project has
// a history to compare with. Does nothing if they are already there.
export async function loadSamples(projectKey) {
  const key = String(projectKey).replace(/[^A-Za-z0-9_]/g, '');
  const jql = `project = "${key}" AND labels = "${SAMPLE}"`;
  const have = (await jira(route`/rest/api/3/search/jql?jql=${jql}&maxResults=${20}&fields=summary,status`, undefined, true)).issues;
  // Pick up where an earlier attempt stopped: create only what is missing, close only what is open.
  const missing = SAMPLE_BUGS.filter((b) => !have.some((i) => i.fields.summary === b.summary));
  const meta = missing.length ? await jira(route`/rest/api/3/issue/createmeta/${key}/issuetypes`, undefined, true) : null;
  const bug = meta && (meta.issueTypes || []).find((t) => !t.subtask && /bug|defect/i.test(t.name));
  if (missing.length && !bug) throw new Error('This project has no Bug work type. Add one, or try a software project.');
  const keys = have.filter((i) => i.fields.status.statusCategory.key !== 'done' && SAMPLE_BUGS.some((b) => b.summary === i.fields.summary)).map((i) => i.key);
  for (const b of missing) {
    const issue = await jira(route`/rest/api/3/issue`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        fields: {
          project: { key },
          issuetype: { id: bug.id },
          summary: b.summary,
          labels: [SAMPLE],
          description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: b.description }] }] }
        }
      })
    }, true);
    keys.push(issue.key);
  }
  for (const k of keys) {
    const { transitions } = await jira(route`/rest/api/3/issue/${k}/transitions`, undefined, true);
    const done = transitions.find((t) => t.to && t.to.statusCategory && t.to.statusCategory.key === 'done');
    if (!done) throw new Error(`Created ${keys.join(', ')}, but this workflow has no direct step to Done. Close them by hand to continue.`);
    await jira(route`/rest/api/3/issue/${k}/transitions`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ transition: { id: done.id } }) }, true);
  }
  return { created: missing.length };
}
