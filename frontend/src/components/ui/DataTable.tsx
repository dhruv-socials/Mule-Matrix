/**
 * Table helpers. Real <table> markup with <th scope>, 36px rows (32px with compact), sticky header,
 * right-aligned tabular numbers, sortable headers as buttons with aria-sort, and a focusable scroll
 * region with an accessible name.
 *
 *   <TableContainer label="Endpoints" maxHeight={480}>
 *     <Table>
 *       <thead><tr><Th>Account</Th><Th numeric sort={sortState('amount')} onSort={() => toggle('amount')}>Amount</Th></tr></thead>
 *       <tbody>{rows.map(r => <Tr key={r.id} selected={r.id === sel} onClick={...}><Td>...</Td><Td numeric>...</Td></Tr>)}</tbody>
 *     </Table>
 *   </TableContainer>
 */
import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { cn } from './cn';

export const TableContainer: React.FC<{
  /** Accessible name of the scroll region */
  label: string;
  /** Max height in px; enables vertical scrolling with the sticky header */
  maxHeight?: number | string;
  className?: string;
  children: React.ReactNode;
}> = ({ label, maxHeight, className, children }) => (
  <div
    role="region"
    aria-label={label}
    tabIndex={0}
    className={cn('relative overflow-auto rounded-card border border-line bg-surface', className)}
    style={maxHeight !== undefined ? { maxHeight } : undefined}
  >
    {children}
  </div>
);

export const Table: React.FC<React.TableHTMLAttributes<HTMLTableElement> & { compact?: boolean }> = ({
  compact,
  className,
  children,
  ...rest
}) => (
  <table className={cn('w-full border-collapse text-left', compact && 'table-compact', className)} {...rest}>
    {children}
  </table>
);

export type SortDirection = 'ascending' | 'descending' | 'none';

export interface ThProps extends React.ThHTMLAttributes<HTMLTableCellElement> {
  numeric?: boolean;
  /** Current sort state of this column; makes the header a sort button */
  sort?: SortDirection;
  onSort?: () => void;
  /** Keep the header visible while scrolling (default true) */
  sticky?: boolean;
}

export const Th: React.FC<ThProps> = ({ numeric, sort, onSort, sticky = true, className, children, scope, ...rest }) => (
  <th
    scope={scope ?? 'col'}
    aria-sort={onSort ? sort ?? 'none' : undefined}
    className={cn('th', sticky && 'sticky top-0 z-sticky', numeric && 'text-right', className)}
    {...rest}
  >
    {onSort ? (
      <button
        type="button"
        onClick={onSort}
        className={cn(
          'inline-flex items-center gap-1 rounded-tag -mx-1 px-1 h-6 font-medium hover:text-ink transition-colors duration-120',
          numeric && 'flex-row-reverse'
        )}
      >
        {children}
        {sort === 'ascending' ? (
          <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        ) : sort === 'descending' ? (
          <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        ) : (
          <ChevronsUpDown className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
        )}
      </button>
    ) : (
      children
    )}
  </th>
);

export interface TrProps extends React.HTMLAttributes<HTMLTableRowElement> {
  /** Current selection: flame-50 fill plus a flame-600 inset marker, and aria-selected */
  selected?: boolean;
  /** Hover style for clickable rows. Put a real button or link in the row for keyboard users. */
  interactive?: boolean;
}

export const Tr: React.FC<TrProps> = ({ selected, interactive, className, children, ...rest }) => (
  <tr
    aria-selected={selected === undefined ? undefined : selected}
    className={cn(
      'transition-colors duration-120',
      interactive && 'cursor-pointer hover:bg-n-25',
      selected && 'bg-flame-50 shadow-row-selected hover:bg-flame-50',
      className
    )}
    {...rest}
  >
    {children}
  </tr>
);

export interface TdProps extends React.TdHTMLAttributes<HTMLTableCellElement> {
  numeric?: boolean;
  /** Identifier / hash cell in mono */
  mono?: boolean;
  muted?: boolean;
}

export const Td: React.FC<TdProps> = ({ numeric, mono, muted, className, children, ...rest }) => (
  <td
    className={cn(
      'td',
      numeric && 'text-right num whitespace-nowrap',
      mono && 'id',
      muted && 'text-ink-secondary',
      className
    )}
    {...rest}
  >
    {children}
  </td>
);

/** Row header cell (first cell naming the row). */
export const RowHeader: React.FC<React.ThHTMLAttributes<HTMLTableCellElement>> = ({ className, children, ...rest }) => (
  <th scope="row" className={cn('td text-left font-normal', className)} {...rest}>
    {children}
  </th>
);

/** Full-width row for empty, loading and error states inside a table body. */
export const TableMessageRow: React.FC<{ colSpan: number; children: React.ReactNode }> = ({ colSpan, children }) => (
  <tr>
    <td colSpan={colSpan} className="px-3 py-8 text-center text-body text-ink-secondary">
      {children}
    </td>
  </tr>
);

/**
 * Client-side sorting. Accessor values: numbers sort numerically, strings with localeCompare.
 * Money strings should be mapped through Number() in the accessor.
 */
export function useSort<T, K extends string>(
  rows: T[],
  accessors: Record<K, (row: T) => number | string | null | undefined>,
  initial?: { key: K; dir: 'ascending' | 'descending' }
) {
  const [state, setState] = useState<{ key: K; dir: 'ascending' | 'descending' } | null>(initial ?? null);
  const sorted = useMemo(() => {
    if (!state) return rows;
    const get = accessors[state.key];
    const out = [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'en-IN', { numeric: true });
      return state.dir === 'ascending' ? c : -c;
    });
    return out;
    // accessors are expected to be stable in shape; rows and state drive the sort
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, state]);
  const sortState = (key: K): SortDirection => (state?.key === key ? state.dir : 'none');
  const toggle = (key: K) =>
    setState((s) =>
      s?.key === key ? { key, dir: s.dir === 'ascending' ? 'descending' : 'ascending' } : { key, dir: 'descending' }
    );
  return { sorted, sortState, toggle, state };
}
