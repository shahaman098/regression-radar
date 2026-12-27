// For every repeat, fetch the list the website would search for that report on the day it was filed,
// with the site's own queries. Uses the signed-in `gh` tool.
//   node model/collect-github-lists.mjs IN_DIR OUT_DIR MAX_PER_PROJECT
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { searchPlan } from '../src/github.js';

const run = promisify(execFile);
const [input, out, cap] = process.argv.slice(2);
const QUERY = 'query($q:String!,$c:String){search(query:$q,type:ISSUE_ADVANCED,first:100,after:$c){pageInfo{hasNextPage endCursor} nodes{... on Issue{number title body createdAt closedAt}}}}';
async function call(q, cursor) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const { stdout } = await run('gh', ['api', 'graphql', '-f', `query=${QUERY}`, '-f', `q=${q}`, ...(cursor ? ['-f', `c=${cursor}`] : [])], { maxBuffer: 1e8 });
      return JSON.parse(stdout).data.search;
    } catch (error) {
      if (attempt === 6) throw error;
      await new Promise((r) => setTimeout(r, 8000 * attempt));
    }
  }
}
let seed = 3;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const clean = (t, n) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);
const jobs = [];
const results = {};
for (const file of fs.readdirSync(input)) {
  const { project, repeats } = JSON.parse(fs.readFileSync(`${input}/${file}`));
  if (repeats.length < 3) continue;
  results[file] = { project, issues: {}, repeats: [] };
  const order = repeats.map((r) => [random(), r]).sort((a, b) => a[0] - b[0]).slice(0, Number(cap)).map((x) => x[1]);
  for (const r of order) jobs.push([file, project, r]);
}
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const [file, project, r] = jobs[next++];
    const [owner, repo] = project.split('/');
    const list = [];
    const byGitHub = [];
    for (const part of searchPlan({ owner, repo }, clean(r.title, 400), r.created)) {
      let cursor = null;
      for (let page = 0; page < part.pages; page += 1) {
        const s = await call(part.q + (part.recent ? ' sort:created-desc' : ''), cursor);
        for (const n of s.nodes) {
          if (!n || !n.number || `#${n.number}` === r.key) continue;
          const key = `#${n.number}`;
          results[file].issues[key] = { key, title: clean(n.title, 400), body: clean(n.body, 2000), created: n.createdAt, resolved: n.closedAt };
          if (!part.recent) byGitHub.push(key);
          if (!list.includes(key)) list.push(key);
        }
        if (!s.pageInfo.hasNextPage) break;
        cursor = s.pageInfo.endCursor;
      }
    }
    results[file].repeats.push({ key: r.key, title: r.title, body: r.body, created: r.created, truth: r.truth, list, byGitHub });
    if (next % 40 === 0) console.log(next, 'of', jobs.length);
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
for (const [file, r] of Object.entries(results)) fs.writeFileSync(`${out}/${file}`, JSON.stringify(r));
