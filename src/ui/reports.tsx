import { makeInvoke } from '@forge/bridge';
import { Box, Button, EmptyState, Heading, Inline, Label, Lozenge, SectionMessage, Spinner, Stack, Strong, Text, Textfield } from '@forge/react';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import type { UiResolvers } from '../index';
import { cardStyle, EvidenceTable, formatScore, Hash, IssueLink, points, QaStatus, RiskStatus, showValue } from './evidence-table';
import { RetestTrace } from './retest';

const invoke = makeInvoke<UiResolvers>();
type Dashboard = Awaited<ReturnType<UiResolvers['dashboard']>>;
type StoredReport = Awaited<ReturnType<UiResolvers['report']>>;
type Reports = Awaited<ReturnType<UiResolvers['reports']>>;
type Selection = Parameters<UiResolvers['report']>[0];

function ReportSection({ title, children }: { title: string; children: ReactNode }) {
  return <Box xcss={cardStyle}>
    <Stack space="space.100">
      <Heading size="small">{title}</Heading>
      {children}
    </Stack>
  </Box>;
}

function ReportField({ label, children }: { label: string; children: ReactNode }) {
  return <Inline space="space.100" alignBlock="center" shouldWrap>
    <Text><Strong>{label}</Strong></Text>
    {typeof children === 'string' ? <Text>{children}</Text> : children}
  </Inline>;
}

function Report({ report }: { report: StoredReport }) {
  const { agentName, run, version, comparison, comparisonBasis, signature, decision } = report.evidence;
  return <Stack space="space.150">
    <Heading size="medium">Validation report for {agentName}</Heading>
    {agentName === 'annex-live' && <Text>Live inference on synthetic playground cases.</Text>}
    {agentName === 'gxp-triage' && <Text>Synthetic GxP sample with preset outputs and simulated change history.</Text>}
    {!report.attachmentId && <SectionMessage appearance="warning">The latest decision needs a new Jira attachment.</SectionMessage>}
    {report.issueKey && <ReportField label="Change Control"><IssueLink issue={report.issueKey} /></ReportField>}
    <ReportSection title="Release decision">
      {decision ? <>
        <QaStatus decision={decision} />
        {decision.blockers.map((reason) => <Text key={reason}>{reason}</Text>)}
        {decision.release && <>
          <ReportField label="Decision by">{decision.release.accountId}</ReportField>
          <ReportField label="Decision time">{decision.release.signedAt}</ReportField>
          <ReportField label="Reason">{decision.release.reason}</ReportField>
        </>}
      </> : <Text>Legacy record. No release authorization recorded.</Text>}
    </ReportSection>
    <ReportSection title="IQ · Installation Qualification">
      <ReportField label="Configuration hash"><Hash value={version.hash} /></ReportField>
      <ReportField label="Captured">{version.createdAt}</ReportField>
      <ReportField label="Instructions">{version.config.instructions}</ReportField>
      <ReportField label="Model">{version.config.model}</ReportField>
      <ReportField label="Actions">{version.config.actions.join(', ') || 'None'}</ReportField>
      <ReportField label="Versioned knowledge">{showValue(version.config.knowledge)}</ReportField>
      <ReportField label="Configuration diff">{showValue(version.diff)}</ReportField>
    </ReportSection>
    <ReportSection title="OQ · Operational Qualification">
      <ReportField label="Run"><Hash value={run.id} /></ReportField>
      <ReportField label="Executed">{run.createdAt}</ReportField>
      <ReportField label="Cases passed">{formatScore(run.score)}</ReportField>
      <ReportField label="Risk"><RiskStatus risk={run.risk} /></ReportField>
      {comparison && (!report.evidence.retest || comparisonBasis === 'Approved baseline') && <>
        <ReportField label={comparisonBasis ?? 'Comparison version'}><Hash value={comparison.previousVersion} /></ReportField>
        <ReportField label="Change">
          {`${comparison.regressions.length} regressions · ${comparison.fixes.length} fixes · ${points(comparison.deltaPercentagePoints)}`}
        </ReportField>
        <ReportField label="Regressed cases">{comparison.regressions.map(({ caseId }) => caseId).join(', ') || 'None'}</ReportField>
        <ReportField label="Fixed cases">{comparison.fixes.map(({ caseId }) => caseId).join(', ') || 'None'}</ReportField>
      </>}
    </ReportSection>
    {report.evidence.retest && <RetestTrace evidence={report.evidence.retest}
      remaining={run.cases.filter(c => !c.passed).map(c => c.caseId)} />}
    <ReportSection title="PQ · Performance Qualification">
      <ReportField label="Frozen suite"><Hash value={run.suiteHash} /></ReportField>
      <Heading size="small">Trace matrix</Heading>
      <EvidenceTable label="Trace matrix" columns={['Issue', 'Requirement', 'Expected', 'Actual', 'Result', 'Evidence']}
        rows={run.cases.flatMap(({ caseId, fields }) => fields.map(({ field, expected, actual, passed, evidence }) => ({
          key: `${caseId}:${field}`, values: [<IssueLink issue={caseId} agentId={agentName} />, field, expected, showValue(actual),
            <Lozenge appearance={passed ? 'success' : 'removed'}>{passed ? 'Pass' : 'Fail'}</Lozenge>, evidence],
        })))} />
    </ReportSection>
    <ReportSection title="Evidence review">
      {signature && <>
        <ReportField label="Reviewer">{signature.accountId}</ReportField>
        <ReportField label="Signed on">{signature.signedAt}</ReportField>
        <ReportField label="Meaning">{signature.meaning}</ReportField>
        <ReportField label="Reason">{signature.reason}</ReportField>
        <ReportField label="Signed run hash"><Hash value={signature.runHash} /></ReportField>
      </>}
    </ReportSection>
  </Stack>;
}

