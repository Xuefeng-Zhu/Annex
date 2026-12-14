import { makeInvoke } from '@forge/bridge';
import ForgeReconciler, { Badge, Box, Button, Heading, Inline, Label, List, ListItem, LoadingButton, Lozenge,
  ProgressBar, SectionMessage, SectionMessageAction, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, TextArea, User, xcss } from '@forge/react';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { UiResolvers } from '../index';
import { summarizeClaims } from './claim-summary';
import { ClaimsScreen } from './claims';
import { cardStyle, EvidenceTable, Hash, IssueLink, QaStatus, RiskStatus, showValue } from './evidence-table';
import { ReportsScreen } from './reports';

const invoke = makeInvoke<UiResolvers>();
type Dashboard = Awaited<ReturnType<UiResolvers['dashboard']>>;
type Review = Awaited<ReturnType<UiResolvers['review']>>;
type Run = Dashboard['runs'][number];

function isValidated(run: Run, flaggedClaims = 0) {
  return Boolean(run.signature && run.regressions === 0 && flaggedClaims === 0);
}

type Operation = 'dashboard' | 'load' | 'reset' | 'review' | 'sign' | 'deviation';

function formatScore(score: Run['score']) {
  return `${score.passed}/${score.total} (${score.percent}%)`;
}

const panelStyle = xcss({ paddingBlockStart: 'space.200', width: '100%' });

const kpiStyle = xcss({
  padding: 'space.200',
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  width: '100%',
  height: '100%',
});

function Kpi({ label, children }: { label: string; children: ReactNode }) {
  return <Box xcss={kpiStyle}>
    <Stack space="space.100">
      <Text>{label}</Text>
      {children}
    </Stack>
  </Box>;
}

