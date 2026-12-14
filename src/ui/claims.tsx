import { makeInvoke } from '@forge/bridge';
import { Box, Heading, Inline, Label, LoadingButton, SectionMessage, Stack, Text, Textfield } from '@forge/react';
import { useState } from 'react';
import type { UiResolvers } from '../index';
import { summarizeClaims, type Claims } from './claim-summary';
import { cardStyle, ClaimStatus, EvidenceTable, IssueLink } from './evidence-table';

const invoke = makeInvoke<UiResolvers>();
type Evidence = Awaited<ReturnType<UiResolvers['projectClaims']>>;
function ClaimSummary({ evidence }: { evidence: Claims }) {
  const { verified, contradicted, unverified } = summarizeClaims(evidence);
  return <Text>{verified} verified · {contradicted} contradicted by changelog · {unverified} unverified</Text>;
}

function ClaimTable({ evidence }: { evidence: Claims }) {
  const issueByClaim = new Map(evidence.claims.map(({ id, issueKey }) => [id, issueKey]));
  return <EvidenceTable
    label="Verified Jira claims"
    columns={['Issue', 'Claim', 'Field', 'Expected', 'Observed', 'Result']}
    empty="No verified changes to display."
    rows={[...evidence.verification].sort((a, b) => Number(a.status === 'matched') - Number(b.status === 'matched')).map((item) => {
      const issue = 'change' in item ? item.change.issueKey : issueByClaim.get(item.claimId);
      return {
        key: 'claimId' in item ? `${item.claimId}:${item.field}` : item.change.id,
        values: [
          issue ? <IssueLink issue={issue} /> : '—', 'claimId' in item ? item.claimId : '—', item.field,
          'expected' in item ? item.expected ?? '(cleared)' : '—',
          'change' in item ? item.change.to ?? '(cleared)' : '—', <ClaimStatus status={item.status} />,
        ],
      };
    })}
  />;
}

export function ClaimsScreen({ sample }: { sample?: Claims }) {
  const [key, setKey] = useState('');
  const [evidence, setEvidence] = useState<Evidence>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function verify() {
    setBusy(true);
    setError('');
    try {
      setEvidence(await invoke('projectClaims', { issueKey: key }));
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return <Stack space="space.200">
    {sample && <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Heading size="small">Synthetic claim verification</Heading>
        <Text>These six preset claims use simulated change history. Use the issue lookup below to check Jira history.</Text>
        <ClaimSummary evidence={sample} />
        <ClaimTable evidence={sample} />
      </Stack>
    </Box>}
    <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Heading size="small">Look up an issue</Heading>
        <Label labelFor="claim-issue">Jira issue key</Label>
        <Textfield id="claim-issue" value={key} onChange={(event) => setKey(event.target.value)} />
        <Inline><LoadingButton isLoading={busy} isDisabled={!key.trim()} onClick={() => void verify()}>
          Verify issue claims
        </LoadingButton></Inline>
        {error && <SectionMessage appearance="error">{error}</SectionMessage>}
        {evidence && <>
          <ClaimSummary evidence={evidence} />
          {evidence.lastAutomaticCheck && <Text>Last automatic check {evidence.lastAutomaticCheck}</Text>}
          <ClaimTable evidence={evidence} />
        </>}
      </Stack>
    </Box>
  </Stack>;
}
