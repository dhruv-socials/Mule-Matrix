import React from 'react';
import { cn } from './cn';

export interface StatItem {
  label: string;
  /** Number only: a formatted amount, count or percentage */
  value: React.ReactNode;
  /** One short line under the number */
  note?: React.ReactNode;
}

/** Row of 2 to 4 number-only stats sharing one card. No icons, no trends, no colour. */
export const StatStrip: React.FC<{ items: StatItem[]; className?: string }> = ({ items, className }) => (
  <dl
    className={cn(
      'grid grid-cols-2 bg-surface border border-line rounded-card overflow-hidden',
      items.length >= 4 ? 'lg:grid-cols-4' : items.length === 3 ? 'lg:grid-cols-3' : '',
      className
    )}
  >
    {items.map((it, i) => (
      <div
        key={it.label}
        className={cn(
          'p-4 lg:p-5 border-line',
          i % 2 === 1 && 'border-l',
          i >= 2 && 'border-t lg:border-t-0',
          i >= 1 && 'lg:border-l'
        )}
      >
        <dt className="text-dense text-ink-secondary">{it.label}</dt>
        <dd className="mt-1 text-kpi font-medium text-ink num">{it.value}</dd>
        {it.note && <dd className="mt-1 text-meta text-ink-muted">{it.note}</dd>}
      </div>
    ))}
  </dl>
);
