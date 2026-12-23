import React from 'react';
import { KeyRound, Network, X } from 'lucide-react';
import type { AccountAssessment, UserRole } from '../../types';
import {
  Badge,
  Button,
  IconButton,
  KeyValueList,
  Money,
  RiskBadge,
  WhyThisScore,
  categoryLabel,
  fractionPct,
  indicatorList,
  toScore,
} from '../ui';

type ScoreKey = 'behavioral_score' | 'temporal_score' | 'graph_score' | 'fund_score' | 'relationship_score';

/** The fixed weights of the backend composite score (assessment_service). */
export const SCORECARD: { key: ScoreKey; label: string; weight: number; explains: string }[] = [
  {
    key: 'behavioral_score',
    label: 'Behaviour',
    weight: 0.3,
    explains: 'Strength of the mule typologies detected on this account.',
  },
  {
    key: 'temporal_score',
    label: 'Timing',
    weight: 0.2,
    explains: 'How fast money passed through: rapid pass-through and short dwell.',
  },
  {
    key: 'graph_score',
    label: 'Network position',
    weight: 0.2,
    explains: 'Fan-in, fan-out, layering chains and round-tripping around the account.',
  },
  {
    key: 'fund_score',
    label: 'Fund exposure',
    weight: 0.15,
    explains: 'Traced value received: 0.25 under ₹10,000, 0.50 from ₹10,000, 0.80 from ₹50,000.',
  },
  {
    key: 'relationship_score',
    label: 'Relationships',
    weight: 0.15,
    explains: 'Cross-bank hops score 0.60, same-bank 0.20.',
  },
];

interface EvidenceNote {
  dimension?: string;
  summary?: string;
  code?: string;
}

function evidenceNotes(evidence: unknown): EvidenceNote[] {
  if (!Array.isArray(evidence)) return [];
  return evidence.filter((e): e is EvidenceNote => !!e && typeof e === 'object' && typeof (e as EvidenceNote).summary === 'string');
}

const DIMENSION_LABEL: Record<string, string> = {
  BEHAVIORAL: 'Behaviour',
  NETWORK: 'Relationships',
  FUND_PROVENANCE: 'Fund exposure',
};

interface AccountPanelProps {
  assessment: AccountAssessment;
  role: UserRole;
  onClose: () => void;
  onRequestIdentity: (pseudoId: string) => void;
  onShowInGraph: () => void;
}

