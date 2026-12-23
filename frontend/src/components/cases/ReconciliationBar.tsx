/**
 * "Where the ₹X ended up": one 100% stacked bar in the off-ramp group colours, directly labelled
 * by the list under it, with a balance check in ink. Amounts are decimal strings from the API and
 * are summed in paise.
 */
import React, { useMemo } from 'react';
import { CircleCheck, CircleX } from 'lucide-react';
import type { EndpointCategory, Money as MoneyT } from '../../types';
import {
  CATEGORY_ORDER,
  CategorySwatch,
  GROUPS,
  GROUP_ORDER,
  Money,
  categoryMeta,
  cn,
  color,
  inr,
  pct,
  sumMoney,
  toNumber,
  type CategoryGroup,
} from '../ui';

export interface CategoryTotal {
  category: EndpointCategory | string;
  total: MoneyT;
}

interface GroupRow {
  group: CategoryGroup;
  amount: number;
  categories: { category: string; amount: number }[];
}

export const ReconciliationBar: React.FC<{
  originAmount: MoneyT;
  rows: CategoryTotal[];
  isBalanced: boolean;
  discrepancy?: MoneyT | null;
  reversed?: MoneyT | null;
  /** Heading level of the title (default 2) */
  level?: 2 | 3;
  className?: string;
}> = ({ originAmount, rows, isBalanced, discrepancy, reversed, level = 2, className }) => {
  const origin = toNumber(originAmount);
  const groups = useMemo<GroupRow[]>(() => {
    const byGroup = new Map<CategoryGroup, GroupRow>();
    const sorted = [...rows].sort(
      (a, b) => CATEGORY_ORDER.indexOf(a.category as EndpointCategory) - CATEGORY_ORDER.indexOf(b.category as EndpointCategory)
    );
    for (const r of sorted) {
      const amount = sumMoney([r.total]);
      if (amount <= 0) continue;
      const g = categoryMeta(r.category).group;
      const row = byGroup.get(g) ?? { group: g, amount: 0, categories: [] };
      row.amount = sumMoney([row.amount, amount]);
      row.categories.push({ category: r.category, amount });
      byGroup.set(g, row);
    }
    return GROUP_ORDER.filter((g) => byGroup.has(g)).map((g) => byGroup.get(g)!);
  }, [rows]);

  const reversedAmount = toNumber(reversed);
  const accounted = sumMoney([...groups.map((g) => g.amount), reversedAmount]);
  const share = (n: number) => (origin > 0 ? (n / origin) * 100 : 0);
  const H = `h${level}` as 'h2' | 'h3';
  const parts = groups.map((g) => `${GROUPS[g.group].label} ${inr(g.amount)} (${pct(share(g.amount))})`);
  if (reversedAmount > 0) parts.push(`Reversed ${inr(reversedAmount)} (${pct(share(reversedAmount))})`);
  const summary = parts.join('; ') || 'No endpoints recorded';

  return (
    <section aria-labelledby="recon-bar-title" className={className}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <H id="recon-bar-title" className="text-title font-medium text-ink">
          Where the <span className="num">{inr(originAmount)}</span> ended up
        </H>
        {isBalanced ? (
          <span className="inline-flex items-center gap-1.5 text-dense font-medium text-ink">
            <CircleCheck className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            Balanced to the paisa
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-dense font-medium text-danger">
            <CircleX className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            Out of balance by <Money value={discrepancy ?? origin - accounted} />
          </span>
        )}
      </div>

      <div
        role="img"
        aria-label={`Share of the origin amount by outcome: ${summary}.`}
        className="mt-3 flex h-6 w-full overflow-hidden rounded-tag bg-raised"
      >
        {groups.map((g, i) => {
          const meta = GROUPS[g.group];
          return (
            <span
              key={g.group}
              className={cn('h-full', i > 0 && 'border-l-2 border-surface')}
              style={{
                width: `${share(g.amount)}%`,
                minWidth: g.amount > 0 ? 3 : 0,
                background: meta.hollow
                  ? `repeating-linear-gradient(135deg, transparent 0 4px, ${meta.fill}55 4px 6px)`
                  : meta.fill,
                boxShadow: meta.hollow ? `inset 0 0 0 1.5px ${meta.fill}` : undefined,
              }}
            />
          );
        })}
        {reversedAmount > 0 && (
          <span
            className={cn('h-full', groups.length > 0 && 'border-l-2 border-surface')}
            style={{ width: `${share(reversedAmount)}%`, minWidth: 3, background: color.n300 }}
          />
        )}
      </div>

      <ul className="mt-4 grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
        {groups.map((g) => {
          const meta = GROUPS[g.group];
          return (
            <li key={g.group} className="min-w-0">
              <div className="flex items-center gap-2">
                <CategorySwatch group={g.group} size={10} />
                <span className="text-body font-medium text-ink">{meta.label}</span>
              </div>
              <div className="mt-0.5 flex items-baseline gap-2 pl-[18px]">
                <Money value={g.amount} className="text-body text-ink" />
                <span className="num text-dense text-ink-secondary">{pct(share(g.amount))}</span>
              </div>
              <p className="pl-[18px] text-meta text-ink-muted">
                {g.categories.length > 1
                  ? g.categories.map((c) => `${categoryMeta(c.category).label} ${inr(c.amount)}`).join(', ')
                  : meta.meaning}
              </p>
            </li>
          );
        })}
        {reversedAmount > 0 && (
          <li className="min-w-0">
            <div className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px]" style={{ background: color.n300 }} />
              <span className="text-body font-medium text-ink">Reversed</span>
            </div>
            <div className="mt-0.5 flex items-baseline gap-2 pl-[18px]">
              <Money value={reversedAmount} className="text-body text-ink" />
              <span className="num text-dense text-ink-secondary">{pct(share(reversedAmount))}</span>
            </div>
            <p className="pl-[18px] text-meta text-ink-muted">Returned to the sender by a reversal.</p>
          </li>
        )}
      </ul>
    </section>
  );
};
