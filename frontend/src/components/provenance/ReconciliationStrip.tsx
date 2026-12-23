/**
 * One-line reconciliation: a 100% stacked bar by off-ramp category, grouped and coloured by group,
 * with direct labels underneath (they double as category filters), and the balance verdict.
 */
import React from 'react';
import { CircleCheck, CircleX } from 'lucide-react';
import type { EndpointCategory, ReconciliationSummary } from '../../types';
import { categoryMeta, CATEGORY_ORDER, cn, GROUP_ORDER, inr, Money, pct, Skeleton, toNumber } from '../ui';

export interface ReconciliationStripProps {
  recon: ReconciliationSummary | null;
  loading?: boolean;
  filter: EndpointCategory | null;
  onFilter: (c: EndpointCategory | null) => void;
}

export const ReconciliationStrip: React.FC<ReconciliationStripProps> = ({ recon, loading, filter, onFilter }) => {
  if (loading || !recon) {
    return (
      <div className="flex items-center gap-4 rounded-card border border-line bg-surface px-4 py-3" aria-hidden={loading ? true : undefined}>
        <Skeleton className="h-3 flex-1" />
        <Skeleton className="h-4 w-40" />
      </div>
    );
  }

  const verdictOk = recon.check_ok != null ? recon.check_ok : recon.is_balanced;
  const bk = recon.buckets;
  const bucketList: [string, string][] = bk
    ? [
        ['Residual', bk.residual],
        ['Cashed out', bk.cashed_out],
        ['Merchant', bk.merchant],
        ['Crypto or VASP', bk.crypto],
        ['External bank', bk.external_bank],
        ['Dissipated', bk.dissipated],
        ['Unattributed', bk.unattributed],
      ]
    : [];
  const origin = toNumber(recon.origin_amount);
  const byCat = new Map<EndpointCategory, number>();
  for (const d of recon.details ?? []) {
    byCat.set(d.category, (byCat.get(d.category) ?? 0) + Math.round(toNumber(d.amount) * 100));
  }
  const segments = GROUP_ORDER.flatMap((g) =>
    CATEGORY_ORDER.filter((c) => categoryMeta(c).group === g && (byCat.get(c) ?? 0) > 0).map((c) => ({
      category: c,
      amount: (byCat.get(c) ?? 0) / 100,
    }))
  );
  // Categories the API sends that are not in the fixed order still show.
  for (const [c, paise] of byCat) {
    if (!segments.some((s) => s.category === c) && paise > 0) segments.push({ category: c, amount: paise / 100 });
  }
  const total = origin > 0 ? origin : segments.reduce((a, s) => a + s.amount, 0) || 1;

  return (
    <section aria-label="Reconciliation" className="rounded-card border border-line bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="min-w-[240px] flex-1">
          <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-tag bg-n-50" aria-hidden="true">
            {segments.map((s) => {
              const m = categoryMeta(s.category);
              const g = m.groupMeta;
              const dim = filter !== null && filter !== s.category;
              return (
                <div
                  key={s.category}
                  title={`${m.label}: ${inr(s.amount)}`}
                  onClick={() => onFilter(filter === s.category ? null : s.category)}
                  className={cn('h-full cursor-pointer transition-opacity duration-200 motion-reduce:transition-none', dim && 'opacity-30')}
                  style={{
                    width: `${(s.amount / total) * 100}%`,
                    minWidth: 3,
                    background: g.hollow ? 'transparent' : g.fill,
                    border: g.hollow ? `1.5px dashed ${g.fill}` : undefined,
                  }}
                />
              );
            })}
          </div>
        </div>
        <div className="shrink-0 text-body">
          {verdictOk ? (
            <span className="inline-flex items-center gap-1.5 text-ink">
              <CircleCheck className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              {recon.check_ok != null ? 'Reconciles to the rupee' : 'Balanced to the rupee'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-danger">
              <CircleX className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              Off by <Money value={recon.check_ok != null ? recon.difference : recon.discrepancy} />
            </span>
          )}
        </div>
      </div>
      {bucketList.length > 0 && (
        <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-dense" aria-label="Where the seed amount went">
          {bucketList.map(([label, v]) => (
            <div key={label} className="flex items-baseline gap-1.5">
              <dt className="text-ink-secondary">{label}</dt>
              <dd className="num text-ink">
                <Money value={v} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {segments.length > 0 ? (
        <ul className="mt-2 flex flex-wrap gap-x-1 gap-y-1" aria-label="Filter leaves by off-ramp">
          {segments.map((s) => {
            const m = categoryMeta(s.category);
            const g = m.groupMeta;
            const Icon = m.icon;
            const pressed = filter === s.category;
            return (
              <li key={s.category}>
                <button
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => onFilter(pressed ? null : s.category)}
                  className={cn(
                    'inline-flex h-7 items-center gap-1.5 rounded-control border px-2 text-dense transition-colors duration-120',
                    pressed ? 'border-n-900 bg-raised text-ink' : 'border-transparent text-ink hover:bg-n-50'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="inline-block h-2.5 w-2.5 rounded-[2px]"
                    style={{ background: g.hollow ? 'transparent' : g.fill, border: g.hollow ? `1.5px dashed ${g.fill}` : undefined }}
                  />
                  <Icon className="h-3.5 w-3.5 text-ink-secondary" strokeWidth={1.5} aria-hidden="true" />
                  <span className="font-medium">{m.label}</span>
                  <span className="num text-ink-secondary">
                    {inr(s.amount)}, {pct((s.amount / total) * 100)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-2 text-dense text-ink-muted">No off-ramps recorded for this run.</p>
      )}
    </section>
  );
};
