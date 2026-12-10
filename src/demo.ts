import { runSample } from './core/sample';

const { baseline, candidate, comparison, claims, verification } = runSample();
const flagged = new Set(verification.flatMap((result) =>
  result.status === 'mismatch' || result.status === 'missing' ? [result.claimId] : [],
));
console.log(`v1 ${baseline.score.passed}/${baseline.score.total} (${baseline.score.percent}%)`);
console.log(`v2 ${candidate.score.passed}/${candidate.score.total} (${candidate.score.percent}%)`);
console.log(`${comparison.regressions.length} regressions, ${comparison.fixes.length} fixes, ${comparison.deltaPercentagePoints} percentage points`);
console.log(`${flagged.size}/${claims.length} claims flagged (${verification.filter(({ status }) => status === 'mismatch').length} mismatch, ${verification.filter(({ status }) => status === 'missing').length} missing)`);
