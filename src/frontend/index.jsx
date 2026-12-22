import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Text, Link } from '@forge/react';
import { invoke } from '@forge/bridge';

const PRIORITY_LOOK = { Highest: 'removed', High: 'moved', Medium: 'inprogress', Low: 'default', Lowest: 'default' };

const App = () => {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = async () => setData(await invoke('analyse'));
  useEffect(() => { load(); }, []);

  const apply = async () => {
    setBusy(true);
    setData(await invoke('apply'));
    setBusy(false);
  };

  if (!data) return <Spinner label="Reading this issue and searching the project" />;
  if (data.error) return <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage>;

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={PRIORITY_LOOK[data.priority]} isBold>{data.priority}</Lozenge>
        <Lozenge appearance="new">{data.type}</Lozenge>
        <Lozenge appearance="default">{data.area}</Lozenge>
      </Inline>

      <Box>
        <Heading size="small">Possible duplicates</Heading>
        {data.duplicates.length ? (
          data.duplicates.map((d) => (
            <Text key={d.key}>
              <Link href={`/browse/${d.key}`}>{d.key}</Link> {d.summary} ({Math.round(d.score * 100)}% match, {d.status})
            </Text>
          ))
        ) : (
          <Text>None found among {data.searched} related issues in this project.</Text>
        )}
      </Box>

      <Box>
        <Heading size="small">Suggested owner</Heading>
        <Text>{data.owner ? `${data.owner.displayName}, who handled ${data.owner.count} similar issue(s)` : 'No one has handled similar issues yet.'}</Text>
      </Box>

      <Box>
        <Heading size="small">Why</Heading>
        {data.reasons.length ? data.reasons.map((r) => <Text key={r}>{r}</Text>) : <Text>No strong signals, so defaults were used.</Text>}
      </Box>

      {data.applied ? (
        <SectionMessage appearance="success"><Text>Triage labels and a summary comment are on this issue.</Text></SectionMessage>
      ) : (
        <Button appearance="primary" onClick={apply} isDisabled={busy}>
          {busy ? 'Applying' : 'Apply labels and post triage comment'}
        </Button>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
