import type { ValidationRun } from './validation';
import { sha256 } from './version';

export interface SignatureRecord {
  accountId: string;
  meaning: string;
  reason: string;
  signedAt: string;
  runHash: string;
}

export function signRun(
  run: ValidationRun,
  { accountId, meaning, reason }: Pick<SignatureRecord, 'accountId' | 'meaning' | 'reason'>,
  signedAt: string,
): SignatureRecord {
  if (!accountId.trim() || !meaning.trim() || !reason.trim()) {
    throw new Error('A signature requires an account, meaning, and reason');
  }
  const timestamp = new Date(signedAt).toISOString();
  if (Date.parse(timestamp) < Date.parse(run.createdAt)) {
    throw new Error('A signature cannot precede the run');
  }
  return {
    accountId: accountId.trim(),
    meaning: meaning.trim(),
    reason: reason.trim(),
    signedAt: timestamp,
    runHash: sha256(run),
  };
}

export function signatureMatchesRun(signature: SignatureRecord, run: ValidationRun): boolean {
  return signature.runHash === sha256(run);
}
