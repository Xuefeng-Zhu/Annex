import { Code, DynamicTable, Link, Lozenge, Text, xcss } from '@forge/react';
import type { LozengeProps } from '@forge/react';
import type { UiResolvers } from '../index';
import type { ReactNode } from 'react';

export function EvidenceTable({ label, columns, rows, empty = 'No evidence to display.' }: {
  label: string;
  columns: string[];
  rows: { key: string; values: ReactNode[] }[];
  empty?: string;
}) {
  return <DynamicTable
    label={label}
    rowsPerPage={15}
    emptyView={<Text>{empty}</Text>}
    head={{ cells: columns.map((column) => ({ key: column, content: column })) }}
    rows={rows.map(({ key, values }) => ({
      key, cells: values.map((content, index) => ({ key: columns[index], content })),
    }))}
  />;
}

export function IssueLink({ issue }: { issue: string }) {
  return <Link href={`/browse/${issue}`}>{issue}</Link>;
}

export function showValue(value: unknown) {
  return typeof value === 'string' ? value : JSON.stringify(value) ?? '—';
}

export const cardStyle = xcss({
  padding: 'space.200',
  backgroundColor: 'elevation.surface.raised',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
});

export function Hash({ value }: { value: string }) {
  return <Code>{value.length > 12 ? `${value.slice(0, 12)}…` : value}</Code>;
}

export function RiskStatus({ risk }: {
  risk: Awaited<ReturnType<UiResolvers['dashboard']>>['runs'][number]['risk'];
}) {
  const appearance = { low: 'success', medium: 'moved', high: 'removed' } satisfies Record<typeof risk, LozengeProps['appearance']>;
  return <Lozenge appearance={appearance[risk]}>
    {`${risk} risk`}
  </Lozenge>;
}

export function QaStatus({ signed }: { signed: boolean }) {
  return <Lozenge appearance={signed ? 'success' : 'moved'}>{signed ? 'Signed' : 'Pending'}</Lozenge>;
}

type ClaimStatusValue = Awaited<ReturnType<UiResolvers['projectClaims']>>['verification'][number]['status'];

const claimStatuses = {
  matched: { appearance: 'success', label: 'Verified' },
  mismatch: { appearance: 'removed', label: 'Contradicted' },
  missing: { appearance: 'removed', label: 'Unverified' },
  'unclaimed-change': { appearance: 'moved', label: 'Unclaimed change' },
} satisfies Record<ClaimStatusValue, { appearance: LozengeProps['appearance']; label: string }>;

export function ClaimStatus({ status = 'missing' }: { status?: ClaimStatusValue }) {
  const { appearance, label } = claimStatuses[status];
  return <Lozenge appearance={appearance}>{label}</Lozenge>;
}
