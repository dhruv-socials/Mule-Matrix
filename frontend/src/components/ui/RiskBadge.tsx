import React from 'react';
import type { AccountRisk, RiskBand, RiskBreakdownItem, RiskPointsBand } from '../../types';
import { cn } from './cn';
import { RISK_META, riskBand } from './tokens';

export interface RiskBadgeProps {
  /** 0 to 100. Give score, band, or a risk object from the API. */
  score?: number | null;
  band?: RiskBand | null;
  risk?: AccountRisk | null;
  /** Rules-based band (Low to Critical). Preferred over every other source when given. */
  pointsBand?: RiskPointsBand | null;
  /** Hide the numeric score (the band word and icon always show) */
  hideScore?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Risk badge: icon + band word + score, never colour alone.
 * Low is neutral (not green: green means merchant). Critical is solid red with white text.
 */
export const RiskBadge: React.FC<RiskBadgeProps> = ({ score, band, risk, pointsBand, hideScore = false, size = 'md', className }) => {
  const s = risk?.score ?? score ?? null;
  const fromPoints = pointsBand ? (pointsBand.toUpperCase() as RiskBand) : null;
  const b: RiskBand | null = (fromPoints && RISK_META[fromPoints] ? fromPoints : null) ?? risk?.band ?? band ?? (s !== null ? riskBand(s) : null);
  if (!b) return null;
  const meta = RISK_META[b];
  const Icon = meta.icon;
  const name = `${meta.label} risk${s !== null ? `, score ${s} of 100` : ''}`;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-tag border font-medium whitespace-nowrap align-middle num',
        size === 'sm' ? 'h-5 px-1 text-meta' : 'h-[22px] px-1.5 text-dense',
        meta.className,
        className
      )}
      title={name}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      <span className="sr-only">{name}</span>
      <span aria-hidden="true">
        {meta.label}
        {s !== null && !hideScore ? <span className="ml-1 opacity-90">{s}</span> : null}
      </span>
    </span>
  );
};

const FAMILY_NAME: Record<string, string> = { flow: 'Flow', behaviour: 'Behaviour', linkage: 'Linkage', profile: 'Profile' };
const FAMILY_SHADE: Record<string, string> = {
  flow: 'bg-n-900',
  behaviour: 'bg-n-600',
  linkage: 'bg-n-400',
  profile: 'bg-n-300',
};
const fmtVal = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? null : String(v));

export interface WhyThisScoreProps {
  breakdown?: RiskBreakdownItem[] | null;
  riskPoints?: number | null;
  band?: RiskPointsBand | null;
  rulesVersion?: string | null;
  className?: string;
}

/** Explainable score: stacked bar of rule points plus one row per rule hit. */
export const WhyThisScore: React.FC<WhyThisScoreProps> = ({ breakdown, riskPoints, band, rulesVersion, className }) => {
  const items = (breakdown ?? []).filter((b) => b && b.points > 0);
  if (items.length === 0 && riskPoints == null && !band) return null;
  const total = items.reduce((n, b) => n + b.points, 0) || 1;
  return (
    <section aria-labelledby="why-score-title" className={className}>
      <h3 id="why-score-title" className="text-body font-medium text-ink">
        Why this score
      </h3>
      <p className="mt-0.5 text-meta text-ink-muted">
        {band ? `${band} band` : 'Band not set'}
        {riskPoints != null ? `, ${riskPoints} of 100 points` : ''}
        {rulesVersion ? `, ${rulesVersion}` : ''}
      </p>
      {items.length === 0 ? (
        <p className="mt-2 text-dense text-ink-secondary">No rule added points to this account.</p>
      ) : (
        <>
          <div className="mt-2 flex h-2.5 w-full overflow-hidden rounded-sm bg-raised" role="list" aria-label="Points by rule">
            {items.map((b) => (
              <span
                key={b.code}
                role="listitem"
                tabIndex={0}
                title={`${b.label}: ${b.points} points`}
                aria-label={`${b.label}: ${b.points} points`}
                className={cn('h-full border-r border-surface last:border-r-0 focus:outline focus:outline-2 focus:outline-n-900', FAMILY_SHADE[b.family] ?? 'bg-n-500')}
                style={{ width: `${(b.points / total) * 100}%` }}
              />
            ))}
          </div>
          <ul className="mt-2 divide-y divide-line">
            {items.map((b) => {
              const obs = fmtVal(b.observed);
              const thr = fmtVal(b.threshold);
              return (
                <li key={b.code} className="py-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="min-w-0 text-dense text-ink">
                      <span className="font-medium">{b.label}</span>
                      <span className="ml-1.5 font-mono text-meta text-ink-muted">{b.code}</span>
                    </span>
                    <span className="num shrink-0 text-dense font-medium text-ink">+{b.points}</span>
                  </div>
                  <div className="mt-0.5 text-meta text-ink-secondary">
                    {FAMILY_NAME[b.family] ?? b.family}
                    {obs !== null ? (
                      <>
                        {', '}
                        <span className="num">
                          observed {obs}
                          {thr !== null ? ` against ${thr}` : ''}
                        </span>
                      </>
                    ) : null}
                  </div>
                  {b.evidence_refs && b.evidence_refs.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {b.evidence_refs.slice(0, 6).map((r) => (
                        <span key={r} className="rounded-tag bg-raised px-1 font-mono text-meta text-ink-secondary">
                          {r}
                        </span>
                      ))}
                      {b.evidence_refs.length > 6 && <span className="text-meta text-ink-muted">+{b.evidence_refs.length - 6} more</span>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <p className="mt-2 text-meta text-ink-muted">Indicators are grounds for suspicion, not proof.</p>
    </section>
  );
};
