import type { UiResolvers } from '../index';

type Evidence = Awaited<ReturnType<UiResolvers['projectClaims']>>;
export type Claims = Pick<Evidence, 'claims' | 'verification'>;

export function summarizeClaims({ claims, verification }: Claims) {
  const contradicted = new Set<string>();
  const unverified = new Set<string>();
  const matchedFields = new Map<string, Set<string>>();
  for (const item of verification) {
    if (item.status === 'mismatch') contradicted.add(item.claimId);
    if (item.status === 'missing') unverified.add(item.claimId);
    if (item.status === 'matched') {
      const fields = matchedFields.get(item.claimId) ?? new Set<string>();
      fields.add(item.field);
      matchedFields.set(item.claimId, fields);
    }
  }
  const verified = claims.filter(({ id, changes }) => {
    const fields = Object.keys(changes);
    return fields.length > 0 && fields.every((field) => matchedFields.get(id)?.has(field))
      && !contradicted.has(id) && !unverified.has(id);
  }).length;
  return {
    total: claims.length, verified, contradicted: contradicted.size,
    unverified: claims.length - verified - contradicted.size,
    flagged: claims.length - verified,
  };
}
