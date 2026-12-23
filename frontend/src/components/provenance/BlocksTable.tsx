/**
 * Table view: every block of the run in depth-first order, indented by depth.
 * The accessible equivalent of the tree. Leaf rows select the trail.
 */
import React, { forwardRef } from 'react';
import type { EndpointCategory, StopReason } from '../../types';
import {
  CategoryTag,
  Hash,
  inr,
  pct,
  formatTime,
  Table,
  TableContainer,
  TableMessageRow,
  Td,
  Th,
  Tr,
  cn,
} from '../ui';
import { leafCategory, type TreeIndex } from './layout';

export interface BlocksTableProps {
  index: TreeIndex;
  leafId: string | null;
  trailSet: Set<string>;
  filterCategory: EndpointCategory | null;
  onSelectLeaf: (lotId: string) => void;
}

export const STOP_REASON_LABELS: Record<StopReason, string> = {
  OFFRAMP_ATM: 'ATM cash-out',
  OFFRAMP_MERCHANT: 'Merchant',
  OFFRAMP_CRYPTO: 'Crypto/VASP',
  EXTERNAL_BANK: 'External bank',
  RESIDUAL_IN_ACCOUNT: 'Still in account',
  HOP_LIMIT: 'Hop limit',
  CYCLE: 'Cycle',
  DE_MINIMIS: 'Below threshold',
};

export const stopReasonLabel = (r?: string | null) =>
  r ? (STOP_REASON_LABELS as Record<string, string>)[r] ?? r : null;

const kindLabel = { ROOT: 'Seed', TRANSFER: 'Transfer', ENDPOINT: 'Leaf' } as const;

export const BlocksTable = forwardRef<HTMLDivElement, BlocksTableProps>(function BlocksTable(
  { index, leafId, trailSet, filterCategory, onSelectLeaf },
  ref
) {
  const rows = filterCategory
    ? index.order.filter((b) => !b.isLeaf || leafCategory(b) === filterCategory || trailSet.has(b.lot_id))
    : index.order;
  return (
    <div ref={ref} tabIndex={-1} className="min-h-0 flex-1 outline-none">
      <TableContainer label={`All ${index.order.length} blocks of this trace run`} className="h-full">
        <Table compact>
          <thead>
            <tr>
              <Th>Lot</Th>
              <Th numeric>Hop</Th>
              <Th>Holder</Th>
              <Th>Bank</Th>
              <Th numeric>Amount</Th>
              <Th numeric>Of origin</Th>
              <Th>Time</Th>
              <Th>Kind or off-ramp</Th>
              <Th>Stop reason</Th>
              <Th>Block hash</Th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <TableMessageRow colSpan={10}>No blocks match this filter.</TableMessageRow>}
            {rows.map((b) => {
              const cat = b.isLeaf ? leafCategory(b) : null;
              const selected = b.lot_id === leafId;
              return (
                <Tr
                  key={b.lot_id}
                  selected={b.isLeaf ? selected : undefined}
                  interactive={b.isLeaf}
                  onClick={b.isLeaf ? () => onSelectLeaf(b.lot_id) : undefined}
                  className={cn(trailSet.has(b.lot_id) && !selected && 'bg-flame-50/50')}
                >
                  <Td mono>
                    <span style={{ paddingLeft: Math.min(b.depth, 12) * 14 }} className="inline-flex items-center gap-1.5">
                      {b.depth > 0 && (
                        <span aria-hidden="true" className="text-ink-muted">
                          └
                        </span>
                      )}
                      {b.isLeaf ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectLeaf(b.lot_id);
                          }}
                          aria-label={`Show trail to ${b.lot_ref}`}
                          className="rounded-tag underline decoration-n-300 underline-offset-2 hover:decoration-n-900"
                        >
                          {b.lot_ref}
                        </button>
                      ) : (
                        b.lot_ref
                      )}
                    </span>
                  </Td>
                  <Td numeric>{b.hop}</Td>
                  <Td mono>{b.account_pseudo_id ?? 'Unknown'}</Td>
                  <Td mono muted>
                    {b.account_bank_code ?? ''}
                  </Td>
                  <Td numeric>{inr(b.amount)}</Td>
                  <Td numeric muted>
                    {pct(b.pct_of_origin)}
                  </Td>
                  <Td muted className="num whitespace-nowrap">
                    {formatTime(b.timestamp)}
                  </Td>
                  <Td>{cat ? <CategoryTag category={cat} size="sm" /> : <span className="text-dense text-ink-secondary">{kindLabel[b.kind]}</span>}</Td>
                  <Td muted>
                    {b.isLeaf ? stopReasonLabel(b.stop_reason) ?? '' : ''}
                    {b.isLeaf && b.chain_status === 'documentary_chain_broken' && (
                      <span className="ml-1 text-warn" title="Documentary chain broken after cash withdrawal">
                        chain broken
                      </span>
                    )}
                  </Td>
                  <Td>
                    <Hash value={b.block_hash} label={`block ${b.lot_ref}`} head={6} tail={6} />
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      </TableContainer>
    </div>
  );
});