/** Scorecard and explainable indicators of one assessed account. */
export const AccountPanel: React.FC<AccountPanelProps> = ({ assessment: a, role, onClose, onRequestIdentity, onShowInGraph }) => {
  const score = toScore(a.confidence_score);
  const indicators = indicatorList(a.indicators && a.indicators.length ? a.indicators : a.patterns_detected);
  // Indicator codes already explain the behavioural notes; keep the others
  const notes = evidenceNotes(a.evidence).filter((n) => !n.code && n.dimension !== 'RULE_BREAKDOWN');
  const pseudo = a.account_pseudo_id ?? 'Unknown account';

  return (
    <aside
      aria-labelledby="account-panel-title"
      className="flex w-full flex-col overflow-hidden rounded-card border border-line bg-surface lg:sticky lg:top-4 lg:max-h-[calc(100vh-6rem)]"
    >
      <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 id="account-panel-title" className="id truncate text-title text-ink">
            {pseudo}
          </h2>
          <div className="mt-0.5 text-dense text-ink-secondary">
            {a.bank_name ?? a.bank_code ?? 'Unknown bank'}
            {a.account_type ? `, ${a.account_type.toLowerCase()} account` : ''}
          </div>
        </div>
        <IconButton label={`Close details of ${pseudo}`} icon={X} size="sm" onClick={onClose} />
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <RiskBadge score={score} pointsBand={a.band} />
          <Badge tone="outline">{categoryLabel(a.category)}</Badge>
        </div>

        <KeyValueList
          items={[
            { label: 'Attributed traced value', value: <Money value={a.attributed_amount} className="font-medium" /> },
            { label: 'Share of origin', value: <span className="num">{fractionPct(a.attributed_fraction, 1)}</span> },
          ]}
        />

        <WhyThisScore breakdown={a.breakdown} riskPoints={a.risk_points} band={a.band} rulesVersion={a.rules_version} />

        <section aria-labelledby="scorecard-title">
          <h3 id="scorecard-title" className="text-body font-medium text-ink">
            Scorecard
          </h3>
          <p className="mt-0.5 text-meta text-ink-muted">
            Fixed weights, no hidden model. Each part scores 0 to 1; the weighted sum is the risk score.
          </p>
          <table className="mt-2 w-full text-left text-dense">
            <caption className="sr-only">Five-part scorecard of {pseudo}</caption>
            <thead>
              <tr className="text-meta text-ink-muted">
                <th scope="col" className="py-1 font-normal">
                  Part
                </th>
                <th scope="col" className="py-1 text-right font-normal">
                  Score
                </th>
                <th scope="col" className="py-1 text-right font-normal">
                  Weight
                </th>
                <th scope="col" className="py-1 text-right font-normal">
                  Points
                </th>
              </tr>
            </thead>
            <tbody>
              {SCORECARD.map((d) => {
                const v = Math.max(0, Math.min(1, Number(a[d.key]) || 0));
                return (
                  <tr key={d.key} className="border-t border-line align-top">
                    <th scope="row" className="py-2 pr-2 font-normal">
                      <div className="font-medium text-ink">{d.label}</div>
                      <div className="mt-1 h-1.5 w-full max-w-[10rem] rounded-sm bg-raised" aria-hidden="true">
                        <div className="h-full rounded-sm bg-n-700" style={{ width: `${v * 100}%` }} />
                      </div>
                      <div className="mt-1 text-meta text-ink-muted">{d.explains}</div>
                    </th>
                    <td className="py-2 text-right num">{v.toFixed(2)}</td>
                    <td className="py-2 text-right num text-ink-secondary">{Math.round(d.weight * 100)}%</td>
                    <td className="py-2 text-right num font-medium">{(v * d.weight * 100).toFixed(1)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-n-900">
                <th scope="row" className="py-2 font-medium text-ink" colSpan={3}>
                  Risk score
                </th>
                <td className="py-2 text-right num font-medium">{score}</td>
              </tr>
            </tfoot>
          </table>
        </section>

        <section aria-labelledby="indicators-title">
          <h3 id="indicators-title" className="text-body font-medium text-ink">
            Red-flag indicators <span className="font-normal text-ink-muted num">({indicators.length})</span>
          </h3>
          {indicators.length === 0 ? (
            <p className="mt-1 text-dense text-ink-secondary">No typology fired on this account.</p>
          ) : (
            <ul className="mt-2 space-y-2.5">
              {indicators.map((ind) => (
                <li key={ind.code} className="rounded-control border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="outline" className="font-mono">
                      {ind.code}
                    </Badge>
                    <span className="font-medium text-ink">{ind.label}</span>
                  </div>
                  {ind.source && <p className="mt-1 text-meta text-ink-muted">Source: {ind.source}</p>}
                  {ind.evidence.length > 0 && (
                    <ul className="mt-1.5 list-disc space-y-1 pl-5 text-dense text-ink-secondary">
                      {ind.evidence.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {notes.length > 0 && (
          <section aria-labelledby="notes-title">
            <h3 id="notes-title" className="text-body font-medium text-ink">
              Other evidence
            </h3>
            <ul className="mt-1.5 space-y-1 text-dense text-ink-secondary">
              {notes.map((n, i) => (
                <li key={i}>
                  {n.dimension && <span className="font-medium text-ink">{DIMENSION_LABEL[n.dimension] ?? n.dimension}: </span>}
                  {n.summary}
                </li>
              ))}
            </ul>
          </section>
        )}

        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          <Button size="sm" icon={Network} onClick={onShowInGraph}>
            Show flow graph
          </Button>
          {role === 'investigator' && a.account_pseudo_id && (
            <Button size="sm" icon={KeyRound} onClick={() => onRequestIdentity(a.account_pseudo_id!)}>
              Request identity disclosure
            </Button>
          )}
        </div>
      </div>
    </aside>
  );
};
