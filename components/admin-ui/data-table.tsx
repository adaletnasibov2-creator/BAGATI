import type { ReactNode } from "react";
import { EmptyState } from "@/components/admin-ui/empty-state";

export type DataColumn<Row> = {
  label: string;
  cell: (row: Row) => ReactNode;
  /** Right-align (numbers, money). */
  numeric?: boolean;
};

/**
 * Responsive table. One DOM for both layouts (no duplicated forms or ids): a normal table from 768 px; below that,
 * each row becomes a stacked card and every cell shows its column label (data-label) before the value.
 */
export function DataTable<Row>({ columns, rows, rowKey, empty = "Qeyd yoxdur.", emptyDescription, caption }: {
  columns: DataColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row, index: number) => string;
  empty?: ReactNode;
  emptyDescription?: ReactNode;
  caption?: string;
}) {
  if (!rows.length) return <EmptyState title={empty} description={emptyDescription} />;
  // SMALL-FIXES-2 (G): the long row and cell class lists live once in app/globals.css (.admin-dt-row / .admin-dt-cell, the same
  // utilities through @apply), not on each of the 25 x 7 cells of the HTML and of the page data.
  // ADMIN-DESIGN-1: seller-panel table look (line borders, 20 px card, soft header, row hover). From 768 px a wide
  // table scrolls inside its own box, so the page itself never scrolls sideways.
  return <div className="md:overflow-x-auto md:rounded-card md:border md:border-line md:bg-white md:shadow-subtle">
    <table className="w-full text-left text-sm text-fg-body max-md:block md:min-w-[720px]">
      {caption && <caption className="sr-only">{caption}</caption>}
      <thead className="border-b border-line bg-surface-page text-xs uppercase tracking-wide text-fg-secondary max-md:hidden">
        <tr>{columns.map((column) => <th key={column.label} scope="col" className={`whitespace-nowrap px-4 py-3 font-semibold${column.numeric ? " text-right" : ""}`}>{column.label}</th>)}</tr>
      </thead>
      <tbody className="max-md:block max-md:space-y-3 md:divide-y md:divide-line">
        {rows.map((row, index) => <tr key={rowKey(row, index)} className="admin-dt-row">
          {columns.map((column) => <td key={column.label} data-label={column.label} className={`admin-dt-cell${column.numeric ? " md:text-right md:tabular-nums" : ""}`}><div className="min-w-0 max-md:break-words">{column.cell(row)}</div></td>)}
        </tr>)}
      </tbody>
    </table>
  </div>;
}
