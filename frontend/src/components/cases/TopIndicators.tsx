/**
 * Red-flag indicators across the accounts of a trace run, ranked by how many accounts show them.
 * Each row: code, label, the accounts, the first evidence line and the source.
 */
import React, { useMemo } from 'react';
import type { AccountAssessment, RedFlagIndicator } from '../../types';
import { Badge, RiskBadge, indicatorList, toScore } from '../ui';
import { typology } from './typologies';

/** The assessments route also sends indicator objects next to the plain codes. */
export type AssessmentWithIndicators = AccountAssessment & { indicators?: RedFlagIndicator[] | null };

export interface IndicatorSummary {
  code: string;
  label: string;
  source: string;
  accounts: { pseudoId: string; score: number }[];
  evidence: string[];
}

export function summariseIndicators(assessments: AssessmentWithIndicators[]): IndicatorSummary[] {
  const map = new Map<string, IndicatorSummary>();
  for (const a of assessments) {
    if (a.category === 'MERCHANT' || a.category === 'LEGITIMATE_COUNTERPARTY') continue;
    const list = indicatorList(a.indicators && a.indicators.length ? a.indicators : a.patterns_detected);
    for (const ind of list) {
      const row =
        map.get(ind.code) ??
        ({ code: ind.code, label: ind.label || typology(ind.code).label, source: ind.source, accounts: [], evidence: [] } as IndicatorSummary);
      if (!row.source && ind.source) row.source = ind.source;
      row.accounts.push({ pseudoId: a.account_pseudo_id || 'Unknown account', score: toScore(a.confidence_score) });
      for (const e of ind.evidence ?? []) if (row.evidence.length < 2) row.evidence.push(e);
      map.set(ind.code, row);
    }
  }
  const out = [...map.values()];
  for (const r of out) r.accounts.sort((x, y) => y.score - x.score);
  out.sort((a, b) => b.accounts.length - a.accounts.length || (b.accounts[0]?.score ?? 0) - (a.accounts[0]?.score ?? 0));
  return out;
}

export const TopIndicators: React.FC<{ items: IndicatorSummary[]; limit?: number }> = ({ items, limit = 5 }) => (
  <ol className="divide-y divide-line">
    {items.slice(0, limit).map((it) => {
      const top = it.accounts[0];
      const others = it.accounts.length - 1;
      return (
        <li key={it.code} className="py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge tone="outline" className="font-mono">
              {it.code}
            </Badge>
            <span className="text-body font-medium text-ink">{it.label}</span>
            <span className="text-dense text-ink-secondary">
              {it.accounts.length === 1 ? '1 account' : `${it.accounts.length} accounts`}
            </span>
          </div>
          {top && (
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-dense text-ink-secondary">
              <span>Highest:</span>
              <span className="id text-ink">{top.pseudoId}</span>
              <RiskBadge score={top.score} size="sm" />
              {others > 0 && <span>and {others === 1 ? '1 other' : `${others} others`}</span>}
            </p>
          )}
          {it.evidence[0] && <p className="mt-1 text-dense text-ink">{it.evidence[0]}</p>}
          {it.source && <p className="mt-1 text-meta text-ink-muted">{it.source}</p>}
        </li>
      );
    })}
  </ol>
);
