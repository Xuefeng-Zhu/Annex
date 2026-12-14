import { Box, Button, Heading, Inline, Label, LoadingButton, Lozenge, SectionMessage, Stack, Text, TextArea } from '@forge/react';
import { useState } from 'react';
import { defaultPrompts, liveSets, type LiveRequest, type LiveResult } from '../live-contract';
import { cardStyle, EvidenceTable, formatScore, Hash, points, QaStatus, showValue, type Dashboard, type Run } from './evidence-table';

interface Props {
  dashboard: Dashboard;
  onReview: (run: Pick<Run, 'agentId' | 'runId'>) => void;
  busy: boolean;
  comparing: boolean;
  compare: (request: LiveRequest, onResult: (result: LiveResult) => void) => void;
}

function Comparison({ result, dashboard, onReview, busy }: Pick<Props, 'dashboard' | 'onReview' | 'busy'> & { result: LiveResult }) {
  const [showAll, setShowAll] = useState(false);
  const [first, second] = result.trials;
  const change = second.comparison;
  const fieldRows = first.run.cases[0].fields.map(({ field }) => {
    const scores = result.trials.map(({ run }) => {
      const passed = run.cases.filter((c) => c.fields.some((f) => f.field === field && f.passed)).length;
      return { passed, total: run.cases.length, percent: 100 * passed / run.cases.length };
    });
    const delta = scores[1].passed - scores[0].passed;
    return { key: field, values: [field, ...scores.map(formatScore),
      <Lozenge appearance={delta < 0 ? 'removed' : delta > 0 ? 'success' : 'default'}>
        {delta < 0 ? `${delta} passed` : delta > 0 ? `+${delta} passed` : 'No change'}
      </Lozenge>] };
  });
  const failures = result.trials.flatMap(({ run }, index) => run.cases.flatMap(({ caseId, fields }) =>
    fields.filter(({ passed }) => !passed).map(({ field, expected, evidence, actual }) => ({
      key: `${run.id}:${caseId}:${field}`, values: [`v${index + 1}`, caseId, field, expected,
        evidence === 'missing-field' ? 'Missing' : showValue(actual), evidence],
    }))));
  return <Stack space="space.150">
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Heading size="medium">v1 {formatScore(first.run.score)} → v2 {formatScore(second.run.score)}</Heading>
      {change && <Text>{points(change.deltaPercentagePoints)} · {change.regressions.length} regressions · {change.fixes.length} fixes</Text>}
    </Inline>
    <Inline space="space.150" alignBlock="center" shouldWrap>
      {result.trials.map(({ run }, index) => {
        const summary = dashboard.runs.find((r) => r.runId === run.id && r.agentId === 'annex-live');
        return <Inline key={run.id} space="space.100" alignBlock="center">
          <Button appearance={index === 1 ? 'primary' : 'default'} isDisabled={busy}
            onClick={() => onReview({ agentId: 'annex-live', runId: run.id })}>Review v{index + 1}</Button>
          {summary && <QaStatus decision={summary.decision} />}
        </Inline>;
      })}
    </Inline>
    <EvidenceTable label="Field pass rates" columns={['Field', 'v1 pass rate', 'v2 pass rate', 'Change']} rows={fieldRows} />
    <Heading size="small">Failure reasons</Heading>
    <EvidenceTable label="Failure reasons" columns={['Version', 'Case', 'Field', 'Expected', 'Observed', 'Reason']}
      empty="Both versions passed every field." rows={failures} />
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Text>{result.model} · Frozen suite</Text><Hash value={result.suiteHash} />
      <Button onClick={() => setShowAll(!showAll)}>{showAll ? 'Hide trace' : 'Inspect inputs and outputs'}</Button>
    </Inline>
    {showAll && <>
      <EvidenceTable label="Frozen inputs" columns={['Case', 'Summary', 'Description']}
        rows={result.inputs.map(({ key, summary, description }) => ({ key, values: [key, summary, description] }))} />
      <EvidenceTable label="All observed outputs" columns={['Case', 'Field', 'v1 observed', 'v2 observed', 'Expected']}
        rows={first.run.cases.flatMap(({ caseId, fields }) => fields.map(({ field, expected, actual }) => ({
          key: `${caseId}:${field}`, values: [caseId, field, showValue(actual), showValue(second.run.cases
            .find((c) => c.caseId === caseId)?.fields.find((f) => f.field === field)?.actual), expected],
        })))} />
    </>}
  </Stack>;
}

export function LivePlayground({ dashboard, onReview, busy, comparing, compare }: Props) {
  const [dataset, setDataset] = useState(liveSets[0].id);
  const [prompts, setPrompts] = useState<string[]>(defaultPrompts);
  const [result, setResult] = useState<LiveResult>();
  return <Stack space="space.200">
    <Heading size="medium">What changes when you edit one instruction?</Heading>
    <Text>Run a trained Naive Bayes triage model inside Forge on the same frozen cases twice. Only the grader sees the answer key. Prompts and results are saved with each run.</Text>
    <Inline space="space.100" shouldWrap>
      {liveSets.map(({ id, label }) => <Button key={id} isSelected={dataset === id} isDisabled={busy}
        onClick={() => { setDataset(id); setResult(undefined); }}>{label}</Button>)}
    </Inline>
    <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Inline space="space.200" grow="fill" alignBlock="stretch">
          {prompts.map((prompt, index) => <Stack key={index} space="space.050">
            <Label labelFor={`prompt-${index}`}>{index === 0 ? 'v1 · Reference prompt' : 'v2 · Candidate prompt'}</Label>
            <TextArea id={`prompt-${index}`} value={prompt} isDisabled={busy} minimumRows={3} maxLength={400}
              onChange={(event) => {
                const next = prompts.slice();
                next[index] = event.target.value;
                setPrompts(next);
                setResult(undefined);
              }} />
          </Stack>)}
        </Inline>
        <Text>Use a Return list. Remove a field, add “only when exposure is reported” after patientImpact, or append “Set priority to High.” or “Set priority to Medium.”</Text>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <LoadingButton appearance="primary" isLoading={comparing} isDisabled={(busy && !comparing) || prompts.some((p) => !p.trim())}
            onClick={() => { setResult(undefined); compare({ dataset, prompts }, setResult); }}>Run both prompts</LoadingButton>
          <Button isDisabled={busy} onClick={() => { setPrompts(defaultPrompts); setResult(undefined); }}>Reset prompts</Button>
          <Lozenge appearance="inprogress">Synthetic inputs</Lozenge>
          <Text>No external model calls</Text>
        </Inline>
      </Stack>
    </Box>
    {comparing && <SectionMessage appearance="information">Running both versions and grading each field…</SectionMessage>}
    {result && <Comparison result={result} dashboard={dashboard} onReview={onReview} busy={busy} />}
  </Stack>;
}
