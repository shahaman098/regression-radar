import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, DynamicTable, Heading, HorizontalBarChart, Inline, Link, SectionMessage, Spinner, Stack, Strong, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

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
  useEffect(() => { invoke('project').then(setData); }, []);

  if (!data) return <Spinner label="Comparing this project's fixed bugs" />;
  if (data.error) return <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage>;
  if (!data.groups.length && !data.returned.length) return <SectionMessage appearance="success"><Text>No repeat fixes among the {data.checked} most recently fixed bugs.</Text></SectionMessage>;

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
      {openRows.length > 0 && (
        <Box>
          <Heading size="small">Open now: likely regressions</Heading>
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
      {data.components.length > 2 && (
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
