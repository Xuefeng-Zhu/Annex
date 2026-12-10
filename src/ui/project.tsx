import { makeInvoke } from '@forge/bridge';
import ForgeReconciler, { Button, Heading, Inline, Label, SectionMessage, Spinner, Stack, Tab,
  TabList, TabPanel, Tabs, Text, TextArea } from '@forge/react';
import { useEffect, useState } from 'react';
import type { UiResolvers } from '../index';
import { ClaimsScreen } from './claims';
import { EvidenceTable, IssueLink, showValue } from './evidence-table';
import { ReportsScreen } from './reports';

const invoke = makeInvoke<UiResolvers>();
type Dashboard = Awaited<ReturnType<UiResolvers['dashboard']>>;
type Review = Awaited<ReturnType<UiResolvers['review']>>;
type Run = Dashboard['runs'][number];

function ProjectPage() {
  const [dashboard, setDashboard] = useState<Dashboard>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const [selected, setSelected] = useState<Review>();
  const [reason, setReason] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [tab, setTab] = useState(0);

  async function perform(operation: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    setProblems([]);
    try {
      await operation();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void perform(async () => setDashboard(await invoke('dashboard')));
  }, []);

  function review(run: Run) {
    setReason('');
    setSelected(undefined);
    void perform(async () => setSelected(await invoke('review', { agentId: run.agentId, runId: run.runId })));
  }

  const sample = dashboard?.sample;
  const liveRuns = dashboard?.runs ?? [];
  const runs = [...(sample?.runs ?? []), ...liveRuns];
  const latest = new Map<string, Run>();
  if (sample?.runs[1]) latest.set(sample.runs[1].agentId, sample.runs[1]);
  for (const run of liveRuns) {
    if (!latest.has(run.agentId)) latest.set(run.agentId, run);
  }

  return <Stack space="space.200">
    <Heading size="large">Validated Agents</Heading>
    {error && <SectionMessage appearance="error">{error}</SectionMessage>}
    {notice && <SectionMessage appearance="information">{notice}</SectionMessage>}
    {problems.length > 0 && <SectionMessage appearance="warning">
      {problems.map((problem, index) => <Text key={index}>{problem}</Text>)}
    </SectionMessage>}
    {busy && <Spinner />}
    {dashboard && <Tabs id="validation-tabs" selected={tab} onChange={setTab}>
      <TabList>
        <Tab>Agent registry</Tab>
        <Tab>Runs</Tab>
        <Tab>Claims verification</Tab>
        <Tab>Validation Reports</Tab>
      </TabList>
      <TabPanel>
        <Stack space="space.200">
          <Inline space="space.100" shouldWrap>
            <Button appearance="primary" isDisabled={busy || confirmReset} onClick={() => void perform(async () => {
              const { dashboard, sample } = await invoke('loadSample');
              setDashboard(dashboard);
              const total = Object.keys(sample.issueKeys).length;
              setNotice(`Created ${sample.created} Jira issues. ${sample.done} of ${total} are Done. ${sample.withoutDone} had no available Done transition.`);
              setProblems(sample.problems);
            })}>Load GxP sample</Button>
            <Button isDisabled={busy || confirmReset} onClick={() => setConfirmReset(true)}>Reset sample</Button>
          </Inline>
          {confirmReset && <SectionMessage appearance="warning" title="Delete sample issues?">
            <Stack space="space.100">
              <Text>This deletes issues labeled va-sample in the current project.</Text>
              <Inline space="space.100">
                <Button appearance="danger" isDisabled={busy} onClick={() => void perform(async () => {
                  const { dashboard, sample } = await invoke('resetSample');
                  setDashboard(dashboard);
                  setSelected(undefined);
                  setConfirmReset(false);
                  setNotice(`Deleted ${sample.deleted} sample issues.`);
                  setProblems(sample.problems);
                })}>Delete sample issues</Button>
                <Button isDisabled={busy} onClick={() => setConfirmReset(false)}>Cancel</Button>
              </Inline>
            </Stack>
          </SectionMessage>}
          <EvidenceTable label="Agent registry" columns={['Agent', 'Owner', 'Current version', 'Status']}
            empty="Load the GxP sample or submit a replay to register an agent."
            rows={[...latest.values()].map(({ agentId, owner, versionHash, signature }) => ({
              key: agentId, values: [agentId, owner, versionHash.slice(0, 12), signature ? 'Validated' : 'Unvalidated'],
            }))} />
        </Stack>
      </TabPanel>
      <TabPanel>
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
                { key: 'risk', values: ['Risk', sample.runs[0]?.risk, sample.runs[1]?.risk, '—'] },
                { key: 'cases', values: ['Case drift', 'Baseline',
                  `${sample.comparison.regressions.length} regressions, ${sample.comparison.fixes.length} fixes`,
                  sample.comparison.fieldRegressions.map(({ caseId, fields }) => `${caseId} (${fields.join(', ')})`).join(', ')] },
              ]} />
          </>}
          <EvidenceTable label="Validation runs" columns={['Agent', 'Run', 'Pass rate', 'Risk', 'QA', 'Review']}
            empty="No validation runs recorded."
            rows={runs.map((run) => ({
              key: run.runId,
              values: [run.agentId, run.runId === sample?.runs[0]?.runId ? 'v1'
                : run.runId === sample?.runs[1]?.runId ? 'v2' : run.runId.slice(0, 12),
              `${run.score.passed}/${run.score.total} (${run.score.percent}%)`, run.risk,
              run.signature ? 'Signed' : 'Pending',
              <Button isDisabled={busy} onClick={() => review(run)}>Review</Button>],
            }))} />
          {selected && <Stack space="space.150">
            <Heading size="small">Run review</Heading>
            <Text>Run {selected.runId}</Text>
            {selected.delta !== null && <Text>
              {selected.regressions} regressions · {selected.fixes} fixes · {selected.delta} percentage points
            </Text>}
            <EvidenceTable label="Failing fields" columns={['Issue', 'Field', 'Expected', 'Observed', 'Evidence']}
              rows={selected.failures.flatMap(({ caseId, fields }) => fields.map(({ field, expected, actual, evidence }) => ({
                key: `${caseId}:${field}`, values: [<IssueLink issue={caseId} />, field, expected, showValue(actual), evidence],
              })))} />
            {selected.signature ? <Text>Signed by {selected.signature.accountId} on {selected.signature.signedAt}</Text> : <>
              <Label labelFor="approval-reason">QA approval reason</Label>
              <TextArea id="approval-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
            </>}
            <Inline space="space.100" shouldWrap>
              {selected.signature ? <Button onClick={() => setTab(3)}>Open Validation Reports</Button>
                : <Button appearance="primary" isDisabled={busy || !reason.trim()} onClick={() => void perform(async () => {
                  const selection = { agentId: selected.agentId, runId: selected.runId };
                  setDashboard(await invoke('approve', { ...selection, reason }));
                  setSelected(await invoke('review', selection));
                  setNotice('QA signature recorded.');
                })}>Sign run</Button>}
              {selected.failures.length > 0 && <Button isDisabled={busy} onClick={() => void perform(async () => {
                const issue = await invoke('fileDeviation', { agentId: selected.agentId, runId: selected.runId });
                setNotice(`Deviation recorded on ${issue.key}.`);
              })}>File deviation</Button>}
            </Inline>
          </Stack>}
        </Stack>
      </TabPanel>
      <TabPanel><ClaimsScreen sample={sample ?? undefined} /></TabPanel>
      <TabPanel>{tab === 3 && <ReportsScreen runs={runs} />}</TabPanel>
    </Tabs>}
  </Stack>;
}

ForgeReconciler.render(<ProjectPage />);
