import React from 'react';
import { KeyRound, X } from 'lucide-react';
import type { AccountAssessment, GraphEdgeData, GraphNodeData, UserRole } from '../../types';
import {
  Badge,
  Button,
  CategoryTag,
  IconButton,
  InlineMessage,
  KeyValueList,
  Money,
  RiskBadge,
  WhyThisScore,
  categoryLabel,
  channelLabel,
  endpointLabel,
  formatDateTime,
  toScore,
} from '../ui';

interface NodeDetailsPanelProps {
  /** Assessment of the selected account, when loaded, for the score explanation */
  assessment?: AccountAssessment | null;
  node: (GraphNodeData & { hop?: number }) | null;
  edge: GraphEdgeData | null;
  /** Pseudonym lookup for edge endpoints */
  pseudoOf: (nodeId: string) => string;
  role: UserRole;
  onClose: () => void;
  onRequestIdentity: (pseudoId: string) => void;
}

/** Details of the selected account or transfer. Sits beside the canvas (below it on narrow screens). */
export const NodeDetailsPanel: React.FC<NodeDetailsPanelProps> = ({ node, edge, assessment, pseudoOf, role, onClose, onRequestIdentity }) => {
  if (!node && !edge) return null;
  const title = node ? 'Account' : 'Transfer';

  return (
    <aside
      aria-labelledby="flow-details-title"
      className="flex max-h-[70vh] w-full shrink-0 flex-col overflow-hidden rounded-card border border-line bg-surface lg:max-h-none lg:w-panel"
    >
      <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 id="flow-details-title" className="text-title font-medium text-ink">
            {title}
          </h2>
          <div className="id mt-0.5 truncate text-ink-secondary">{node ? node.pseudo_id : edge!.transaction_ref}</div>
        </div>
        <IconButton label={`Close ${title.toLowerCase()} details`} icon={X} variant="ghost" size="sm" onClick={onClose} />
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {node && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {node.is_seed ? (
                <Badge tone="inverse">Seed account</Badge>
              ) : (
                <>
                  <Badge tone="outline">{categoryLabel(node.assessment_category)}</Badge>
                  <RiskBadge score={toScore(node.confidence_score)} pointsBand={assessment?.band} />
                </>
              )}
              {node.is_endpoint && node.endpoint_type && <CategoryTag category={node.endpoint_type} />}
            </div>

            <div className="rounded-control bg-raised px-3 py-2.5">
              <div className="text-meta text-ink-muted">Attributed traced value</div>
              <Money value={node.attributed_amount} className="text-kpi font-medium text-ink" />
              <p className="mt-1 text-meta text-ink-secondary">
                An estimate under the run's allocation policy, not a count of physical notes.
              </p>
            </div>

            <KeyValueList
              items={[
                { label: 'Bank', value: `${node.bank_name} (${node.bank_code})` },
                { label: 'Account type', value: node.account_type },
                { label: 'Current balance', value: <Money value={node.current_balance} /> },
                ...(node.hop !== undefined ? [{ label: 'Hop from seed', value: <span className="num">{node.hop}</span> }] : []),
              ]}
            />

            {assessment && !node.is_seed && (
              <WhyThisScore
                breakdown={assessment.breakdown}
                riskPoints={assessment.risk_points}
                band={assessment.band}
                rulesVersion={assessment.rules_version}
              />
            )}

            {node.is_endpoint && node.endpoint_type && (
              <p className="text-dense text-ink-secondary">
                The trace stops at this account: the money's last recorded step was{' '}
                <span className="font-medium text-ink">{endpointLabel(node.endpoint_type).toLowerCase()}</span>.
              </p>
            )}

            {!node.is_seed &&
              (role === 'investigator' ? (
                <div>
                  <Button variant="secondary" icon={KeyRound} className="w-full" onClick={() => onRequestIdentity(node.pseudo_id)}>
                    Request identity disclosure
                  </Button>
                  <p className="mt-1.5 text-meta text-ink-muted">Needs a legal basis and a compliance reviewer's approval.</p>
                </div>
              ) : (
                <p className="text-meta text-ink-muted">
                  Identity requests are raised by investigators. Switch role to investigator to request one.
                </p>
              ))}
          </>
        )}

        {edge && (
          <>
            <div className="rounded-control bg-raised px-3 py-2.5">
              <div className="text-meta text-ink-muted">Attributed traced value</div>
              <Money value={edge.attributed_amount} className="text-kpi font-medium text-ink" />
            </div>
            <KeyValueList
              items={[
                { label: 'From', value: <span className="id">{pseudoOf(edge.source)}</span> },
                { label: 'To', value: <span className="id">{pseudoOf(edge.target)}</span> },
                { label: 'Transfer amount', value: <Money value={edge.amount} /> },
                { label: 'Channel', value: channelLabel(edge.channel) },
                { label: 'Time', value: <span className="num">{formatDateTime(edge.timestamp)}</span> },
                { label: 'Status', value: edge.status },
              ]}
            />
            {edge.is_reversal && (
              <InlineMessage tone="info" title="Compensating reversal">
                The original transfer stays in the lineage. The dashed line marks the reversal.
              </InlineMessage>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
