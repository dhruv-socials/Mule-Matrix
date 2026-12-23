/**
 * Off-ramps view: exposure by category (direct and indirect), freeze recommendations from the
 * retained balances, and every endpoint with its pseudonymous account.
 */
import React, { useEffect, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import type { EndpointObservation, ExposureResponse, HoldRecommendation } from '../../types';
import {
  Button,
  CategoryTag,
  InlineMessage,
  inr,
  LoadingBlock,
  pct,
  sumMoney,
  Table,
  TableContainer,
  TableMessageRow,
  Td,
  Th,
  Tr,
  categoryMeta,
  CATEGORY_ORDER,
  toNumber,
  useSort,
} from '../ui';

export interface OfframpsViewProps {
  caseId: string;
  runId: string;
  leafId: string | null;
  /** Lot ids that are leaves of the loaded tree (rows for other lots cannot open a trail) */
  leafIds: Set<string>;
  onSelectLeaf: (lotId: string) => void;
}

interface Data {
  exposure: ExposureResponse;
  holds: HoldRecommendation[];
  endpoints: EndpointObservation[];
}

export const OfframpsView: React.FC<OfframpsViewProps> = ({ caseId, runId, leafId, leafIds, onSelectLeaf }) => {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    Promise.all([api.getExposure(runId), api.getHolds(runId), api.getCaseEndpoints(caseId, runId)])
      .then(([exposure, holds, endpoints]) => {
        if (!cancelled) setData({ exposure, holds, endpoints });
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [caseId, runId, attempt]);

  const endpoints = data?.endpoints ?? [];
  const { sorted, sortState, toggle } = useSort<EndpointObservation, 'category' | 'amount' | 'account'>(
    endpoints,
    {
      category: (e) => CATEGORY_ORDER.indexOf(e.category),
      amount: (e) => toNumber(e.attributed_amount),
      account: (e) => e.account_pseudo_id ?? '',
    },
    { key: 'amount', dir: 'descending' }
  );

  if (error) {
    return (
      <InlineMessage
        tone="danger"
        title="Could not load the off-ramps"
        action={
          <Button size="sm" onClick={() => setAttempt((a) => a + 1)}>
            Retry
          </Button>
        }
      >
        {error}
      </InlineMessage>
    );
  }
  if (!data) return <LoadingBlock label="Loading off-ramps" rows={6} />;

  const exp = [...data.exposure.by_category].sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category));
  const expTotals = {
    direct: sumMoney(exp.map((r) => r.direct)),
    indirect: sumMoney(exp.map((r) => r.indirect)),
    total: sumMoney(exp.map((r) => r.total)),
  };
  const origin = toNumber(data.exposure.origin_amount);
  const holdTotal = sumMoney(data.holds.map((h) => h.amount_to_hold));

  return (
    <div className="min-h-0 flex-1 space-y-6 overflow-auto pb-4">
      <section aria-labelledby="exp-h">
        <h2 id="exp-h" className="mb-1 text-section font-medium text-ink">
          Exposure by off-ramp
        </h2>
        <p className="mb-3 text-dense text-ink-secondary">
          Direct means the money reached the off-ramp within one hop of the seed transfer. Indirect means two hops or more.
        </p>
        <TableContainer label="Exposure by off-ramp">
          <Table compact>
            <thead>
              <tr>
                <Th>Off-ramp</Th>
                <Th>What it means</Th>
                <Th numeric>Direct</Th>
                <Th numeric>Indirect</Th>
                <Th numeric>Total</Th>
                <Th numeric>Of origin</Th>
              </tr>
            </thead>
            <tbody>
              {exp.length === 0 && <TableMessageRow colSpan={6}>No off-ramps recorded for this run.</TableMessageRow>}
              {exp.map((r) => (
                <Tr key={r.category}>
                  <Td>
                    <CategoryTag category={r.category} size="sm" />
                  </Td>
                  <Td muted className="text-dense">
                    {categoryMeta(r.category).groupMeta.meaning}
                  </Td>
                  <Td numeric>{inr(r.direct)}</Td>
                  <Td numeric>{inr(r.indirect)}</Td>
                  <Td numeric className="font-medium">
                    {inr(r.total)}
                  </Td>
                  <Td numeric muted>
                    {pct(r.pct)}
                  </Td>
                </Tr>
              ))}
            </tbody>
            {exp.length > 0 && (
              <tfoot>
                <tr>
                  <th scope="row" className="td text-left font-medium" colSpan={2}>
                    Total
                  </th>
                  <Td numeric className="font-medium">
                    {inr(expTotals.direct)}
                  </Td>
                  <Td numeric className="font-medium">
                    {inr(expTotals.indirect)}
                  </Td>
                  <Td numeric className="font-medium">
                    {inr(expTotals.total)}
                  </Td>
                  <Td numeric muted>
                    {origin > 0 ? pct((expTotals.total / origin) * 100) : ''}
                  </Td>
                </tr>
              </tfoot>
            )}
          </Table>
        </TableContainer>
      </section>

      <section aria-labelledby="holds-h">
        <h2 id="holds-h" className="mb-1 text-section font-medium text-ink">
          Freeze recommendations
        </h2>
        <p className="mb-3 text-dense text-ink-secondary">
          Traced money still sitting in an account, capped at the account&apos;s current balance.
          {data.holds.length > 0 && (
            <>
              {' '}
              Total to hold: <span className="num font-medium text-ink">{inr(holdTotal)}</span>.
            </>
          )}
        </p>
        <TableContainer label="Freeze recommendations">
          <Table compact>
            <thead>
              <tr>
                <Th>Account</Th>
                <Th>Bank</Th>
                <Th numeric>Amount to hold</Th>
                <Th numeric>Current balance</Th>
                <Th>Basis</Th>
              </tr>
            </thead>
            <tbody>
              {data.holds.length === 0 && (
                <TableMessageRow colSpan={5}>No traced money is still held in an account, so there is nothing to freeze.</TableMessageRow>
              )}
              {data.holds.map((h) => (
                <Tr key={h.pseudo_id}>
                  <Td mono>{h.pseudo_id}</Td>
                  <Td mono muted>
                    {h.bank_code ?? ''}
                  </Td>
                  <Td numeric className="font-medium">
                    {inr(h.amount_to_hold)}
                  </Td>
                  <Td numeric muted>
                    {inr(h.current_balance)}
                  </Td>
                  <Td muted>Retained balance</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableContainer>
      </section>

      <section aria-labelledby="ep-h">
        <h2 id="ep-h" className="mb-1 text-section font-medium text-ink">
          Endpoints
        </h2>
        <p className="mb-3 text-dense text-ink-secondary">
          Each branch ends at the last thing the participating banks can see. Select a row to show its trail.
        </p>
        <TableContainer label="Endpoints" maxHeight={480}>
          <Table compact>
            <thead>
              <tr>
                <Th sort={sortState('category')} onSort={() => toggle('category')}>
                  Off-ramp
                </Th>
                <Th sort={sortState('account')} onSort={() => toggle('account')}>
                  Account
                </Th>
                <Th numeric sort={sortState('amount')} onSort={() => toggle('amount')}>
                  Attributed
                </Th>
                <Th>Last transfer</Th>
                <Th>Why tracing stopped</Th>
                <Th>
                  <span className="sr-only">Trail</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 && <TableMessageRow colSpan={6}>No endpoints recorded for this run.</TableMessageRow>}
              {sorted.map((e) => {
                const canOpen = leafIds.has(e.lot_id);
                return (
                  <Tr
                    key={e.id}
                    selected={e.lot_id === leafId}
                    interactive={canOpen}
                    onClick={canOpen ? () => onSelectLeaf(e.lot_id) : undefined}
                  >
                    <Td>
                      <CategoryTag category={e.category} size="sm" />
                    </Td>
                    <Td mono>{e.account_pseudo_id ?? 'Unknown account'}</Td>
                    <Td numeric className="font-medium">
                      {inr(e.attributed_amount)}
                    </Td>
                    <Td mono muted>
                      {e.last_transaction_ref ?? 'Balance at end of window'}
                    </Td>
                    <Td muted className="max-w-[360px] text-dense">
                      {e.reason}
                    </Td>
                    <Td>
                      {canOpen && (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            onSelectLeaf(e.lot_id);
                          }}
                          aria-label={`Show trail to ${categoryMeta(e.category).label} at ${e.account_pseudo_id ?? 'unknown account'}`}
                        >
                          Show trail
                        </Button>
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        </TableContainer>
      </section>
    </div>
  );
};
