import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Text, Link } from '@forge/react';
import { invoke } from '@forge/bridge';

const LOOK = { likely: 'removed', possible: 'moved', none: 'success' };
const pct = (s) => `${Math.round(s * 100)}%`;
const day = (iso) => (iso ? String(iso).slice(0, 10) : 'unknown date');

const App = () => {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { invoke('analyse').then(setData); }, []);

  const report = async () => {
    setBusy(true);
    setData(await invoke('report'));
    setBusy(false);
  };

  if (!data) return <Spinner label="Checking this bug against earlier fixes" />;
  if (data.error) return <SectionMessage appearance="error"><Text>{data.error}</Text></SectionMessage>;

  const o = data.original;
  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={LOOK[data.verdict]} isBold>{data.verdict === 'none' ? 'No earlier fix found' : data.release.status === 'upgrade' ? 'already fixed?' : `${data.verdict} regression`}</Lozenge>
        <Text>Compared with {data.searched} fixed bugs in this project</Text>
      </Inline>

      {data.releaseText ? (
        <SectionMessage appearance={data.release.status === 'returned' ? 'warning' : 'information'}><Text>{data.releaseText}</Text></SectionMessage>
      ) : null}

      {o ? (
        <Box>
          <Heading size="small">Fixed before</Heading>
          <Text>
            <Link href={`/browse/${o.key}`}>{o.key}</Link> {o.summary}
          </Text>
          <Text>
            {pct(o.score)} match. {o.shipped ? `Fix shipped ${day(o.shipped)}` : `Resolved ${day(o.resolved)}`}{o.fixVersions.length ? ` in ${o.fixVersions.join(', ')}` : ''}{o.assignee ? ` by ${o.assignee.displayName}` : ''}.
          </Text>
          <Text>
            Evidence: shared words {o.sharedWords.join(', ')}{o.sharedComponents.length ? `; same component ${o.sharedComponents.join(', ')}` : ''}.
          </Text>
        </Box>
      ) : (
        <Text>No earlier fix in this project looks like this bug.</Text>
      )}

      {data.history.length > 1 ? (
        <Box>
          <Heading size="small">{`${data.history.length} related fixes since ${String(data.firstFixed || '').slice(0, 4)}`}</Heading>
          {data.history.map((h) => (
            <Text key={h.key}>
              {day(h.shipped || h.resolved)} <Link href={`/browse/${h.key}`}>{h.key}</Link> {h.assignee ? h.assignee.displayName : 'unassigned'} ({pct(h.score)})
            </Text>
          ))}
        </Box>
      ) : null}

      {data.searchError ? <SectionMessage appearance="warning"><Text>Search of earlier fixes failed: {data.searchError}</Text></SectionMessage> : null}

      {data.reported ? (
        <SectionMessage appearance="success"><Text>The verdict, evidence and a link to the earlier fix are on this issue.</Text></SectionMessage>
      ) : o ? (
        <Button appearance="primary" onClick={report} isDisabled={busy}>
          {busy ? 'Posting' : 'Link the earlier fix and notify who fixed it'}
        </Button>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
