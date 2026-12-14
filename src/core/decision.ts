import { signatureMatchesRun, type SignatureRecord } from './signature';
import type { RunComparison, ValidationRun } from './validation';
import { sha256 } from './version';

export type ReleaseChoice = 'Approved' | 'Rejected';
export type ReleaseStatus = 'Pending Review' | 'Changes Required' | ReleaseChoice;
export type ComparisonBasis = 'Approved baseline' | 'Fixture reference' | 'Playground reference';

export interface ReleaseRecord extends SignatureRecord {
  choice: ReleaseChoice;
  reviewHash: string;
}

export interface ReleaseDecision {
  status: ReleaseStatus;
  blockers: string[];
  unresolvedClaims: number;
  release: ReleaseRecord | null;
}

export interface RetestEvidence {
  referenceRunId: string;
  candidateRunId: string;
  vsReference: RunComparison;
  vsCandidate: RunComparison;
}

export interface DecisionInput {
  retest?: RetestEvidence;
  referenceRunId?: string;
  run: ValidationRun;
  owner: string;
  comparison?: RunComparison;
  unresolvedClaims?: number;
  signature?: SignatureRecord;
  release?: ReleaseRecord;
}

// Bind the decision to both the graded run and the evidence used to release it.
export function reviewHash({ run, owner, comparison, unresolvedClaims, signature, referenceRunId, retest }: DecisionInput) {
  return sha256({ runId: run.id, owner, comparison, unresolvedClaims, signature, referenceRunId, retest });
}

export function releaseDecision(input: DecisionInput): ReleaseDecision {
  const { run, comparison, unresolvedClaims, signature, release, owner } = input;
  const blockers: string[] = [];
  const failed = run.cases.filter((result) => !result.passed || result.fields.some((f) => !f.passed)).length;
  if (!run.score.total || run.cases.length !== run.score.total || run.score.passed !== run.score.total - failed) {
    blockers.push('Incomplete or inconsistent validation evidence.');
  }
  if (failed) blockers.push(`${failed} failing case(s).`);
  if (comparison?.regressions.length || comparison?.fieldRegressions.length) {
    blockers.push(`${comparison.regressions.length} case regression(s), ${comparison.fieldRegressions.length} case(s) with field regressions.`);
  }
  if (unresolvedClaims === undefined || !Number.isSafeInteger(unresolvedClaims) || unresolvedClaims < 0) {
    blockers.push('Claim checks unavailable. Run a new validation.');
  } else if (unresolvedClaims) {
    blockers.push(`${unresolvedClaims} unresolved claim or change exception(s).`);
  }
  if (signature && !signatureMatchesRun(signature, run)) blockers.push('Evidence signature does not match this run.');
  let status: ReleaseStatus = 'Pending Review';
  if (release) {
    if (!signature || !signatureMatchesRun(release, run) || release.reviewHash !== reviewHash(input)
      || !release.accountId.trim() || release.signedAt < signature.signedAt
      || (release.choice !== 'Approved' && release.choice !== 'Rejected')) {
      blockers.push('Invalid release decision. Run a new validation.');
    } else if (release.choice === 'Rejected') {
      status = 'Rejected';
    } else if (!owner || owner === release.accountId) {
      blockers.push('Approval requires an administrator independent of the run owner.');
    } else {
      status = 'Approved';
    }
  }
  if (status !== 'Rejected' && blockers.length) status = 'Changes Required';
  return { status, blockers, release: release ?? null, unresolvedClaims: unresolvedClaims ?? 0 };
}
