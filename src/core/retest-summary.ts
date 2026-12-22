import type { RetestEvidence } from './decision';

// These comparisons always refer to the frozen pair, even if QA approved a different baseline.
export function retestSummary({ vsCandidate, vsReference }: RetestEvidence): string {
  const fixes = vsCandidate.fixes.length;
  const regressions = vsReference.regressions.length;
  return `${fixes} ${fixes === 1 ? 'fix' : 'fixes'} vs v2 · ${regressions} ${regressions === 1 ? 'regression' : 'regressions'} vs v1`;
}
