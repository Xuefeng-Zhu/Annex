import { makeInvoke } from '@forge/bridge';
import ForgeReconciler, { Box, Heading, Inline, LoadingButton, SectionMessage, Stack, Text } from '@forge/react';
import { useEffect, useState } from 'react';
import type { UiResolvers } from '../index';
import { cardStyle, ClaimStatus } from './evidence-table';
import { summarizeClaims } from './claim-summary';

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

  const summary = evidence && summarizeClaims(evidence);

  return (
    <Box xcss={cardStyle}>
      <Stack space="space.150">
        <Heading size="small">Agent change claims</Heading>
        {error && <SectionMessage appearance="error">{error}</SectionMessage>}
        {evidence && (
          <>
            {summary && summary.total > 0 && <Text>
              {summary.verified} of {summary.total} claims verified · {summary.flagged} flagged
            </Text>}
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
                    <Inline key={field} space="space.100" alignBlock="center" shouldWrap>
                      <ClaimStatus status={result?.status} />
                      <Text>
                        {field} · claimed {expected ?? '(cleared)'}
                        {result && 'change' in result && ` · observed ${result.change.to ?? '(cleared)'} (${result.change.id})`}
                      </Text>
                    </Inline>
                  );
                })}
              </Stack>
            ))}
            {evidence.verification.map((result) => result.status === 'unclaimed-change' && (
              <Inline key={result.change.id} space="space.100" alignBlock="center" shouldWrap>
                <ClaimStatus status={result.status} />
                <Text>{result.field} · {result.change.to ?? '(cleared)'} · {result.change.at}</Text>
              </Inline>
            ))}
          </>
        )}
        <Inline><LoadingButton isLoading={busy} onClick={() => void refresh()}>Refresh verification</LoadingButton></Inline>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<IssuePanel />);
