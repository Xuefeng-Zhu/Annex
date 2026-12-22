import { makeInvoke } from '@forge/bridge';
import ForgeReconciler, { Badge, Box, Button, Heading, Inline, LoadingButton, SectionMessage,
  Modal, ModalBody, ModalHeader, ModalTitle, ModalTransition, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, User, xcss } from '@forge/react';
import { useEffect, useState } from 'react';
import type { UiResolvers } from '../index';
import { summarizeClaims } from './claim-summary';
import { ClaimsScreen } from './claims';
import { EvidenceTable, formatScore, Hash, IssueLink, points, QaStatus, RiskStatus,
  type Dashboard, type Review, type Run } from './evidence-table';
import { LivePlayground } from './live-playground';
import { ReportsScreen } from './reports';
import { RunReview, type ReviewAction } from './run-review';

const invoke = makeInvoke<UiResolvers>();
const panelStyle = xcss({ paddingBlockStart: 'space.200', width: '100%' });
const tabs = { live: 0, sample: 1, runs: 2, claims: 3, reports: 4, registry: 5 };
type Operation = 'dashboard' | 'load' | 'reset' | 'review' | 'compare' | 'retest' | ReviewAction;

function ProjectPage() {
  const [dashboard, setDashboard] = useState<Dashboard>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [operation, setOperation] = useState<Operation | null>('dashboard');
  const busy = operation !== null;
  const [selected, setSelected] = useState<Review>();
  const [confirmReset, setConfirmReset] = useState(false);
  const [tab, setTab] = useState<number>(tabs.live);

  async function perform(kind: Operation, action: () => Promise<void>) {
    setOperation(kind);
    setError('');
    setNotice('');
    setProblems([]);
    try {
      await action();
      return true;
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setOperation(null);
    }
  }

  function refresh() {
    void perform('dashboard', async () => {
      setDashboard(await invoke('dashboard'));
      setSelected(undefined);
    });
  }
  useEffect(refresh, []);

  function navigate(index: number) {
    setTab(index);
    setConfirmReset(false);
    setNotice('');
    setError('');
    setProblems([]);
  }

  function review({ agentId, runId }: Pick<Run, 'agentId' | 'runId'>) {
    setSelected(undefined);
    void perform('review', async () => {
      setSelected(await invoke('review', { agentId, runId }));
    });
  }

  async function record(action: ReviewAction, reason: string) {
    if (!selected) return false;
    const selection = { agentId: selected.agentId, runId: selected.runId };
    return perform(action, async () => {
      if (action === 'deviation') {
        const issue = await invoke('fileDeviation', selection);
        setNotice(`Deviation recorded on ${issue.key}.`);
        return;
      }
      const syncReview = (updated: Dashboard) => {
        setDashboard(updated);
        const current = [...updated.runs, ...(updated.sample?.runs ?? [])].find(
          (run) => run.agentId === selection.agentId && run.runId === selection.runId);
        setSelected(current ? { ...selected, ...current } : undefined);
        return current;
      };
      const updated = action === 'sign'
        ? await invoke('approve', { ...selection, reason })
        : await invoke('decideRelease', { ...selection, reason, choice: action }).catch(async (error) => {
          // The server can persist a claim hold while refusing approval. Keep the original error.
          await invoke('dashboard').then(syncReview).catch(() => undefined);
          throw error;
        });
      const current = syncReview(updated);
      setNotice(action === 'sign' ? 'Evidence review signed. Release remains a separate decision.'
        : `Release decision recorded. ${current?.decision.status ?? 'Refresh runs to see the current status.'}`);
    });
  }

  function closeReview() {
    if (busy) return;
    setSelected(undefined);
    setError('');
    setNotice('');
  }

  const sample = dashboard?.sample;
  const claims = sample ? summarizeClaims(sample) : undefined;
  const runs = [...(dashboard?.runs ?? []), ...(sample?.runs ?? []).slice().reverse()];
  const latest = new Map<string, Run>();
  for (const run of runs) {
    if (!latest.has(run.agentId)) latest.set(run.agentId, run);
  }

  const feedback = <>
    {error && <SectionMessage appearance="error">{error}</SectionMessage>}
    {notice && <SectionMessage appearance="information">{notice}</SectionMessage>}
  </>;
  return <Stack space="space.200">
    <Inline spread="space-between" alignBlock="center" shouldWrap>
      <Heading size="medium">Agent validation</Heading>
      <Button isDisabled={busy} onClick={refresh}>Refresh runs</Button>
    </Inline>
    {!selected && feedback}
    {problems.length > 0 && <SectionMessage appearance="warning">
      {problems.map((problem, index) => <Text key={index}>{problem}</Text>)}
    </SectionMessage>}
    {(operation === 'dashboard' || operation === 'review') && <Inline space="space.100" alignBlock="center">
      <Spinner size="small" /><Text>{operation === 'review' ? 'Opening run evidence' : 'Loading validation data'}</Text>
    </Inline>}
    {dashboard && <Tabs id="validation-tabs" selected={tab} onChange={navigate} shouldUnmountTabPanelOnChange={false}>
      <TabList>
        <Tab>Live Validation Playground</Tab>
        <Tab>GxP sample</Tab>
        <Tab>Runs</Tab>
        <Tab><Inline space="space.075" alignBlock="center">Claims{claims && claims.flagged > 0 && <Badge appearance="removed">{claims.flagged}</Badge>}</Inline></Tab>
        <Tab>Reports</Tab>
        <Tab>Agent registry</Tab>
      </TabList>
      <TabPanel><Box xcss={panelStyle}>
        <LivePlayground dashboard={dashboard} onReview={review} busy={busy} comparing={operation === 'compare'}
          compare={(request, onResult) => void perform('compare', async () => {
            const { dashboard, result } = await invoke('liveCompare', request);
            setDashboard(dashboard);
            setSelected(undefined);
            onResult(result);
          })} />
      </Box></TabPanel>
      <TabPanel><Box xcss={panelStyle}>
        <Stack space="space.200">
          <Heading size="small">40-case GxP sample</Heading>
          <Text>Loading creates up to 40 synthetic Jira work items. This replay uses preset outputs and simulated change history. v1 is a reference only. Use the playground to execute prompts.</Text>
          <Inline space="space.100" shouldWrap>
            <LoadingButton appearance={sample ? 'default' : 'primary'} isLoading={operation === 'load'}
              isDisabled={confirmReset || (busy && operation !== 'load')} onClick={() => void perform('load', async () => {
                const { dashboard, sample } = await invoke('loadSample');
                setDashboard(dashboard);
                setSelected(undefined);
                const total = Object.keys(sample.issueKeys).length;
                setNotice(`Created ${sample.created} Jira issues. ${sample.done} of ${total} are Done. ${sample.withoutDone} had no available Done transition.`);
                setProblems(sample.problems);
              })}>{sample ? 'Reload GxP sample' : 'Load GxP sample'}</LoadingButton>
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
                  setConfirmReset(false);
                  setNotice(`Deleted ${sample.deleted} sample issues.`);
                  setProblems(sample.problems);
                })}>Delete sample issues</LoadingButton>
                <Button isDisabled={busy} onClick={() => setConfirmReset(false)}>Cancel</Button>
              </Inline>
            </Stack>
          </SectionMessage>}
          {sample && claims && <>
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Heading size="medium">v2</Heading>
              <QaStatus decision={sample.runs[1].decision} />
              <RiskStatus risk={sample.runs[1].risk} />
              <Text>{sample.runs[1].signature ? 'Evidence signed' : 'Awaiting evidence review'}</Text>
            </Inline>
            <Text>{sample.comparison.regressions.length} regressions · {claims.verified} of {claims.total} claims verified · {claims.contradicted} contradicted · {claims.unverified} unverified</Text>
            <Inline space="space.100" shouldWrap>
              <Button appearance="primary" isDisabled={busy} onClick={() => review(sample.runs[1])}>Review v2</Button>
              <Button onClick={() => navigate(tabs.claims)}>Check claims</Button>
              {sample.runs[1].signature && <Button onClick={() => navigate(tabs.reports)}>Open reports</Button>}
            </Inline>
            <EvidenceTable label="Sample v1 versus v2 drift" columns={['Metric', 'v1 reference', 'v2', 'Change']}
              rows={[
                { key: 'pass', values: ['Cases passed', formatScore(sample.comparison.previous),
                  formatScore(sample.comparison.current), points(sample.comparison.deltaPercentagePoints)] },
                { key: 'risk', values: ['Risk', <RiskStatus risk={sample.runs[0].risk} />,
                  <RiskStatus risk={sample.runs[1].risk} />, '—'] },
                { key: 'cases', values: ['Case drift', 'Reference',
                  `${sample.comparison.regressions.length} regressions, ${sample.comparison.fixes.length} fixes`,
                  `${sample.comparison.fieldRegressions.length} cases with field regressions`] },
              ]} />
            <Heading size="small">Regressed cases</Heading>
            <EvidenceTable label="Regressed cases" columns={['Issue', 'Regressed fields']}
              rows={sample.comparison.fieldRegressions.map(({ caseId, fields }) => ({
                key: caseId, values: [<IssueLink issue={caseId} />, fields.join(', ')],
              }))} />
          </>}
        </Stack>
      </Box></TabPanel>
      <TabPanel><Box xcss={panelStyle}>
        <Stack space="space.200">
          <Heading size="small">Validation runs</Heading>
          <EvidenceTable label="Validation runs" columns={['Agent', 'Run', 'Pass rate', 'Risk', 'Release', 'Review']}
            empty="Compare prompts in the playground or load the GxP sample."
            rows={runs.map((run) => ({
              key: `${run.agentId}:${run.runId}`,
              values: [run.agentId, run.runId === sample?.runs[0]?.runId ? 'v1 reference'
                : run.runId === sample?.runs[1]?.runId ? 'v2 sample'
                : <Inline space="space.050" shouldWrap>
                    {run.agentId === 'annex-live' && <Text>{run.retestOf ? 'v3' : run.comparisonBasis === 'Playground reference' ? 'v2' : 'v1'}</Text>}
                    <Hash value={run.runId} />
                  </Inline>,
              formatScore(run.score), <RiskStatus risk={run.risk} />,
              <Stack space="space.050"><QaStatus decision={run.decision} />
                <Text>{run.signature ? 'Evidence signed' : 'Unsigned'}</Text></Stack>,
              <Button isDisabled={busy} onClick={() => review(run)}>Review run</Button>],
            }))} />
        </Stack>
      </Box></TabPanel>
      <TabPanel><Box xcss={panelStyle}><ClaimsScreen sample={sample ?? undefined} /></Box></TabPanel>
      <TabPanel><Box xcss={panelStyle}>{tab === tabs.reports && <ReportsScreen runs={runs} />}</Box></TabPanel>
      <TabPanel><Box xcss={panelStyle}>
        <EvidenceTable label="Agent registry" columns={['Agent', 'Owner', 'Current version', 'Release', 'Evidence']}
          empty="Execute a prompt, load the GxP sample or grade an external replay to register an agent."
          rows={[...latest.values()].map((run) => ({
            key: run.agentId, values: [run.agentId, <User accountId={run.owner} />, <Hash value={run.versionHash} />,
              <QaStatus decision={run.decision} />,
              <Button isDisabled={busy} onClick={() => review(run)}>Review latest</Button>],
          }))} />
      </Box></TabPanel>
    </Tabs>}
    <ModalTransition>
      {selected && dashboard && <Modal key={selected.runId} width="large" shouldScrollInViewport={false} onClose={closeReview}>
        <ModalHeader>
          <ModalTitle>{selected.retest ? 'Review v3' : 'Review run'} · {selected.decision.status}</ModalTitle>
          {/* Keep the first focusable control above the scrollable evidence on short screens. */}
          <Button isDisabled={busy} onClick={closeReview}>Close review</Button>
        </ModalHeader>
        <ModalBody>
          <Stack space="space.150">
            {feedback}
            <RunReview run={selected} onAction={record}
              dashboard={dashboard} onReview={review} retesting={operation === 'retest'}
              onRetest={(request, done) => void perform('retest', async () => {
                const { dashboard, result } = await invoke('retest', request);
                setDashboard(dashboard);
                done(result);
              })}
              busy={busy} pending={operation} onChatOpened={closeReview}
              onReports={() => { closeReview(); navigate(tabs.reports); }} />
          </Stack>
        </ModalBody>
      </Modal>}
    </ModalTransition>
  </Stack>;
}

ForgeReconciler.render(<ProjectPage />);
