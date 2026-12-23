import React from 'react';
import type { AccountRisk, RiskBand } from '../../types';
import { cn } from './cn';
import { RISK_META, riskBand } from './tokens';

export interface RiskBadgeProps {
  /** 0 to 100. Give score, band, or a risk object from the API. */
  score?: number | null;
  band?: RiskBand | null;
  risk?: AccountRisk | null;
  /** Hide the numeric score (the band word and icon always show) */
  hideScore?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Risk badge: icon + band word + score, never colour alone.
 * Low is neutral (not green: green means merchant). Critical is solid red with white text.
 */
export const RiskBadge: React.FC<RiskBadgeProps> = ({ score, band, risk, hideScore = false, size = 'md', className }) => {
  const s = risk?.score ?? score ?? null;
  const b: RiskBand | null = risk?.band ?? band ?? (s !== null ? riskBand(s) : null);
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
