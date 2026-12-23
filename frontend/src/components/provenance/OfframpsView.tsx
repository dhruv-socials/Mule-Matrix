/**
 * Off-ramps view: exposure by category (direct and indirect), freeze recommendations from the
 * retained balances, and every endpoint with its pseudonymous account.
 */
import React, { useEffect, useState } from 'react';
import { api, errorMessage, saveDownload } from '../../api/client';
import type {
  CfcfrmsActionType,
  CfcfrmsExport,
  EndpointObservation,
  ExposureResponse,
  HoldRecommendation,
} from '../../types';
import {
  Badge,
  Button,
  copyText,
  Money,
  useToast,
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
                <Th>Layer</Th>
                <Th>Account</Th>
                <Th>Bank</Th>
                <Th numeric>Recommended hold</Th>
                <Th numeric>Current balance</Th>
                <Th>Why this amount</Th>
              </tr>
            </thead>
            <tbody>
              {data.holds.length === 0 && (
                <TableMessageRow colSpan={6}>No traced money is still held in an account, so there is nothing to freeze.</TableMessageRow>
              )}
              {data.holds.map((h) => (
                <Tr key={h.pseudo_id}>
                  <Td>{h.layer_label ? <Badge size="sm">{h.layer_label}</Badge> : null}</Td>
                  <Td mono>{h.pseudo_id}</Td>
                  <Td mono muted>
                    {h.bank_code ?? ''}
                  </Td>
                  <Td numeric className="font-medium">
                    <Money value={h.recommended_hold ?? h.amount_to_hold} title={capBasisText(h.hold_cap_basis ?? h.basis)} />
                    <div className="text-dense font-normal text-ink-secondary">{capBasisText(h.hold_cap_basis ?? h.basis)}</div>
                  </Td>
                  <Td numeric muted>
                    <Money value={h.current_balance} />
                  </Td>
                  <Td className="max-w-[380px] text-dense">
                    {h.over_freeze && (
                      <p className="text-warning">
                        Hold only <Money value={h.recommended_hold ?? h.amount_to_hold} />. Release <Money value={h.release_amount} />; whole-account
                        freezes are routinely set aside.
                      </p>
                    )}
                    {h.rationale && <p className="text-ink-secondary">{h.rationale}</p>}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableContainer>
      </section>

      <CfcfrmsSection runId={runId} />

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

const CAP_BASIS: Record<string, string> = {
  traced_lots: 'Capped at the traced amount',
  balance: 'Capped at the current balance',
  reported_amount: 'Capped at the reported loss',
  RETAINED_BALANCE: 'Retained balance',
};
const capBasisText = (b?: string | null) => (b ? CAP_BASIS[b] ?? b : '');

const ACTION_LABEL: Record<CfcfrmsActionType, string> = {
  HOLD: 'Hold funds',
  TRAIL_UPDATE_ONLY: 'Update trail only',
  VASP_HOLD_REQUEST: 'Ask exchange to hold',
  CASH_WITHDRAWN: 'Cash withdrawn',
  MERCHANT_SETTLEMENT: 'Merchant settlement',
};

const CfcfrmsSection: React.FC<{ runId: string }> = ({ runId }) => {
  const toast = useToast();
  const [exp, setExp] = useState<CfcfrmsExport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setExp(null);
    setError(null);
    api
      .getCfcfrmsExport(runId)
      .then((r) => {
        if (!cancelled) setExp(r);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [runId, attempt]);

  const copy = async (text: string) => {
    const ok = await copyText(text);
    if (ok) toast.success('Notice copied', 'Draft text is on your clipboard. Review it before sending.');
    else toast.warning('Could not copy', 'Select the notice text and copy it by hand.');
  };

  const download = async () => {
    setBusy(true);
    try {
      saveDownload(await api.downloadCfcfrmsExport(runId, 'csv'));
    } catch (err) {
      toast.error('Download failed', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="cf-h">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h2 id="cf-h" className="text-section font-medium text-ink">
          CFCFRMS actions
        </h2>
        <Badge tone="dashed" size="sm">
          Draft
        </Badge>
        <div className="ml-auto">
          <Button size="sm" onClick={download} disabled={busy || !exp || exp.actions.length === 0}>
            Download CSV
          </Button>
        </div>
      </div>
      <p className="mb-3 text-dense text-ink-secondary">
        One suggested action per account. These are drafts for your review, not filed notices.
      </p>
      {error ? (
        <InlineMessage
          tone="danger"
          title="Could not load the CFCFRMS actions"
          action={
            <Button size="sm" onClick={() => setAttempt((a) => a + 1)}>
              Retry
            </Button>
          }
        >
          {error}
        </InlineMessage>
      ) : !exp ? (
        <LoadingBlock label="Loading CFCFRMS actions" rows={3} />
      ) : (
        <TableContainer label="CFCFRMS actions">
          <Table compact>
            <thead>
              <tr>
                <Th>Layer</Th>
                <Th>Bank</Th>
                <Th>Account</Th>
                <Th>Action</Th>
                <Th numeric>Amount to hold</Th>
                <Th numeric>Refs</Th>
                <Th>
                  <span className="sr-only">Notice</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {exp.actions.length === 0 && <TableMessageRow colSpan={7}>No actions to draft for this run.</TableMessageRow>}
              {exp.actions.map((a, i) => (
                <Tr key={`${a.account_pseudonym}-${a.action_type}-${i}`}>
                  <Td>
                    <Badge size="sm">{a.layer_label}</Badge>
                  </Td>
                  <Td mono muted>
                    {a.bank_code ?? ''}
                  </Td>
                  <Td mono>{a.account_pseudonym}</Td>
                  <Td>
                    <Badge size="sm" tone={a.action_type === 'HOLD' ? 'outline' : 'neutral'} title={a.rationale}>
                      {ACTION_LABEL[a.action_type] ?? a.action_type}
                    </Badge>
                  </Td>
                  <Td numeric className="font-medium">
                    <Money value={a.amount_to_hold} />
                  </Td>
                  <Td numeric muted>
                    {a.payment_refs.length}
                  </Td>
                  <Td>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => copy(a.notice_text)}
                      aria-label={`Copy draft notice for ${a.account_pseudonym}`}
                    >
                      Copy notice
                    </Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableContainer>
      )}
    </section>
  );
};
