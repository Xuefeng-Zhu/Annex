import { Box, Button, Heading, Inline, Label, LoadingButton, ProgressBar, SectionMessage, Stack, Text,
  TextArea, User, useProductContext } from '@forge/react';
import { useState } from 'react';
import { Investigation } from './investigation';
import { RetestTrace, type RetestControls } from './retest';
import { cardStyle, EvidenceTable, formatScore, Hash, IssueLink, points, QaStatus, RiskStatus, showValue,
  type Review } from './evidence-table';

export type ReviewAction = 'sign' | 'Approved' | 'Rejected' | 'deviation';

export function RunReview({ run, busy, pending, onAction, onReports, ...controls }: RetestControls & {
  run: Review;
  pending: string | null;
  onAction: (action: ReviewAction, reason: string) => Promise<boolean>;
  onReports: () => void;
}) {
  const viewer = useProductContext()?.accountId;
  const [reason, setReason] = useState('');
  const [choice, setChoice] = useState<'Approved' | 'Rejected'>();
  const { signature, decision } = run;
  const { blockers, release, status } = decision;
  const ownRun = viewer === run.owner;
  const canApprove = status === 'Pending Review' && !blockers.length && !!viewer && !ownRun && !!signature;
  const sign = async (action: ReviewAction) => {
    if (await onAction(action, reason.trim())) {
      setReason('');
      setChoice(undefined);
    }
  };
  return <Box xcss={cardStyle}>
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Heading size="medium">Review {run.agentId}</Heading>
        <Hash value={run.runId} />
        <RiskStatus risk={run.risk} />
        <QaStatus decision={decision} />
      </Inline>
      {run.agentId === 'annex-live' && <Text>Live inference on synthetic playground cases.</Text>}
      {run.agentId === 'gxp-triage' && <Text>Synthetic GxP sample with preset outputs and simulated change history.</Text>}
      <Text>{formatScore(run.score)} cases passed · {run.createdAt}</Text>
      <ProgressBar ariaLabel="Case pass rate" value={run.score.percent / 100} />
      {!run.retest && run.delta !== null && <Text>
        {run.comparisonBasis ?? 'Comparison reference'} · {run.regressions} regressions · {run.fixes} fixes · {points(run.delta)}
      </Text>}
      {!!blockers.length && <SectionMessage appearance="warning" title="Release blocked">
        {blockers.map((reason) => <Text key={reason}>{reason}</Text>)}
      </SectionMessage>}
      {run.instructions && <Text>Tested prompt · {run.instructions}</Text>}
      {run.retest && <>
        <RetestTrace evidence={run.retest} remaining={run.failures.map(c => c.caseId)} />
        {run.comparisonBasis === 'Approved baseline' && run.referenceRunId
          ? <Inline space="space.050" shouldWrap>
              <Text>Approved baseline used for release checks</Text><Hash value={run.referenceRunId} />
              <Text>{run.regressions} regressions · {run.fixes} fixes</Text>
            </Inline>
          : <Text>No approved baseline at execution. v1 served as a comparison reference.</Text>}
      </>}
      <Investigation key={status} run={run} {...controls} busy={busy} />
      <Heading size="small">Failing fields</Heading>
      <EvidenceTable empty="All fields passed." label="Failing fields" columns={['Case', 'Field', 'Expected', 'Observed', 'Evidence']}
        rows={run.failures.flatMap(({ caseId, fields }) => fields.map(({ field, expected, actual, evidence }) => ({
          key: `${caseId}:${field}`, values: [<IssueLink issue={caseId} agentId={run.agentId} />, field, expected,
            evidence === 'missing-field' ? 'Missing' : showValue(actual), evidence],
        })))} />
      <Heading size="small">Evidence review</Heading>
      {signature ? <>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text>Reviewed by</Text><User accountId={signature.accountId} /><Text>{signature.signedAt}</Text>
        </Inline>
        <Text>{signature.reason}</Text>
        <Heading size="small">Release decision</Heading>
        {release ? <>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <QaStatus decision={decision} />
            <User accountId={release.accountId} /><Text>{release.signedAt}</Text>
          </Inline>
          <Text>{release.reason}</Text>
        </> : <>
          <Text>Only a project or Jira administrator can decide release. Approval requires an administrator who did not run the validation.</Text>
          {ownRun && <Text>You ran this validation. A different administrator must approve it.</Text>}
          {!choice ? <Inline space="space.100" shouldWrap>
            <Button isDisabled={busy || !canApprove} onClick={() => setChoice('Approved')}>Approve release</Button>
            <Button isDisabled={busy} appearance="danger" onClick={() => setChoice('Rejected')}>Reject release</Button>
          </Inline> : <Stack space="space.100">
            <Label labelFor="decision-reason">{choice === 'Approved' ? 'Reason to approve release' : 'Reason to reject release'}</Label>
            <TextArea id="decision-reason" isDisabled={busy} maxLength={1000} value={reason}
              onChange={(event) => setReason(event.target.value)} />
            <Inline space="space.100">
              <LoadingButton appearance={choice === 'Approved' ? 'primary' : 'danger'} isLoading={pending === choice}
                isDisabled={!reason.trim() || (busy && pending !== choice) || (choice === 'Approved' && !canApprove)}
                onClick={() => void sign(choice)}>
                {choice === 'Approved' ? 'Confirm approval' : 'Confirm rejection'}
              </LoadingButton>
              <Button isDisabled={busy} onClick={() => { setChoice(undefined); setReason(''); }}>Cancel</Button>
            </Inline>
          </Stack>}
        </>}
        <Inline><Button isDisabled={busy} onClick={onReports}>Open reports</Button></Inline>
      </> : <>
        <Text>Signing records the review. Release requires a separate decision.</Text>
        <Label labelFor="review-reason">Review notes</Label>
        <TextArea id="review-reason" maxLength={1000} isDisabled={busy} value={reason}
          onChange={(event) => setReason(event.target.value)} />
        <Inline><LoadingButton appearance="primary" isLoading={pending === 'sign'}
          isDisabled={(busy && pending !== 'sign') || !reason.trim()}
          onClick={() => void sign('sign')}>Sign evidence</LoadingButton></Inline>
      </>}
      {run.failures.length > 0 && <Inline>
        <LoadingButton isLoading={pending === 'deviation'} isDisabled={busy && pending !== 'deviation'}
          onClick={() => void onAction('deviation', '')}>File deviation in Jira</LoadingButton>
      </Inline>}
    </Stack>
  </Box>;
}