export function ReportsScreen({ runs }: { runs: Dashboard['runs'] }) {
  const [reports, setReports] = useState<Reports>([]);
  const [selected, setSelected] = useState<StoredReport>();
  const [confluence, setConfluence] = useState(false);
  const [confluenceError, setConfluenceError] = useState('');
  const [space, setSpace] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function perform(operation: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await operation();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void perform(async () => setReports(await invoke('reports')));
    void invoke('confluence').then(setConfluence).catch(() =>
      setConfluenceError('Confluence availability could not be checked. Jira publication is available.'));
  }, []);

  function openReport(selection: Selection) {
    void perform(async () => setSelected(await invoke('report', selection)));
  }

  function publish(selection: Selection, spaceId?: string) {
    void perform(async () => {
      try {
        const result = await invoke('publish', { ...selection, spaceId });
        if (result.destination === 'jira') {
          setSelected(await invoke('report', selection));
          setNotice(`Stored the report and attached it to ${result.issueKey}.`);
        } else {
          setNotice(`Published Confluence page ${result.id}.`);
        }
      } finally {
        setReports(await invoke('reports'));
      }
    });
  }

  return <Stack space="space.200">
    {error && <SectionMessage appearance="error">{error}</SectionMessage>}
    {notice && <SectionMessage appearance="success">{notice}</SectionMessage>}
    {confluenceError && <SectionMessage appearance="warning">{confluenceError}</SectionMessage>}
    {busy && <Inline space="space.100" alignBlock="center">
      <Spinner size="small" /><Text>Working on reports</Text>
    </Inline>}
    {confluence && <>
      <Label labelFor="space-id">Confluence space ID</Label>
      <Textfield id="space-id" value={space} onChange={(event) => setSpace(event.target.value)} />
    </>}
    {!runs.some(({ signature }) => signature) && reports.length === 0 ? <Box xcss={cardStyle}>
      <EmptyState header="No signed runs yet" width="wide"
        description="Review a run and sign its evidence in Runs. A report can document a blocked release." />
    </Box> : <>
    <Heading size="small">Signed evidence</Heading>
    <Text>Saving a report records the current decision. A signature alone grants no release authority.</Text>
    <EvidenceTable label="Signed runs ready to publish" columns={['Agent', 'Run', 'Release', 'Publish']}
      empty="Sign a validation run in Runs to publish its report."
      rows={runs.flatMap(({ agentId, runId, signature, decision }) => signature ? [{
        key: `${agentId}:${runId}`, values: [agentId, <Hash value={runId} />, <Stack space="space.050"><QaStatus decision={decision} /><Text>Reviewed {signature.signedAt}</Text></Stack>,
          <Inline space="space.100" shouldWrap>
            <Button isDisabled={busy} onClick={() => publish({ agentId, runId })}>Save to Jira</Button>
            {confluence && <Button isDisabled={busy || !space.trim()}
              onClick={() => publish({ agentId, runId }, space.trim())}>Publish to Confluence</Button>}
          </Inline>],
      }] : [])} />
      {reports.length > 0 && <>
    <Heading size="small">Stored Jira reports</Heading>
    <EvidenceTable label="Stored Jira validation reports" columns={['Agent', 'Run', 'Change Control', 'Report']}
      empty="No reports stored in this project."
      rows={reports.map(({ agentId, runId, issueKey, attachmentId }) => ({
        key: `${agentId}:${runId}`, values: [agentId, <Hash value={runId} />, issueKey ? <IssueLink issue={issueKey} /> : <Lozenge appearance="moved">Attachment pending</Lozenge>,
          <Inline space="space.100" shouldWrap>
            <Button isDisabled={busy} onClick={() => openReport({ agentId, runId })}>View report</Button>
            {!attachmentId && <Button isDisabled={busy} onClick={() => publish({ agentId, runId })}>Attach current report</Button>}
          </Inline>],
      }))} />
      </>}
    </>}
    {selected && <Report report={selected} />}
  </Stack>;
}
