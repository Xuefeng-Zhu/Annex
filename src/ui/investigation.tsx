import { makeInvoke, rovo } from '@forge/bridge';
import { Box, Heading, Inline, Label, LoadingButton, Lozenge, SectionMessage, Stack, Text,
  TextArea, useProductContext } from '@forge/react';
import { useState } from 'react';
import type { UiResolvers } from '../index';
import { cardStyle, EvidenceTable, IssueLink, type Review } from './evidence-table';
import { Retest, type RetestControls } from './retest';

const invoke = makeInvoke<UiResolvers>();
type Findings = Awaited<ReturnType<UiResolvers['investigate']>>;

export function Investigation({ run, onChatOpened, ...controls }: { run: Review } & RetestControls) {
  const { busy } = controls;
  const isCandidate = run.agentId === 'annex-live' && !!run.referenceRunId && !run.retestOf
    && run.comparisonBasis === 'Playground reference';
  const projectKey = useProductContext()?.extension?.project?.key;
  const [findings, setFindings] = useState<Findings>();
  const [pending, setPending] = useState<'investigate' | 'rovo'>();
  const [error, setError] = useState('');
  const newlyFailedFields = new Map(findings?.fieldRegressions?.map(f => [f.caseId, f.fields]));

  async function inspect(action: 'investigate' | 'rovo') {
    setError('');
    setPending(action);
    try {
      if (action === 'investigate') {
        setFindings(undefined);
        const data = await invoke('investigate', { agentId: run.agentId, runId: run.runId });
        if (data.status !== run.decision.status) throw new Error('The release status has changed. Refresh runs and reopen this review.');
        setFindings(data);
      } else {
        const question = run.failures.length > 0 && (isCandidate || run.comparisonBasis === 'Fixture reference')
          ? 'Why did v2 fail, and which deviations require investigation?'
          : 'Which deviations require investigation in this run, and why?';
        await rovo.open({
          type: 'forge', agentKey: 'validation-officer', agentName: 'Validation Officer',
          prompt: `${question} Use projectKey ${projectKey}, agentId ${run.agentId}, runId ${run.runId}. Cite stored evidence, suggest a prompt repair and draft a CAPA for human review. Do not change Jira or make a release decision.`,
        });
        onChatOpened?.();
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setError(action === 'rovo' ? `Could not open Rovo. The stored investigation remains available. ${message}` : message);
    } finally {
      setPending(undefined);
    }
  }

  return <Stack space="space.100">
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <LoadingButton appearance="primary" isLoading={pending === 'investigate'} isDisabled={busy || pending === 'rovo'}
        onClick={() => void inspect('investigate')}>{findings ? 'Refresh investigation' : 'Investigate run'}</LoadingButton>
      <LoadingButton isLoading={pending === 'rovo'} isDisabled={busy || !projectKey || pending === 'investigate'}
        onClick={() => void inspect('rovo')}>Ask Validation Officer</LoadingButton>
      <Text>Optional Rovo chat may use credits. Investigate run uses stored grades only.</Text>
    </Inline>
    {isCandidate && !findings && <Text>Investigate run to test the suggested fix here. In Rovo, review the proposed prompt before replying RUN RETEST. Confirm the synthetic retest if prompted, then refresh Runs.</Text>}
    {error && <SectionMessage appearance="error">{error}</SectionMessage>}
    {findings && <Box xcss={cardStyle}>
      <Stack space="space.150">
        <Heading size="small">Investigation · {findings.source}</Heading>
        {findings.patterns.map((pattern) => <Text key={pattern}>{pattern}</Text>)}
        <EvidenceTable label="Investigation findings" columns={['Case', 'Type', 'Change', 'Evidence']}
          empty="No failing cases in this run."
          rows={[...findings.regressions, ...findings.otherFailures].map((finding) => ({
            key: finding.caseId, values: [
              finding.jiraKey ? <IssueLink issue={finding.jiraKey} agentId={run.agentId} /> : finding.caseId, finding.kind,
              findings.regressions.includes(finding) ? <Lozenge appearance="removed">New regression</Lozenge>
                : newlyFailedFields.has(finding.caseId) ? `New field failure · ${newlyFailedFields.get(finding.caseId)?.join(', ')}`
                  : 'Other failure',
              finding.evidence,
            ],
          }))} />
        <Inline space="space.100" alignBlock="center">
          <Heading size="small">Corrective and preventive action</Heading>
          <Lozenge appearance="moved">Draft for human review</Lozenge>
        </Inline>
        <Label labelFor="capa-draft">CAPA draft · copy after review</Label>
        <TextArea id="capa-draft" isReadOnly minimumRows={7} value={findings.capaDraft} />
        <Text>Review any proposal with QA before creating a Jira issue.</Text>
        {isCandidate && findings.canRetest
          ? <Retest {...controls} busy={busy || !!pending} run={run}
              suggestedPrompt={!run.failures.length && run.instructions ? run.instructions : findings.suggestedPrompt} />
          : <>
            <Heading size="small">Suggested prompt</Heading>
            <Text>{findings.suggestedPrompt}</Text>
          </>}
      </Stack>
    </Box>}
  </Stack>;
}
