/**
 * Trace run history for a case. The shown run is the current selection (flame row marker); each
 * row has a real button to show that run.
 */
import React from 'react';
import type { TraceRunSummary } from '../../types';
import {
  Badge,
  Button,
  Hash,
  Table,
  TableContainer,
  Td,
  Th,
  Tr,
  formatDateTime,
  policyShort,
} from '../ui';

const statusWord: Record<string, string> = {
  COMPLETED: 'Completed',
  RUNNING: 'Running',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

export const RunHistory: React.FC<{
  runs: TraceRunSummary[];
  selectedId: string | null;
  onSelect: (runId: string) => void;
  limit?: number;
}> = ({ runs, selectedId, onSelect, limit = 8 }) => (
  <TableContainer label="Trace runs">
    <Table compact>
      <thead>
        <tr>
          <Th>Started</Th>
          <Th>Policy</Th>
          <Th>Status</Th>
          <Th numeric>Endpoints</Th>
          <Th>Merkle root</Th>
          <Th>
            <span className="sr-only">Action</span>
          </Th>
        </tr>
      </thead>
      <tbody>
        {runs.slice(0, limit).map((r) => {
          const selected = r.id === selectedId;
          return (
            <Tr key={r.id} selected={selected}>
              <Td className="num whitespace-nowrap">{formatDateTime(r.started_at, { seconds: false })}</Td>
              <Td>{policyShort(r.allocation_policy)}</Td>
              <Td>
                {r.status === 'FAILED' ? (
                  <Badge tone="danger" size="sm">
                    Failed
                  </Badge>
                ) : (
                  <span className="text-dense text-ink-secondary">{statusWord[r.status] ?? r.status}</span>
                )}
              </Td>
              <Td numeric>{r.endpoints_count}</Td>
              <Td>
                <Hash value={r.merkle_root} kind="Merkle root" label={`the run started ${formatDateTime(r.started_at)}`} empty="None" />
              </Td>
              <Td className="text-right">
                {selected ? (
                  <span className="text-dense text-flame-700">Shown</span>
                ) : (
                  <Button size="xs" variant="ghost" onClick={() => onSelect(r.id)}>
                    Show<span className="sr-only">{` run started ${formatDateTime(r.started_at)}`}</span>
                  </Button>
                )}
              </Td>
            </Tr>
          );
        })}
      </tbody>
    </Table>
  </TableContainer>
);
