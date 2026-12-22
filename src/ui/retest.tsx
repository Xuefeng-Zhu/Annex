import { Button, Heading, Inline, Label, LoadingButton, Stack, Text, TextArea } from '@forge/react';
import { useState } from 'react';
import { retestSummary } from '../core/retest-summary';
import type { RetestEvidence } from '../core/decision';
import type { UiResolvers } from '../index';
import { EvidenceTable, formatScore, Hash, points, QaStatus, type Dashboard, type Review, type Run } from './evidence-table';

type Result = Awaited<ReturnType<UiResolvers['retest']>>['result'];
export type RetestControls = {
  dashboard: Dashboard;
  onReview: (selection: Pick<Run, 'agentId' | 'runId'>) => void;
  onRetest: (input: Parameters<UiResolvers['retest']>[0], done: (result: Result) => void) => void;
  busy: boolean;
  retesting: boolean;
  onChatOpened?: () => void;
};

export function RetestTrace({ evidence, remaining }: { evidence: RetestEvidence; remaining: string[] }) {
  const { vsReference, vsCandidate } = evidence;
  const changes = [
    { name: 'v1', id: evidence.referenceRunId, change: vsReference },
    { name: 'v2', id: evidence.candidateRunId, change: vsCandidate },
  ];
  return <Stack space="space.100">
    <Heading size="small">v3 · {formatScore(vsCandidate.current)} passed on the frozen suite</Heading>
    <Text>{retestSummary(evidence)}</Text>
    <EvidenceTable label="v3 comparisons" columns={['Compared with', 'Prior score', 'Change', 'Cases fixed', 'Regressions']}
      rows={changes.map(({ name, id, change }) => ({
        key: name, values: [
          <Inline space="space.050" shouldWrap><Text>{name}</Text><Hash value={id} /></Inline>,
          formatScore(change.previous), points(change.deltaPercentagePoints),
          change.fixes.map(({ caseId }) => caseId).join(', ') || 'None',
          change.regressions.map(({ caseId }) => caseId).join(', ') || 'None',
        ],
      }))} />
    <Text>Remaining failing cases · {remaining.join(', ') || 'None'}</Text>
  </Stack>;
}

export function Retest({ run, suggestedPrompt, dashboard, busy, retesting, onReview, onRetest }:
  RetestControls & { run: Review; suggestedPrompt: string }) {
  const [prompt, setPrompt] = useState(suggestedPrompt);
  const [result, setResult] = useState<Result>();
  const matching = (id?: string | null) => dashboard.runs.find(r => r.agentId === run.agentId && r.runId === id);
  const reference = matching(run.referenceRunId);
  const third = result?.trials[2];
  const summary = matching(third?.run.id);
  return <Stack space="space.100">
    <Heading size="small">Retest the repair</Heading>
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Text>v1 reference</Text>
      {reference ? <QaStatus decision={reference.decision} /> : <Text>Approval unconfirmed</Text>}
      <Text>v2 candidate</Text><QaStatus decision={run.decision} />
    </Inline>
    <Text>Rerun the exact synthetic inputs with one edited instruction. Each retest saves new evidence for a separate QA decision.</Text>
    <Label labelFor="retest-prompt">{run.failures.length ? 'v3 · Suggested prompt' : 'v3 · Edit the passing prompt'}</Label>
    <TextArea id="retest-prompt" value={prompt} minimumRows={2} isDisabled={busy} maxLength={400}
      onChange={(event) => { setPrompt(event.target.value); setResult(undefined); }} />
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <LoadingButton appearance="primary" isLoading={retesting} isDisabled={(busy && !retesting) || !prompt.trim()}
        onClick={() => {
          setResult(undefined);
          onRetest({ runId: run.runId, prompt: prompt.trim() }, setResult);
        }}>Run v3 on frozen cases</LoadingButton>
      <Button isDisabled={busy} onClick={() => { setPrompt(suggestedPrompt); setResult(undefined); }}>Reset v3 prompt</Button>
    </Inline>
    {result && third && <>
      <RetestTrace evidence={{
        referenceRunId: result.trials[0].run.id, candidateRunId: result.trials[1].run.id,
        vsReference: result.vsReference, vsCandidate: result.vsCandidate,
      }} remaining={third.run.cases.filter(c => !c.passed).map(c => c.caseId)} />
      {third.comparisonBasis === 'Approved baseline'
        ? <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text>Approved baseline used for release checks</Text>
            {third.referenceRunId && <Hash value={third.referenceRunId} />}
          </Inline>
        : <Text>No approved baseline at execution. v1 served as a comparison reference.</Text>}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button appearance="primary" isDisabled={busy}
          onClick={() => onReview({ agentId: run.agentId, runId: third.run.id })}>Review v3</Button>
        {summary && <QaStatus decision={summary.decision} />}
      </Inline>
    </>}
  </Stack>;
}
