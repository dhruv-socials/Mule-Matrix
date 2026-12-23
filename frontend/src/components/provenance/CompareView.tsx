/**
 * Compare view: one trace run per allocation policy, then a policy x off-ramp matrix.
 * Each column opens its run in the tree.
 */
import React, { useState } from 'react';
import { GitCompareArrows } from 'lucide-react';
import { api, errorMessage } from '../../api/client';
import type { EndpointCategory, TraceCompareResponse, TraceRunSummary } from '../../types';
import {
  Button,
  CategoryTag,
  CATEGORY_ORDER,
  EmptyState,
  Hash,
  InlineMessage,
  inr,
  policyLabel,
  policyShort,
  Table,
  TableContainer,
  Td,
  Th,
  Tr,
  toNumber,
  useToast,
} from '../ui';

export interface CompareViewProps {
  caseId: string;
  /** Run whose settings (hops, window, minimum) the comparison reuses */
  baseRun: TraceRunSummary | null;
  onOpenRun: (runId: string) => void;
  onRunsCreated: () => void;
}

export const CompareView: React.FC<CompareViewProps> = ({ caseId, baseRun, onOpenRun, onRunsCreated }) => {
  const toast = useToast();
  const [result, setResult] = useState<TraceCompareResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await api.compareTracePolicies(caseId, {
        max_hops: baseRun?.max_hops ?? 10,
        window_start: baseRun?.window_start ?? null,
        window_end: baseRun?.window_end ?? null,
        min_amount: baseRun?.min_amount ?? '0.00',
      });
      setResult(res);
      onRunsCreated();
      toast.success('Policies compared', `${res.runs.length} new trace runs were created, one per policy.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const settings = baseRun
    ? `${baseRun.max_hops} hops, minimum ${inr(baseRun.min_amount)}${baseRun.window_start || baseRun.window_end ? ', same time window' : ''}`
    : '10 hops, no minimum';

  const intro = (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-section font-medium text-ink">Compare allocation policies</h2>
        <p className="mt-0.5 max-w-[720px] text-dense text-ink-secondary">
          Runs the trace once per policy (FIFO, LIFO, proportional and LIBR) with the selected run&apos;s settings ({settings}), then
          shows where the money ends up under each. This creates four new trace runs.
        </p>
      </div>
      <Button variant={result ? 'secondary' : 'primary'} icon={GitCompareArrows} loading={running} disabled={running} onClick={run}>
        {result ? 'Run the comparison again' : 'Run comparison'}
      </Button>
    </div>
  );

  if (!result) {
    return (
      <div className="min-h-0 flex-1 space-y-4 overflow-auto">
        {intro}
        {error && (
          <InlineMessage tone="danger" title="The comparison did not run">
            {error}
          </InlineMessage>
        )}
        {!error && (
          <EmptyState
            icon={GitCompareArrows}
            title={running ? 'Running four traces' : 'No comparison yet'}
            description={
              running
                ? 'Each policy is traced from the seed transfer. This can take a few seconds.'
                : 'Run the comparison to see how much each policy attributes to each off-ramp.'
            }
          />
        )}
      </div>
    );
  }

  const categories = [...result.categories].sort(
    (a, b) => CATEGORY_ORDER.indexOf(a as EndpointCategory) - CATEGORY_ORDER.indexOf(b as EndpointCategory)
  );
  const amountOf = (runIdx: number, cat: string) =>
    toNumber(result.runs[runIdx].by_category.find((c) => c.category === cat)?.amount);

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-auto pb-4">
      {intro}
      {error && (
        <InlineMessage tone="danger" title="The comparison did not run">
          {error}
        </InlineMessage>
      )}
      <TableContainer label="Attributed amount by policy and off-ramp">
        <Table compact>
          <caption className="sr-only">
            Amount attributed to each off-ramp under each allocation policy. The spread column is the largest minus the smallest
            amount across policies.
          </caption>
          <thead>
            <tr>
              <Th>Off-ramp</Th>
              {result.runs.map((r) => (
                <Th key={r.run_id} numeric>
                  <span title={policyLabel(r.policy)}>{policyShort(r.policy)}</span>
                </Th>
              ))}
              <Th numeric>Spread</Th>
            </tr>
          </thead>
          <tbody>
            {categories.map((cat) => {
              const vals = result.runs.map((_, i) => amountOf(i, cat));
              const spread = Math.max(...vals) - Math.min(...vals);
              return (
                <Tr key={cat}>
                  <Td>
                    <CategoryTag category={cat} size="sm" />
                  </Td>
                  {vals.map((v, i) => (
                    <Td key={result.runs[i].run_id} numeric>
                      {v === 0 ? <span className="text-ink-muted">{inr(0)}</span> : inr(v)}
                    </Td>
                  ))}
                  <Td numeric className={spread > 0 ? 'font-medium' : 'text-ink-muted'}>
                    {inr(spread)}
                  </Td>
                </Tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="td text-left font-medium">
                Total
              </th>
              {result.runs.map((r) => (
                <Td key={r.run_id} numeric className="font-medium">
                  {inr(r.total)}
                </Td>
              ))}
              <Td />
            </tr>
            <tr>
              <th scope="row" className="td text-left font-normal text-ink-secondary">
                Run
              </th>
              {result.runs.map((r) => (
                <Td key={r.run_id} numeric>
                  <div className="flex flex-col items-end gap-1 py-1">
                    <Hash value={r.merkle_root} kind="Merkle root" label={`the ${policyShort(r.policy)} run`} head={6} tail={4} />
                    <Button size="xs" variant="ghost" onClick={() => onOpenRun(r.run_id)}>
                      Open {policyShort(r.policy)} run
                    </Button>
                  </div>
                </Td>
              ))}
              <Td />
            </tr>
          </tfoot>
        </Table>
      </TableContainer>
    </div>
  );
};