function ProjectPage() {
  const [dashboard, setDashboard] = useState<Dashboard>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [operation, setOperation] = useState<Operation | null>('dashboard');
  const busy = operation !== null;
  const [reviewedSample, setReviewedSample] = useState<string>();
  const [publishedSample, setPublishedSample] = useState<string>();
  const [selected, setSelected] = useState<Review>();
  const [reason, setReason] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [tab, setTab] = useState(0);

  async function perform(kind: Operation, action: () => Promise<void>) {
    setOperation(kind);
    setError('');
    setNotice('');
    setProblems([]);
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setOperation(null);
    }
  }

  useEffect(() => {
    void perform('dashboard', async () => setDashboard(await invoke('dashboard')));
  }, []);

  function review(run: Run) {
    void perform('review', async () => {
      setSelected(await invoke('review', { agentId: run.agentId, runId: run.runId }));
      setReason('');
      if (run.runId === sample?.runs[1]?.runId) setReviewedSample(run.runId);
    });
  }

  const sample = dashboard?.sample;
  const liveRuns = dashboard?.runs ?? [];
  const runs = [...(sample?.runs ?? []), ...liveRuns];
  const latest = new Map<string, Run>();
  if (sample?.runs[1]) latest.set(sample.runs[1].agentId, sample.runs[1]);
  for (const run of liveRuns) {
    if (!latest.has(run.agentId)) latest.set(run.agentId, run);
  }

  const candidate = sample?.runs[1] ?? liveRuns[0];
  const baseline = sample?.runs[0];
  const claims = sample ? summarizeClaims(sample) : undefined;
  const validated = candidate && isValidated(candidate, claims?.flagged);
  const version = baseline ? 'v2' : 'this run';
  const sampleRunId = sample?.runs[1]?.runId;
  const sampleSigned = Boolean(sample?.runs[1]?.signature);

  useEffect(() => {
    if (!sampleRunId || !sampleSigned) return;
    let active = true;
    void invoke('reports').then((reports) => {
      if (active && reports.some(({ runId, attachmentId }) => runId === sampleRunId && attachmentId)) {
        setPublishedSample(sampleRunId);
      }
    }).catch(() => {
      // The Reports tab handles errors when loading publication records.
    });
    return () => { active = false; };
  }, [sampleRunId, sampleSigned]);

  const steps = [
    { text: 'Load the GxP sample', done: Boolean(sample) },
    { text: 'Review the v2 run', done: Boolean(sampleRunId && (reviewedSample === sampleRunId || sampleSigned)) },
    { text: 'Sign and publish the report', done: sampleSigned && publishedSample === sampleRunId },
  ];
  const guidedStart = !sample && runs.length === 0;

  function loadSample() {
    void perform('load', async () => {
      const { dashboard, sample } = await invoke('loadSample');
      setDashboard(dashboard);
      const total = Object.keys(sample.issueKeys).length;
      setNotice(`Created ${sample.created} Jira issues. ${sample.done} of ${total} are Done. ${sample.withoutDone} had no available Done transition.`);
      setProblems(sample.problems);
    });
  }

  const loadButton = <LoadingButton appearance={sample ? 'default' : 'primary'} isLoading={operation === 'load'}
    isDisabled={confirmReset || (busy && operation !== 'load')} onClick={loadSample}>{sample ? 'Reload GxP sample' : 'Load GxP sample'}</LoadingButton>;

  return <Stack space="space.200">
    <Text>Validation desk for AI agents in GxP-regulated Jira projects</Text>
    {candidate && <SectionMessage appearance={validated ? 'success' : 'error'}
      title={validated ? 'Validated' : `Do not release ${version}`}
      actions={<SectionMessageAction onClick={() => setTab(validated ? 3 : 1)}>
        {validated ? 'Open reports' : 'Review runs'}
      </SectionMessageAction>}>
      <Text>
        {candidate.regressions} {candidate.regressions === 1 ? 'regression' : 'regressions'}
        {claims ? ` · ${claims.flagged} of ${claims.total} claims failed verification` : ''}
        {` · QA signature ${candidate.signature ? 'recorded' : 'pending'}`}
      </Text>
    </SectionMessage>}
    {dashboard && <Inline space="space.150" grow="fill" alignBlock="stretch">
      <Kpi label="Pass rate">
        <Heading size="small">{baseline && candidate
          ? `v1 ${baseline.score.passed}/${baseline.score.total} → v2 ${candidate.score.passed}/${candidate.score.total}`
          : candidate ? formatScore(candidate.score) : 'No runs'}</Heading>
        {candidate && candidate.delta !== null && <Text>
          {candidate.delta > 0 ? '+' : ''}{candidate.delta} percentage points
        </Text>}
      </Kpi>
      <Kpi label="Risk">{candidate ? <>
        <Inline><RiskStatus risk={candidate.risk} /></Inline>
        <Text>{candidate.regressions} {candidate.regressions === 1 ? 'regression' : 'regressions'} vs baseline</Text>
      </> : <Text>Not assessed</Text>}</Kpi>
      <Kpi label="Claims verified">{claims ? <>
        <Heading size="small">{claims.verified} of {claims.total}</Heading>
        <Text>{claims.contradicted} contradicted · {claims.unverified} unverified</Text>
      </> : <Text>No claim summary</Text>}</Kpi>
      <Kpi label="QA status">{candidate ? <>
        <Inline><QaStatus signed={Boolean(candidate.signature)} /></Inline>
        <Text>{candidate.signature ? `Signed ${candidate.signature.signedAt.slice(0, 10)}` : 'Awaiting QA e-signature'}</Text>
      </> : <Text>No run to sign</Text>}</Kpi>
    </Inline>}
    {sample && <Inline space="space.100" alignBlock="center" shouldWrap>
      {steps.map(({ text, done }, index) => {
        const current = steps.findIndex((step) => !step.done);
        return <Inline key={text} space="space.100" alignBlock="center">
          {index > 0 && <Text>→</Text>}
          <Lozenge appearance={done ? 'success' : index === current ? 'inprogress' : 'default'}>
            {`${done ? '✓' : index + 1} ${text}`}
          </Lozenge>
        </Inline>;
      })}
    </Inline>}
    {dashboard && guidedStart && <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Heading size="small">Start here</Heading>
        <List type="ordered">
          {steps.map(({ text }) => <ListItem key={text}>{text}</ListItem>)}
        </List>
        <Inline>{loadButton}</Inline>
      </Stack>
    </Box>}
    {error && <SectionMessage appearance="error">{error}</SectionMessage>}
    {notice && <SectionMessage appearance="information">{notice}</SectionMessage>}
    {problems.length > 0 && <SectionMessage appearance="warning">
      {problems.map((problem, index) => <Text key={index}>{problem}</Text>)}
    </SectionMessage>}
    {operation === 'dashboard' && <Inline space="space.100" alignBlock="center">
      <Spinner size="small" /><Text>Loading validation data</Text>
    </Inline>}
    {dashboard && <Tabs id="validation-tabs" selected={tab} onChange={setTab}>
      <TabList>
        <Tab>Agent registry</Tab>
        <Tab>Runs</Tab>
        <Tab><Inline space="space.075" alignBlock="center">Claims{claims && claims.flagged > 0 && <Badge appearance="removed">{claims.flagged}</Badge>}</Inline></Tab>
        <Tab>Reports</Tab>
      </TabList>
      <TabPanel><Box xcss={panelStyle}>
        <Stack space="space.200">
          <Inline space="space.100" shouldWrap>
            {!guidedStart && loadButton}
            <Button isDisabled={busy || confirmReset} onClick={() => setConfirmReset(true)}>Reset sample</Button>
          </Inline>
          {confirmReset && <SectionMessage appearance="warning" title="Delete sample issues?">
            <Stack space="space.100">
              <Text>This deletes issues labeled va-sample in the current project.</Text>
              <Inline space="space.100">
                <LoadingButton appearance="danger" isLoading={operation === 'reset'} onClick={() => void perform('reset', async () => {
                  const { dashboard, sample } = await invoke('resetSample');
                  setDashboard(dashboard);
                  setSelected(undefined);
                  if (!dashboard.sample) {
                    setReviewedSample(undefined);
                    setPublishedSample(undefined);
                  }
                  setConfirmReset(false);
                  setNotice(`Deleted ${sample.deleted} sample issues.`);
                  setProblems(sample.problems);
                })}>Delete sample issues</LoadingButton>
                <Button isDisabled={busy} onClick={() => setConfirmReset(false)}>Cancel</Button>
              </Inline>
            </Stack>
          </SectionMessage>}
          <EvidenceTable label="Agent registry" columns={['Agent', 'Owner', 'Current version', 'Status']}
            empty="Load the GxP sample or submit a replay to register an agent."
            rows={[...latest.values()].map((run) => {
              const valid = isValidated(run, run.runId === sampleRunId ? claims?.flagged : 0);
              return {
                key: run.agentId, values: [run.agentId, <User accountId={run.owner} />, <Hash value={run.versionHash} />,
                  <Lozenge appearance={valid ? 'success' : 'default'}>{valid ? 'Validated' : 'Unvalidated'}</Lozenge>],
              };
            })} />
        </Stack>
      </Box></TabPanel>
      <TabPanel><Box xcss={panelStyle}>
        <Stack space="space.200">
          {sample && <>
            <Heading size="small">Sample replay drift</Heading>
            <EvidenceTable label="Sample v1 versus v2 drift"
              columns={['Metric', 'v1', 'v2', 'Change']}
              rows={[
                { key: 'pass', values: ['Cases passed',
                  `${sample.comparison.previous.passed}/${sample.comparison.previous.total} (${sample.comparison.previous.percent}%)`,
                  `${sample.comparison.current.passed}/${sample.comparison.current.total} (${sample.comparison.current.percent}%)`,
                  `${sample.comparison.deltaPercentagePoints} percentage points`] },
                { key: 'risk', values: ['Risk', sample.runs[0] && <RiskStatus risk={sample.runs[0].risk} />,
                  sample.runs[1] && <RiskStatus risk={sample.runs[1].risk} />, '—'] },
                { key: 'cases', values: ['Case drift', 'Baseline',
                  `${sample.comparison.regressions.length} regressions, ${sample.comparison.fixes.length} fixes`,
                  `${sample.comparison.fieldRegressions.length} cases regressed (listed below)`] },
              ]} />
            <Heading size="small">Regressed cases</Heading>
            <EvidenceTable label="Regressed cases" columns={['Issue', 'Regressed fields']}
              rows={sample.comparison.fieldRegressions.map(({ caseId, fields }) => ({
                key: caseId, values: [<IssueLink issue={caseId} />,
                  <Inline space="space.050" shouldWrap>{fields.map((field) => <Lozenge key={field} appearance="removed">{field}</Lozenge>)}</Inline>],
              }))} />
          </>}
          <Heading size="small">Validation runs</Heading>
          <EvidenceTable label="Validation runs" columns={['Agent', 'Run', 'Pass rate', 'Risk', 'QA', 'Review']}
            empty="No validation runs recorded."
            rows={runs.map((run) => ({
              key: run.runId,
              values: [run.agentId, run.runId === sample?.runs[0]?.runId ? 'v1'
                : run.runId === sample?.runs[1]?.runId ? 'v2' : <Hash value={run.runId} />,
              formatScore(run.score), <RiskStatus risk={run.risk} />,
              <QaStatus signed={Boolean(run.signature)} />,
              <Button appearance={run.runId === sample?.runs[1]?.runId && !run.signature ? 'primary' : 'default'}
                isDisabled={busy} onClick={() => review(run)}>Review run</Button>],
            }))} />
          {operation === 'review' && <Inline space="space.100" alignBlock="center">
            <Spinner size="small" /><Text>Loading run review</Text>
          </Inline>}
          {selected && <Box xcss={cardStyle}>
            <Stack space="space.150">
              <Heading size="medium">Run review</Heading>
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Text>{selected.agentId}</Text>
                <Hash value={selected.runId} />
                <RiskStatus risk={selected.risk} />
                <QaStatus signed={Boolean(selected.signature)} />
              </Inline>
              <Text>{formatScore(selected.score)} cases passed</Text>
              <ProgressBar ariaLabel="Case pass rate" value={selected.score.percent / 100} />
              {selected.delta !== null && <Text>
                {selected.regressions} regressions · {selected.fixes} fixes · {selected.delta} percentage points
              </Text>}
              <Heading size="small">Failing fields</Heading>
              <EvidenceTable empty="All fields passed." label="Failing fields" columns={['Issue', 'Field', 'Expected', 'Observed', 'Evidence']}
                rows={selected.failures.flatMap(({ caseId, fields }) => fields.map(({ field, expected, actual, evidence }) => ({
                  key: `${caseId}:${field}`, values: [<IssueLink issue={caseId} />, field, expected, showValue(actual), evidence],
                })))} />
              {selected.signature ? <Text>Signed by {selected.signature.accountId} on {selected.signature.signedAt}</Text> : <>
                <Label labelFor="approval-reason">QA approval reason</Label>
                <TextArea id="approval-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
              </>}
              <Inline space="space.100" shouldWrap>
                {selected.signature ? <Button onClick={() => setTab(3)}>Open reports</Button>
                  : <LoadingButton appearance="primary" isLoading={operation === 'sign'}
                    isDisabled={(busy && operation !== 'sign') || !reason.trim()} onClick={() => void perform('sign', async () => {
                    const selection = { agentId: selected.agentId, runId: selected.runId };
                    const updated = await invoke('approve', { ...selection, reason });
                    setDashboard(updated);
                    const signedRun = [...(updated.sample?.runs ?? []), ...updated.runs].find(({ agentId, runId }) =>
                      agentId === selection.agentId && runId === selection.runId);
                    setSelected(signedRun ? { ...selected, signature: signedRun.signature } : await invoke('review', selection));
                    setNotice('QA signature recorded.');
                  })}>Sign as QA reviewer</LoadingButton>}
                {selected.failures.length > 0 && <LoadingButton isLoading={operation === 'deviation'} isDisabled={busy && operation !== 'deviation'}
                  onClick={() => void perform('deviation', async () => {
                  const issue = await invoke('fileDeviation', { agentId: selected.agentId, runId: selected.runId });
                  setNotice(`Deviation recorded on ${issue.key}.`);
                })}>File deviation</LoadingButton>}
              </Inline>
            </Stack>
          </Box>}
        </Stack>
      </Box></TabPanel>
      <TabPanel><Box xcss={panelStyle}><ClaimsScreen sample={sample ?? undefined} /></Box></TabPanel>
      <TabPanel><Box xcss={panelStyle}>{tab === 3 && <ReportsScreen runs={runs} onPublished={(runId) => {
        if (runId === sampleRunId) setPublishedSample(runId);
      }} />}</Box></TabPanel>
    </Tabs>}
  </Stack>;
}

ForgeReconciler.render(<ProjectPage />);
