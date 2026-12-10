import { DynamicTable, Link, Text } from '@forge/react';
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
