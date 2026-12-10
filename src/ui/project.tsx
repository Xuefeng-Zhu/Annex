import { makeInvoke } from '@forge/bridge';
import ForgeReconciler, { Button, Heading, Inline, Label, SectionMessage, Spinner, Stack,
  Text, TextArea, Textfield } from '@forge/react';
import { useEffect, useState } from 'react';
import type { UiResolvers } from '../index';

const invoke = makeInvoke<UiResolvers>();
type Dashboard = Awaited<ReturnType<UiResolvers['dashboard']>>;
type Review = Awaited<ReturnType<UiResolvers['review']>>;
type Run = Dashboard['runs'][number];

function ProjectPage() {
  const [dashboard, setDashboard] = useState<Dashboard>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(true);
  const [selected, setSelected] = useState<Review>();
  const [reason, setReason] = useState('');
  const [space, setSpace] = useState('');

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
    void perform(async () => setDashboard(await invoke('dashboard')));
  }, []);

  function showRun(run: Run, demoBaseline = false) {
    return (
      <Stack key={run.runId} space="space.100">
        <Text>
          {run.agentId} · {run.score.passed}/{run.score.total} ({run.score.percent}%) · {run.risk} risk
          · {run.signature ? 'QA signed' : demoBaseline ? 'Demo baseline' : 'Awaiting QA approval'}
        </Text>
        {run.delta !== null && (
          <Text>{run.delta} percentage points · {run.regressions} regressions · {run.fixes} fixes</Text>
        )}
        {!demoBaseline && (
          <Inline>
            <Button isDisabled={busy} onClick={() => {
              setReason('');
              setSelected(undefined);
              void perform(async () => setSelected(await invoke('review', {
                agentId: run.agentId, runId: run.runId,
              })));
            }}>
              {run.signature ? 'Publish report' : 'Review sign-off'}
            </Button>
          </Inline>
        )}
      </Stack>
    );
  }

  return (
    <Stack space="space.300">
      <Heading size="large">Validated Agents</Heading>
      {error && <SectionMessage appearance="error">{error}</SectionMessage>}
      {notice && <SectionMessage appearance="success">{notice}</SectionMessage>}
      {busy && <Spinner />}
      {dashboard && (
        <>
          {dashboard.sample ? (
            <Stack space="space.200">
              <Heading size="medium">GxP sample</Heading>
              {dashboard.sample.runs.map((run, index) => showRun(run, index === 0))}
              <Heading size="small">Sample claim verification</Heading>
              {dashboard.sample.verification.map((item, index) => (
                <Text key={index}>
                  {'claimId' in item ? item.claimId : item.change.issueKey} · {item.field} · {item.status}
                </Text>
              ))}
            </Stack>
          ) : (
            <Inline>
              <Button appearance="primary" isDisabled={busy} onClick={() => {
                void perform(async () => setDashboard((await invoke('loadSample')).dashboard));
              }}>Load GxP sample</Button>
            </Inline>
          )}
          <Heading size="medium">Project validation runs</Heading>
          {dashboard.runs.length ? dashboard.runs.map((run) => showRun(run)) : <Text>No live runs recorded.</Text>}
        </>
      )}
      {selected && (
        <Stack space="space.100">
          <Heading size="small">{selected.signature ? 'Publish signed report' : 'QA sign-off'}</Heading>
          <Text>Run {selected.runId}</Text>
          {selected.failures.map(({ caseId, fields }) => (
            <Stack key={caseId} space="space.050">
              <Text>{caseId}</Text>
              {fields.map(({ field, expected, actual, evidence }) => (
                <Text key={field}>{field} · {evidence} · expected {expected} · observed {JSON.stringify(actual)}</Text>
              ))}
            </Stack>
          ))}
          {selected.signature ? (
            <>
              <Label labelFor="space-id">Confluence space ID (optional)</Label>
              <Textfield id="space-id" value={space} onChange={(event) => setSpace(event.target.value)} />
              <Inline>
                <Button appearance="primary" isDisabled={busy} onClick={() => {
                  void perform(async () => {
                    const page = await invoke('publish', {
                      agentId: selected.agentId, runId: selected.runId, spaceId: space.trim() || undefined,
                    });
                    setNotice(page.destination === 'confluence'
                      ? `Published Confluence page ${page.id}`
                      : `Stored the report and attached it to ${page.issueKey}`);
                  });
                }}>Publish</Button>
              </Inline>
            </>
          ) : (
            <>
              <Label labelFor="approval-reason">QA approval reason</Label>
              <TextArea id="approval-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
              <Inline>
                <Button appearance="primary" isDisabled={busy || !reason.trim()} onClick={() => {
                  void perform(async () => {
                    const updated = await invoke('approve', {
                      agentId: selected.agentId, runId: selected.runId, reason,
                    });
                    setDashboard(updated);
                    setSelected(undefined);
                    setNotice('QA signature recorded');
                  });
                }}>Sign run</Button>
              </Inline>
            </>
          )}
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(<ProjectPage />);
