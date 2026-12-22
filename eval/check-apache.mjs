// Inputs: reg_<P>.json  = project = P AND type = Bug AND (labels = regression OR summary ~ regression) AND created >= 2015-01-01
//         ctl_<P>.json  = project = P AND type = Bug AND NOT (labels = regression OR summary ~ regression) AND created >= 2025-06-01 (30 newest)
//         pool_<P>_<S>.json = project = P AND resolution = Fixed ORDER BY resolutiondate DESC, startAt S in 0,1000,2000

import fs from 'node:fs';
import { analyse, keywords } from '../src/radar.js';
const projects = ['KAFKA','HBASE','HADOOP','CASSANDRA','HIVE','SPARK','FLINK','SOLR'];
const pools = {};
for (const P of projects) { const m = new Map(); for (const S of [0,1000,2000]) for (const i of JSON.parse(fs.readFileSync(`pool_${P}_${S}.json`)).issues || []) m.set(i.key, { key: i.key, summary: i.fields.summary, resolved: i.fields.resolutiondate, components: (i.fields.components||[]).map(c=>c.name) }); pools[P]=m; }
function run(P, r) {
  const created = r.fields.created;
  const bug = { key: r.key, summary: r.fields.summary, description: String(r.fields.description || '').slice(0, 3000), components: (r.fields.components||[]).map(c=>c.name) };
  const kw = new Set(keywords(`${bug.summary} ${bug.summary} ${bug.description}`, 6));
  // simulate Jira: any of 6 words, newest 100 resolved before the bug was filed
  const cands = [...pools[P].values()].filter(p => p.key !== r.key && p.resolved < created && keywords(p.summary, 50).some(w => kw.has(w))).sort((a,b)=>a.resolved<b.resolved?1:-1).slice(0,100);
  // plus the project's 100 latest fixes, as in src/jira.js
  const have = new Set(cands.map((c) => c.key));
  const latest = [...pools[P].values()].filter(p => p.key !== r.key && p.resolved < created).sort((a,b)=>a.resolved<b.resolved?1:-1).slice(0,100).filter(c => !have.has(c.key));
  return { bug, a: analyse(bug, [...cands, ...latest]), n: cands.length };
}
const tally = (label, list) => { const c = { likely: 0, possible: 0, none: 0 }; for (const x of list) c[x.a.verdict]++; console.log(label, list.length, JSON.stringify(c)); };
const reg = [], ctl = [];
for (const P of projects) for (const r of JSON.parse(fs.readFileSync(`reg_${P}.json`)).issues || []) reg.push({ P, ...run(P, r) });
for (const P of ['KAFKA','FLINK','SOLR','CASSANDRA']) for (const r of JSON.parse(fs.readFileSync(`ctl_${P}.json`)).issues || []) ctl.push({ P, ...run(P, r) });
tally('regressions', reg); tally('controls', ctl);
const show = (l) => { for (const x of l) console.log(' ', x.a.verdict, x.a.original && Math.round(x.a.original.score*100), x.bug.key, x.bug.summary.slice(0,60), '=>', x.a.original && x.a.original.key, x.a.original && x.a.original.summary.slice(0,60)); };
console.log('--- likely, regressions'); show(reg.filter(x=>x.a.verdict==='likely').slice(0,15));
console.log('--- likely, controls'); show(ctl.filter(x=>x.a.verdict==='likely').slice(0,15));
