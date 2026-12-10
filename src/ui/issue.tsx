import { makeInvoke } from '@forge/bridge';
import ForgeReconciler, { Button, Heading, Inline, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { useEffect, useState } from 'react';
import type { UiResolvers } from '../index';

const invoke = makeInvoke<UiResolvers>();
type IssueEvidence = Awaited<ReturnType<UiResolvers['issueEvidence']>>;

function IssuePanel() {
  const [evidence, setEvidence] = useState<IssueEvidence>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  async function refresh() {
    setBusy(true);
    setError('');
    try {
      setEvidence(await invoke('issueEvidence'));
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void refresh(); }, []);

  return (
    <Stack space="space.200">
      {error && <SectionMessage appearance="error">{error}</SectionMessage>}
      {busy && <Spinner />}
      {evidence && (
        <>
          {evidence.lastAutomaticCheck && <Text>Last automatic check {evidence.lastAutomaticCheck}</Text>}
          {evidence.claims.length === 0 && <Text>No change claims on this issue.</Text>}
          {evidence.claims.map((claim) => (
            <Stack key={claim.id} space="space.100">
              <Heading size="small">{claim.agentId}</Heading>
              <Text>{claim.authorId} · {claim.at}</Text>
              {Object.entries(claim.changes).map(([field, expected]) => {
                const result = evidence.verification.find((item) =>
                  'claimId' in item && item.claimId === claim.id && item.field === field,
                );
                return (
                  <Text key={field}>
                    {field} · {result?.status ?? 'awaiting changelog'} · claimed {expected ?? '(cleared)'}
                    {result && 'change' in result && ` · observed ${result.change.to ?? '(cleared)'} (${result.change.id})`}
                  </Text>
                );
              })}
            </Stack>
          ))}
          {evidence.verification.map((result) => result.status === 'unclaimed-change' && (
            <Text key={result.change.id}>
              Unclaimed change · {result.field} · {result.change.to ?? '(cleared)'} · {result.change.at}
            </Text>
          ))}
        </>
      )}
      <Inline><Button isDisabled={busy} onClick={() => { void refresh(); }}>Refresh verification</Button></Inline>
    </Stack>
  );
}

ForgeReconciler.render(<IssuePanel />);
