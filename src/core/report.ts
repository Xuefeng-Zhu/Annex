import { releaseDecision, type ComparisonBasis, type RetestEvidence, type ReleaseDecision } from './decision';
import { retestSummary } from './retest-summary';
import { signatureMatchesRun, type SignatureRecord } from './signature';
import type { RunComparison, ValidationRun } from './validation';
import type { AgentVersion } from './version';

export interface ReportData {
  agentName: string;
  version: AgentVersion;
  run: ValidationRun;
  comparison?: RunComparison;
  signature?: SignatureRecord;
  decision?: ReleaseDecision;
  comparisonBasis?: ComparisonBasis;
  synthetic?: boolean;
  retest?: RetestEvidence;
  owner?: string;
}

function xml(value: unknown): string {
  const serialized = typeof value === 'string' ? value : (JSON.stringify(value) ?? 'null');
  return Array.from(serialized, (character) => {
    const point = character.codePointAt(0)!;
    return (/^[\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD]$/.test(character) || point > 0xFFFF)
      ? character : '\uFFFD';
  }).join('').replace(/[&<>"']/g, (character) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!,
  );
}

export function renderReport(data: ReportData): string {
  const { agentName, version, run, comparison, signature, comparisonBasis } = data;
  const decision = data.decision ?? releaseDecision({ ...data, owner: data.owner ?? '' });
  if (version.hash !== run.versionHash) throw new Error('Report version does not match the run');
  if (comparison && comparison.currentVersion !== run.versionHash) {
    throw new Error('Report comparison does not match the run version');
  }
  if (signature && !signatureMatchesRun(signature, run)) throw new Error('Signature does not match the run');
  const trace = run.cases.flatMap(({ caseId, fields }) =>
    fields.map(({ field, expected, actual, passed, evidence }) => `<tr>
<td>${xml(caseId)}</td><td>${xml(field)}</td><td>${xml(expected)}</td><td>${xml(actual)}</td>
<td>${passed ? 'Pass' : 'Fail'}</td><td>${xml(evidence)}</td></tr>`),
  ).join('\n');
  const drift = comparison
    ? `<p>${xml(comparisonBasis ?? 'Comparison reference')} <code>${xml(comparison.previousVersion)}</code>.
${comparison.regressions.length} regressions and ${comparison.fixes.length} fixes
(${comparison.deltaPercentagePoints.toFixed(2)} percentage points).</p>
<p>Regressed cases: ${xml(comparison.regressions.map(({ caseId }) => caseId).join(', ') || 'None')}.</p>
<p>Fixed cases: ${xml(comparison.fixes.map(({ caseId }) => caseId).join(', ') || 'None')}.</p>`
    : '<p>No reference run was selected.</p>';
  const followUp = data.retest ? [
    '<h3>v3 verification on the frozen suite</h3>',
    `<p><strong>${xml(retestSummary(data.retest))}</strong></p>`,
    ...([['v1', data.retest.referenceRunId, data.retest.vsReference],
      ['v2', data.retest.candidateRunId, data.retest.vsCandidate]] as const).map(([name, id, change]) =>
      `<p>${name} <code>${xml(id)}</code> to v3. ${change.previous.passed}/${change.previous.total} to ${change.current.passed}/${change.current.total} passed. Fixed cases: ${xml(change.fixes.map(c => c.caseId).join(', ') || 'None')}. Regressions: ${xml(change.regressions.map(c => c.caseId).join(', ') || 'None')}.</p>`),
    `<p>Remaining failures: ${xml(run.cases.filter(c => !c.passed).map(c => c.caseId).join(', ') || 'None')}.</p>`,
  ].join('\n') : '';
  const { release, blockers, status } = decision;
  const disposition = release
    ? `<p>Administrator <code>${xml(release.accountId)}</code> recorded ${xml(release.choice)} at ${xml(release.signedAt)}.</p>
<p>Decision reason: ${xml(release.reason)}</p>
<p>Reviewed evidence hash <code>${xml(release.reviewHash)}</code></p>`
    : '<p>No administrator release decision recorded.</p>';
  const approval = signature
    ? `<p>Signer <code>${xml(signature.accountId)}</code>. ${xml(signature.meaning)}.
Signed at ${xml(signature.signedAt)}.</p><p>Reason: ${xml(signature.reason)}</p>
<p>Signed run hash <code>${xml(signature.runHash)}</code></p>`
    : '<p>QA signature pending.</p>';

  return `<h1>Validation report for ${xml(agentName)}</h1>
<p>Release status: <strong>${xml(status)}</strong>. ${status === 'Approved' ? 'Release approved.' : 'Release withheld.'}</p>
${blockers.length ? `<ul>${blockers.map((reason) => `<li>${xml(reason)}</li>`).join('')}</ul>` : ''}
${disposition}
<h2>IQ — Installation Qualification</h2>
<p>Configuration <code>${xml(version.hash)}</code> captured at ${xml(version.createdAt)}.</p>
<p>Instructions: ${xml(version.config.instructions)}</p>
<p>Model <code>${xml(version.config.model)}</code></p>
${version.config.model === 'fixture-triage' ? '<p>Synthetic fixture with preset outputs and simulated change history.</p>' : ''}
<p>Versioned knowledge: ${xml(version.config.knowledge)}</p>
<p>Actions: ${xml(version.config.actions.join(', '))}</p>
<p>Configuration diff: ${xml(version.diff)}</p>
<h2>OQ — Operational Qualification</h2>
<p>Run <code>${xml(run.id)}</code> executed at ${xml(run.createdAt)}.</p>
<p>${run.score.passed}/${run.score.total} cases passed (${run.score.percent.toFixed(2)}%).
Risk: ${xml(run.risk)}.</p>
${followUp}
${data.retest && comparisonBasis === 'Playground reference' ? '<p>v1 was a comparison reference. No approved baseline was used.</p>' : drift}
<h2>PQ — Performance Qualification</h2>
<p>${data.synthetic ? 'Synthetic playground suite' : 'Frozen suite'} <code>${xml(run.suiteHash)}</code></p>
<p>Signing the evidence records a review only. Release approval requires a separate decision.</p>
${approval}
<h3>Trace matrix</h3>
<table><tbody>
<tr><th>Source issue</th><th>Requirement</th><th>Expected</th><th>Actual</th><th>Result</th><th>Evidence</th></tr>
${trace}
</tbody></table>`;
}
