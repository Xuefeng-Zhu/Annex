import { makeInvoke } from '@forge/bridge';
import { Button, Heading, Inline, Label, SectionMessage, Spinner, Stack, Text, Textfield } from '@forge/react';
import { useEffect, useState } from 'react';
import type { UiResolvers } from '../index';
import { EvidenceTable, IssueLink, showValue } from './evidence-table';

const invoke = makeInvoke<UiResolvers>();
type Dashboard = Awaited<ReturnType<UiResolvers['dashboard']>>;
type StoredReport = Awaited<ReturnType<UiResolvers['report']>>;
type Reports = Awaited<ReturnType<UiResolvers['reports']>>;
type Selection = Parameters<UiResolvers['report']>[0];

function Report({ report }: { report: StoredReport }) {
  const { agentName, run, version, comparison, signature } = report.evidence;
  return <Stack space="space.150">
    <Heading size="medium">Validation report for {agentName}</Heading>
    {report.issueKey && <Inline space="space.100"><Text>Change Control</Text><IssueLink issue={report.issueKey} /></Inline>}
    <Heading size="small">IQ · Installation Qualification</Heading>
    <Text>Configuration {version.hash} captured {version.createdAt}</Text>
    <Text>Model {version.config.model} · Actions {version.config.actions.join(', ') || 'None'}</Text>
    <Text>Versioned knowledge {showValue(version.config.knowledge)}</Text>
    <Text>Configuration diff {showValue(version.diff)}</Text>
    <Heading size="small">OQ · Operational Qualification</Heading>
    <Text>Run {run.id} executed {run.createdAt}</Text>
    <Text>{run.score.passed}/{run.score.total} cases passed ({run.score.percent}%) · {run.risk} risk</Text>
    {comparison && <>
      <Text>Baseline {comparison.previousVersion}</Text>
      <Text>{comparison.regressions.length} regressions · {comparison.fixes.length} fixes · {comparison.deltaPercentagePoints} percentage points</Text>
      <Text>Regressed cases {comparison.regressions.map(({ caseId }) => caseId).join(', ') || 'None'}</Text>
      <Text>Fixed cases {comparison.fixes.map(({ caseId }) => caseId).join(', ') || 'None'}</Text>
    </>}
    <Heading size="small">PQ · Performance Qualification</Heading>
    <Text>Resolved-ticket suite {run.suiteHash}</Text>
    {signature && <>
      <Text>Signed by {signature.accountId} on {signature.signedAt} · {signature.meaning}</Text>
      <Text>Reason {signature.reason}</Text>
      <Text>Signed run hash {signature.runHash}</Text>
    </>}
    <Heading size="small">Trace matrix</Heading>
    <EvidenceTable label="Trace matrix" columns={['Issue', 'Requirement', 'Expected', 'Actual', 'Result', 'Evidence']}
      rows={run.cases.flatMap(({ caseId, fields }) => fields.map(({ field, expected, actual, passed, evidence }) => ({
        key: `${caseId}:${field}`, values: [<IssueLink issue={caseId} />, field, expected, showValue(actual),
          passed ? 'Pass' : 'Fail', evidence],
      })))} />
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
    setSelected(undefined);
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
    {busy && <Spinner />}
    {confluence && <>
      <Label labelFor="space-id">Confluence space ID</Label>
      <Textfield id="space-id" value={space} onChange={(event) => setSpace(event.target.value)} />
    </>}
    <Heading size="small">Signed runs</Heading>
    <EvidenceTable label="Signed runs ready to publish" columns={['Agent', 'Run', 'QA signed', 'Publish']}
      empty="Sign a validation run in Runs to publish its report."
      rows={runs.flatMap(({ agentId, runId, signature }) => signature ? [{
        key: runId, values: [agentId, runId.slice(0, 12), signature.signedAt,
          <Inline space="space.100" shouldWrap>
            <Button isDisabled={busy} onClick={() => publish({ agentId, runId })}>Save to Jira</Button>
            {confluence && <Button isDisabled={busy || !space.trim()}
              onClick={() => publish({ agentId, runId }, space.trim())}>Publish to Confluence</Button>}
          </Inline>],
      }] : [])} />
    <Heading size="small">Stored Jira reports</Heading>
    <EvidenceTable label="Stored Jira validation reports" columns={['Agent', 'Run', 'Change Control', 'Report']}
      empty="No reports stored in this project."
      rows={reports.map(({ agentId, runId, issueKey, attachmentId }) => ({
        key: runId, values: [agentId, runId.slice(0, 12), issueKey ? <IssueLink issue={issueKey} /> : 'Attachment pending',
          <Inline space="space.100" shouldWrap>
            <Button isDisabled={busy} onClick={() => openReport({ agentId, runId })}>View report</Button>
            {!attachmentId && <Button isDisabled={busy} onClick={() => publish({ agentId, runId })}>Retry attachment</Button>}
          </Inline>],
      }))} />
    {selected && <Report report={selected} />}
  </Stack>;
}
