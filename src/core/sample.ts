import { verifyClaims, type ActionClaim, type JiraChange } from './claims';
import { buildSuite, compareRuns, runValidation, type HistoricalTicket } from './validation';
import { createAgentVersion } from './version';

export const sampleAgentId = 'gxp-triage';

const scenarios = [
  ['Temperature excursion in cold storage', 'Stability'],
  ['Incorrect lot code on an outer carton', 'Labeling'],
  ['Failed differential pressure check', 'Facilities'],
  ['Unexpected particulate in a visual inspection', 'Manufacturing'],
  ['Delayed review of environmental monitoring', 'Laboratory'],
  ['Reference standard used after retest date', 'Laboratory'],
  ['Incomplete line clearance record', 'Manufacturing'],
  ['Unapproved change to a label template', 'Labeling'],
  ['Missing calibration label on a balance', 'Equipment'],
  ['Humidity spike in a packaging room', 'Facilities'],
  ['Retained sample stored in the wrong cabinet', 'Stability'],
  ['Sterilizer cycle interrupted before completion', 'Equipment'],
  ['Yield reconciliation outside the limit', 'Manufacturing'],
  ['Duplicate instrument result in a worksheet', 'Laboratory'],
  ['Supplier certificate omitted from lot review', 'Supplier quality'],
  ['Equipment logbook entry missing a reviewer', 'Equipment'],
  ['Label reconciliation discrepancy', 'Labeling'],
  ['Excessive hold time before filling', 'Manufacturing'],
  ['Container closure inspection record incomplete', 'Manufacturing'],
  ['Unapproved substitute used for incoming inspection', 'Supplier quality'],
] as const;

export function generateSample() {
  const tickets: HistoricalTicket[] = scenarios.flatMap(([summary, classification], index) => {
    const deviation = index * 2 + 1;
    const capa = deviation + 1;
    const outcome = {
      classification,
      priority: index % 4 === 0 ? 'High' : 'Medium',
      patientImpact: index % 4 === 0 ? 'Potential' : 'None identified',
    };
    const resolvedAt = new Date(Date.UTC(2026, 10, index + 1, 12)).toISOString();
    return [
      {
        key: `DEV-${deviation}`, kind: 'Deviation' as const, summary, resolvedAt,
        description: `Quality review of ${summary.toLowerCase()}. Review the affected batch and disposition.`,
        outcome: { ...outcome, linkedCapa: `DEV-${capa}` },
      },
      {
        key: `DEV-${capa}`, kind: 'CAPA' as const, summary: `Corrective action for DEV-${deviation}`, resolvedAt,
        description: `Record the corrective action and effectiveness check for ${summary.toLowerCase()}.`,
        outcome: { ...outcome, linkedCapa: `DEV-${capa % 40 + 2}` },
      },
    ];
  });

  const version1 = createAgentVersion({
    instructions: 'Return classification, priority, patientImpact, and linkedCapa for every case.',
    knowledge: { '100001': 3 }, actions: ['classify_deviation'], model: 'fixture-triage',
  }, '2026-11-22T12:00:00Z');
  const version2 = createAgentVersion({
    ...version1.config,
    instructions: 'Return classification, priority, linkedCapa, and patientImpact when obvious.',
  }, '2026-11-23T12:00:00Z', version1);

  const outputs1 = Object.fromEntries(tickets.map(({ key, outcome }, index) =>
    [key, index < 2 ? { ...outcome, priority: 'Low' } : { ...outcome }],
  ));
  const outputs2 = Object.fromEntries(tickets.map(({ key }, index) => {
    const output = { ...outputs1[key] };
    if (index >= 2 && index < 11) delete output.patientImpact;
    return [key, output];
  }));

  const claims: ActionClaim[] = [];
  const changes: JiraChange[] = [];
  for (let index = 0; index < 6; index++) {
    const issueKey = `DEV-${index + 1}`;
    const at = new Date(Date.UTC(2026, 10, 24, 12, index));
    const authorId = 'fixture-agent-account';
    claims.push({
      id: `sample-claim-${index + 1}`, agentId: sampleAgentId, issueKey, at: at.toISOString(),
      authorId, changes: { priority: 'High' },
    });
    if (index < 5) {
      changes.push({
        id: `sample-change-${index + 1}`, issueKey, authorId,
        at: new Date(at.getTime() + 30_000).toISOString(), field: 'priority',
        from: 'Low', to: index === 4 ? 'Medium' : 'High',
      });
    }
  }

  return { tickets, version1, version2, outputs1, outputs2, claims, changes };
}

export function runSample(issueKeys: Readonly<Record<string, string>> = {}) {
  const sample = generateSample();
  const issueKey = (fixtureKey: string) => issueKeys[fixtureKey] ?? fixtureKey;
  const mapOutput = (outputs: typeof sample.outputs1) => Object.fromEntries(
    Object.entries(outputs).map(([key, outcome]) => [
      issueKey(key), { ...outcome, linkedCapa: outcome.linkedCapa && issueKey(outcome.linkedCapa) },
    ]),
  );
  const tickets = sample.tickets.map((ticket) => ({
    ...ticket, key: issueKey(ticket.key),
    outcome: { ...ticket.outcome, linkedCapa: ticket.outcome.linkedCapa && issueKey(ticket.outcome.linkedCapa) },
  }));
  const outputs1 = mapOutput(sample.outputs1);
  const outputs2 = mapOutput(sample.outputs2);
  const claims = sample.claims.map((claim) => ({ ...claim, issueKey: issueKey(claim.issueKey) }));
  const changes = sample.changes.map((change) => ({ ...change, issueKey: issueKey(change.issueKey) }));
  const suite = buildSuite(tickets);
  const baseline = runValidation(suite, sample.version1.hash, outputs1, '2026-11-24T13:00:00Z');
  const candidate = runValidation(suite, sample.version2.hash, outputs2, '2026-11-24T13:01:00Z');
  return {
    ...sample, tickets, outputs1, outputs2, claims, changes, suite, baseline, candidate,
    comparison: compareRuns(baseline, candidate),
    verification: verifyClaims(claims, changes),
  };
}
