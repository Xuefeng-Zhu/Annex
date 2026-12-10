import { sortKeys } from './version';

export type ChangeValue = string | null;

export interface ActionClaim {
  id: string;
  agentId: string;
  authorId: string;
  issueKey: string;
  at: string;
  changes: Record<string, ChangeValue>;
}

export interface JiraChange {
  id: string;
  authorId: string;
  issueKey: string;
  at: string;
  field: string;
  from: ChangeValue;
  to: ChangeValue;
}

export type Verification =
  | { status: 'matched' | 'mismatch'; claimId: string; field: string; expected: ChangeValue; change: JiraChange }
  | { status: 'missing'; claimId: string; field: string; expected: ChangeValue }
  | { status: 'unclaimed-change'; field: string; change: JiraChange };

export const claimToleranceMs = 2 * 60_000;

function time(at: string): number {
  const timestamp = Date.parse(at);
  if (!Number.isFinite(timestamp)) throw new Error(`Invalid evidence timestamp: ${at}`);
  return timestamp;
}

function sortedEvidence<T extends { at: string; id: string }>(records: readonly T[]) {
  const ids = new Set<string>();
  return records.map((record) => {
    if (ids.has(record.id)) throw new Error(`Duplicate evidence ID: ${record.id}`);
    ids.add(record.id);
    return { record, timestamp: time(record.at) };
  }).sort((a, b) => a.timestamp - b.timestamp || sortKeys(a.record.id, b.record.id));
}

export function verifyClaims(
  claims: readonly ActionClaim[],
  changes: readonly JiraChange[],
  toleranceMs = claimToleranceMs,
): Verification[] {
  if (!Number.isFinite(toleranceMs) || toleranceMs < 0) {
    throw new Error('Claim tolerance must be a non-negative number of milliseconds');
  }

  const windows = sortedEvidence(claims);
  const candidates = sortedEvidence(changes);
  const assertions = windows.flatMap(({ record: claim, timestamp }) =>
    Object.keys(claim.changes).sort(sortKeys).map((field) => ({
      claim, timestamp, field, expected: claim.changes[field],
    })),
  );
  const usedChanges = new Set<string>();
  const results: (Verification | undefined)[] = assertions.map(() => undefined);

  // Assign exact matches first so a conflicting claim cannot take another claim's evidence.
  for (const status of ['matched', 'mismatch'] as const) {
    assertions.forEach(({ claim, timestamp, field, expected }, index) => {
      if (results[index]) return;
      const candidate = candidates.find(({ record, timestamp: changedAt }) =>
        !usedChanges.has(record.id)
        && record.issueKey === claim.issueKey
        && record.authorId === claim.authorId
        && Math.abs(changedAt - timestamp) <= toleranceMs
        && record.field === field
        && (status === 'mismatch' || record.to === expected),
      );
      if (candidate) {
        usedChanges.add(candidate.record.id);
        results[index] = { status, claimId: claim.id, field, expected, change: candidate.record };
      }
    });
  }

  const verified = assertions.map(({ claim, field, expected }, index): Verification =>
    results[index] ?? { status: 'missing', claimId: claim.id, field, expected },
  );
  for (const { record, timestamp } of candidates) {
    if (!usedChanges.has(record.id) && windows.some(({ record: claim, timestamp: claimedAt }) =>
      claim.issueKey === record.issueKey
      && claim.authorId === record.authorId
      && Math.abs(timestamp - claimedAt) <= toleranceMs,
    )) {
      verified.push({ status: 'unclaimed-change', field: record.field, change: record });
    }
  }
  return verified;
}
