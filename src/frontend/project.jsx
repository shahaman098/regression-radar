import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, Code, DynamicTable, Heading, HorizontalBarChart, Inline, Link, SectionMessage, Spinner, Stack, Strong, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import { TRY_TITLE } from '../sample';

const head = {
  cells: [
    { key: 'what', content: 'What keeps breaking' },
    { key: 'count', content: 'Times fixed', isSortable: true },
    { key: 'span', content: 'First to latest fix' },
    { key: 'fixes', content: 'Fixes' }
  ]
};

const openHead = {
  cells: [
    { key: 'bug', content: 'Bug' },
    { key: 'affected', content: 'Reported on' },
    { key: 'earlier', content: 'Linked issues' }
  ]
};

const App = () => {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sample, setSample] = useState(null);
  useEffect(() => { invoke('project').then(setData); }, []);

  const load = async () => {
    setBusy(true);
    const r = await invoke('samples');
    setSample(r);
    // Jira's search needs a moment to index the new issues.
    if (!r.error) {
      await new Promise((done) => { setTimeout(done, 3000); });
      setData(await invoke('project'));
    }
    setBusy(false);
  };

  if (!data) return <Spinner label="Comparing this project's fixed bugs" />;
  if (data.error) return <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage>;

  const next = sample && !sample.error ? (
    <SectionMessage appearance="success" title="Three sample bugs are in this project, already fixed">
      <Text>Now create a new Bug with this title, then open it. Within a few seconds Regression Radar comments with the earlier fix:</Text>
      <Code>{TRY_TITLE}</Code>
    </SectionMessage>
  ) : null;
  const failed = sample && sample.error ? <SectionMessage appearance="error"><Text>{sample.error}</Text></SectionMessage> : null;

  if (!data.groups.length && !data.returned.length) {
    return (
      <Stack space="space.200">
        {next}
        {failed}
        <SectionMessage appearance="information">
          <Text>{data.checked ? `No repeat fixes among the ${data.checked} most recently fixed bugs.` : 'This project has no fixed bugs yet. Regression Radar compares each new bug with the ones you have closed.'}</Text>
        </SectionMessage>
        {data.checked < 5 && !next ? (
          <Box>
            <Button onClick={load} isDisabled={busy}>{busy ? 'Creating sample bugs' : 'Load 3 sample bugs to try it'}</Button>
          </Box>
        ) : null}
      </Stack>
    );
  }

  const rows = data.groups.map((g, i) => ({
    key: `g${i}`,
    cells: [
      { key: 'what', content: <Text>{g.fixes[g.fixes.length - 1].summary}</Text> },
      { key: g.count, content: <Text><Strong>{g.count}</Strong></Text> },
      { key: 'span', content: <Text>{g.first} to {g.last}</Text> },
      { key: 'fixes', content: <Inline space="space.100" shouldWrap>{g.fixes.map((f) => <Link key={f.key} href={`/browse/${f.key}`}>{f.key}</Link>)}</Inline> }
    ]
  }));

  const openRows = data.returned.map((b) => ({
    key: b.key,
    cells: [
      { key: 'bug', content: <Inline space="space.100"><Link href={`/browse/${b.key}`}>{b.key}</Link><Text>{b.summary}</Text></Inline> },
      { key: 'affected', content: <Text>{b.affected || 'Not recorded'}</Text> },
      { key: 'earlier', content: <Inline space="space.100" shouldWrap>{b.earlier.map((k) => <Link key={k} href={`/browse/${k}`}>{k}</Link>)}</Inline> }
    ]
  }));

  return (
    <Stack space="space.300">
      {next}
      {openRows.length > 0 && (
        <Box>
          <Heading size="small">Open now: may be back after a fix</Heading>
          <DynamicTable head={openHead} rows={openRows} rowsPerPage={5} />
        </Box>
      )}
      <Text>
        <Strong>{data.repeats} of the last {data.checked}</Strong> fixed bugs look related to a bug this project had fixed before.
      </Text>
      <Box>
        <Heading size="small">Fixed more than once</Heading>
        <DynamicTable head={head} rows={rows} rowsPerPage={10} defaultSortKey="count" defaultSortOrder="DESC" />
      </Box>
      {data.components.length > 1 && data.components[0].count > 2 && (
        <Box>
          <Heading size="small">Repeat fixes by component</Heading>
          <HorizontalBarChart data={data.components} xAccessor="name" yAccessor="count" height={Math.max(160, data.components.length * 44)} />
        </Box>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
