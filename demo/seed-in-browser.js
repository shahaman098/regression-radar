// Seeds a demo Jira site with Apache Cassandra's real history, from seed-cassandra.json.
// Run in the browser console of a Jira page on the demo site, signed in as the site admin,
// BEFORE installing the app (so the trigger does not comment on seed issues):
//   await seed(<contents of seed-cassandra.json>)
// It creates a company-managed project, its components and released versions, then each
// resolved bug, moved to a Done status. The demo bug is NOT created: file it live.
async function seed(data) {
  const call = async (method, path, body) => {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Atlassian-Token': 'no-check' },
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} ${res.status}: ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };
  const adf = (t) => ({ type: 'doc', version: 1, content: t.split('\n').filter(Boolean).map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })) });

  const me = await call('GET', '/rest/api/3/myself');
  let project;
  try {
    project = await call('GET', `/rest/api/3/project/${data.project.key}`);
  } catch {
    project = await call('POST', '/rest/api/3/project', {
      key: data.project.key,
      name: data.project.name,
      projectTypeKey: 'software',
      projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic',
      leadAccountId: me.accountId,
      assigneeType: 'UNASSIGNED'
    });
    project = await call('GET', `/rest/api/3/project/${data.project.key}`);
  }
  const haveComp = new Set((project.components || []).map((c) => c.name));
  for (const name of data.components) if (!haveComp.has(name)) await call('POST', '/rest/api/3/component', { name, project: data.project.key });
  const haveVer = new Set((project.versions || []).map((v) => v.name));
  for (const v of data.versions) if (!haveVer.has(v.name)) await call('POST', '/rest/api/3/version', { name: v.name, projectId: Number(project.id), releaseDate: v.releaseDate, released: true });

  const created = [];
  for (const r of data.resolved) {
    const fields = {
      project: { key: data.project.key },
      issuetype: { name: 'Bug' },
      summary: r.summary,
      description: adf(r.description),
      assignee: { accountId: me.accountId }
    };
    if (r.components.length) fields.components = r.components.map((name) => ({ name }));
    if (r.fixVersions.length) fields.fixVersions = r.fixVersions.map((name) => ({ name }));
    const issue = await call('POST', '/rest/api/3/issue', { fields });
    const { transitions } = await call('GET', `/rest/api/3/issue/${issue.key}/transitions`);
    const done = transitions.find((t) => t.to && t.to.statusCategory && t.to.statusCategory.key === 'done');
    if (done) await call('POST', `/rest/api/3/issue/${issue.key}/transitions`, { transition: { id: done.id } });
    created.push(`${issue.key} <- ${r.apache}${done ? '' : ' (not closed)'}`);
  }
  return created;
}
