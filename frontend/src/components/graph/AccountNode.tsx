import React, { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { EndpointCategory, GraphNodeData } from '../../types';
import { Badge, CategoryTag, Money, RiskBadge, categoryLabel, cn, toScore } from '../ui';
import { NODE_WIDTH } from './layout';

export type AccountNodeData = GraphNodeData & { hop: number; dimmed?: boolean } & Record<string, unknown>;
export type AccountFlowNode = Node<AccountNodeData, 'accountNode'>;

const handleClass = '!h-2 !w-2 !min-w-0 !border-0 !bg-transparent';

/** One account in the flow graph: bank, pseudonym, attributed amount, risk and off-ramp. */
export const AccountNode = memo(({ data, selected }: NodeProps<AccountFlowNode>) => {
  const seed = data.is_seed;
  return (
    <div
      style={{ width: NODE_WIDTH }}
      className={cn(
        'rounded-card border bg-surface p-3 text-left transition-[border-color,box-shadow,opacity] duration-160 ease-out',
        selected ? 'border-flame-600 shadow-row-selected ring-2 ring-flame-600' : seed ? 'border-n-900' : 'border-control',
        data.dimmed && !selected && 'opacity-60'
      )}
    >
      <Handle type="target" position={Position.Left} className={handleClass} isConnectable={false} />

      <div className="flex items-center justify-between gap-2">
        <span className="text-meta font-medium text-ink-secondary">
          {data.bank_code} <span className="font-normal text-ink-muted">· hop {data.hop}</span>
        </span>
        {seed ? (
          <Badge tone="inverse" size="sm">
            Seed account
          </Badge>
        ) : (
          <span className="truncate text-meta text-ink-muted">{categoryLabel(data.assessment_category)}</span>
        )}
      </div>

      <div className="id mt-1 truncate text-ink" title={data.pseudo_id}>
        {data.pseudo_id}
      </div>

      <div className="mt-2 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <div className="text-meta text-ink-muted">Attributed</div>
          <Money value={data.attributed_amount} digits={0} className="text-title font-medium text-ink" />
        </div>
        {!seed && <RiskBadge score={toScore(data.confidence_score)} size="sm" />}
      </div>

      {data.is_endpoint && data.endpoint_type && (
        <div className="mt-2">
          <CategoryTag category={data.endpoint_type as EndpointCategory} size="sm" />
        </div>
      )}

      <Handle type="source" position={Position.Right} className={handleClass} isConnectable={false} />
    </div>
  );
});
AccountNode.displayName = 'AccountNode';
