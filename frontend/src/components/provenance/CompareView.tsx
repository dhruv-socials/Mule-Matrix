/**
 * Compare view: one trace run per allocation policy, then a policy x off-ramp matrix.
 * Each column opens its run in the tree.
 */
import React, { useState } from 'react';
import { GitCompareArrows } from 'lucide-react';
import { api, errorMessage } from '../../api/client';
import type { CompareRow, EndpointCategory, TraceCompareResponse, TraceRunSummary } from '../../types';
import {
  Button,
  CategoryTag,
  CATEGORY_ORDER,
  EmptyState,
  Hash,
  InlineMessage,
  inr,
  Money,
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

/** Fallback when the server sends no rows: min, max and spread from integer paise, strings kept for display. */
function deriveRows(result: TraceCompareResponse): CompareRow[] {
  const cats = new Set<string>(result.categories);
  const paise = (v: string | undefined) => Math.round(toNumber(v) * 100);
  const fmt = (p: number) => (p / 100).toFixed(2);
  return [...cats].map((cat) => {
    const amounts: Record<string, string> = {};
    result.runs.forEach((r) => {
      amounts[r.policy] = r.by_category.find((c) => c.category === cat)?.amount ?? '0.00';
    });
    const entries = Object.entries(amounts);
    let min = entries[0];
    let max = entries[0];
    entries.forEach((e) => {
      if (paise(e[1]) < paise(min[1])) min = e;
      if (paise(e[1]) > paise(max[1])) max = e;
    });
    const spread = paise(max[1]) - paise(min[1]);
    return {
      category: cat as EndpointCategory,
      amounts,
      min: min[1],
      max: max[1],
      spread: fmt(spread),
      conservative_policy: min[0],
      sensitivity: paise(max[1]) ? (spread / paise(max[1])).toFixed(4) : '0.0000',
    };
  });
}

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

  const policies = result.runs.map((r) => r.policy as string);
  const allRows: CompareRow[] = result.rows ?? deriveRows(result);
  const HIDDEN = new Set(['RETAINED_BALANCE', 'NO_FURTHER_RECORD']);
  const rows = allRows
    .filter((r) => !HIDDEN.has(r.category))
    .sort(
      (a, b) =>
        toNumber(b.spread) - toNumber(a.spread) ||
        CATEGORY_ORDER.indexOf(a.category as EndpointCategory) - CATEGORY_ORDER.indexOf(b.category as EndpointCategory)
    );
  const hasBounds = result.floor != null && result.ceiling != null;

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-auto pb-4">
      {intro}
      {error && (
        <InlineMessage tone="danger" title="The comparison did not run">
          {error}
        </InlineMessage>
      )}
      {hasBounds && (
        <div className="rounded-card border border-line bg-surface px-4 py-3">
          <p className="text-body text-ink">
            Defensible floor <Money value={result.floor} className="font-medium" /> - ceiling{' '}
            <Money value={result.ceiling} className="font-medium" />
          </p>
          <p className="mt-1 max-w-[720px] text-dense text-ink-secondary">
            Agencies lead with the most conservative figure, the lowest amount any policy attributes to each off-ramp. Quote the
            floor first and give the ceiling as the upper bound.
          </p>
        </div>
      )}
      <TableContainer label="Attributed amount by policy and off-ramp">
        <Table compact>
          <caption className="sr-only">
            Amount attributed to each off-ramp under each allocation policy, with the minimum, maximum and spread. Rows with the
            largest spread come first. The lowest amount in each row is bold.
          </caption>
          <thead>
            <tr>
              <Th>Off-ramp</Th>
              {result.runs.map((r) => (
                <Th key={r.run_id} numeric>
                  <span title={policyLabel(r.policy)}>{policyShort(r.policy)}</span>
                </Th>
              ))}
              <Th numeric>Min</Th>
              <Th numeric>Max</Th>
              <Th numeric>Spread</Th>
              <Th>Conservative</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const spreadPositive = toNumber(row.spread) > 0;
              return (
                <Tr key={row.category}>
                  <Td>
                    <CategoryTag category={row.category} size="sm" />
                  </Td>
                  {policies.map((p) => {
                    const v = row.amounts[p];
                    const isMin = p === row.conservative_policy;
                    return (
                      <Td key={p} numeric className={isMin ? 'font-semibold text-ink' : undefined}>
                        {v == null ? <span className="text-ink-muted">–</span> : <Money value={v} />}
                      </Td>
                    );
                  })}
                  <Td numeric className="font-semibold">
                    <Money value={row.min} />
                  </Td>
                  <Td numeric>
                    <Money value={row.max} />
                  </Td>
                  <Td numeric className={spreadPositive ? 'font-medium' : 'text-ink-muted'}>
                    <Money value={row.spread} />
                  </Td>
                  <Td className="whitespace-nowrap">{policyShort(row.conservative_policy)}</Td>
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
              <Td colSpan={4} />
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
              <Td colSpan={4} />
            </tr>
          </tfoot>
        </Table>
      </TableContainer>
    </div>
  );
};
