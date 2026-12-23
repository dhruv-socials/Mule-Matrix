/**
 * Alerts: the screening queue. Accounts flagged by the red-flag typologies, with a detail pane that
 * shows the score and band, each typology's code, label and evidence, and the innocent behaviour it
 * can be confused with. Investigate opens the Flow graph of the case that reached the account, with
 * the account's trail selected; when no case has reached it, a case can be opened from one of its
 * transfers. Replaces the old Screening page.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Bell, Info } from 'lucide-react';
import type { PageProps } from '../app/routes';
import { api, errorMessage } from '../api/client';
import type { RedFlagIndicator, ScreeningCandidate, ScreeningPatternDetail, ScreeningResponse } from '../types';
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  InlineMessage,
  Input,
  KeyValueList,
  LoadingBlock,
  Money,
  PageHeader,
  Panel,
  RiskBadge,
  Select,
  Table,
  TableContainer,
  TableMessageRow,
  Td,
  Th,
  Tr,
  channelLabel,
  formatDateTime,
  inr,
  toScore,
  useSort,
  useToast,
} from '../components/ui';
import { TYPOLOGY_ORDER, toCode, typology } from '../components/cases/typologies';
import { leafThroughAccount } from '../components/cases/navLink';

interface DetectedTypology {
  code: string;
  label: string;
  meaning: string;
  lookalike: string;
  /** The account type makes the innocent explanation more likely */
  lookalikeRisk: boolean;
  score: number;
  evidence: string[];
  source: string;
  /** Rule points from the explainable score, when the API sends them */
  points?: number;
}

function detectedTypologies(c: ScreeningCandidate): DetectedTypology[] {
  const byCode = new Map<string, RedFlagIndicator>();
  for (const ind of c.indicators ?? []) if (ind?.code) byCode.set(ind.code, ind);
  const details: ScreeningPatternDetail[] = (c.pattern_details ?? []).filter((p) => p.detected);
  const rows: DetectedTypology[] = details.map((p) => {
    const code = toCode(p.code ?? p.pattern_id ?? '');
    const copy = typology(code);
    const ind = byCode.get(code) ?? p.indicator ?? null;
    return {
      code,
      label: ind?.label || copy.label || p.name || code,
      meaning: copy.meaning || p.description || '',
      lookalike: copy.lookalike,
      lookalikeRisk: Boolean(p.lookalike_risk),
      score: toScore(p.score ?? 0),
      evidence: ind?.evidence ?? [],
      source: ind?.source ?? '',
      points: ind?.points,
    };
  });
  // Codes without a pattern detail (older responses)
  for (const id of c.detected_patterns) {
    const code = toCode(id);
    if (rows.some((r) => r.code === code)) continue;
    const copy = typology(code);
    const ind = byCode.get(code);
    rows.push({
      code,
      label: ind?.label || copy.label,
      meaning: copy.meaning,
      lookalike: copy.lookalike,
      lookalikeRisk: false,
      score: 0,
      evidence: ind?.evidence ?? [],
      source: ind?.source ?? '',
      points: ind?.points,
    });
  }
  return rows.sort((a, b) => b.score - a.score);
}

const codesOf = (c: ScreeningCandidate) => c.detected_patterns.map(toCode);

export const AlertsPage: React.FC<PageProps> = (props) => {
  const { onNavigate, dataVersion, role } = props;
  const toast = useToast();

  const [data, setData] = useState<ScreeningResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState<string>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [investigating, setInvestigating] = useState<string | null>(null);
  const [investigateError, setInvestigateError] = useState<string | null>(null);
  const [openCaseFor, setOpenCaseFor] = useState<ScreeningCandidate | null>(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    api
      .getScreeningCandidates()
      .then((r) => alive && setData(r))
      .catch((err) => alive && setError(errorMessage(err)));
    return () => {
      alive = false;
    };
  }, [dataVersion, reload]);

  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const c of data?.candidates ?? []) for (const code of codesOf(c)) out[code] = (out[code] ?? 0) + 1;
    return out;
  }, [data]);

  const filtered = useMemo(
    () => (data?.candidates ?? []).filter((c) => filter === 'ALL' || codesOf(c).includes(filter)),
    [data, filter]
  );

  const { sorted, sortState, toggle } = useSort<ScreeningCandidate, 'account' | 'bank' | 'count' | 'score'>(
    filtered,
    {
      account: (c: ScreeningCandidate) => c.pseudo_id,
      bank: (c: ScreeningCandidate) => c.bank_code,
      count: (c: ScreeningCandidate) => c.detected_patterns.length,
      score: (c: ScreeningCandidate) => c.behavioral_score,
    },
    { key: 'score', dir: 'descending' }
  );

  // Keep a selection inside the filtered list
  useEffect(() => {
    if (sorted.length === 0) return;
    if (!selectedId || !sorted.some((c) => c.account_id === selectedId)) setSelectedId(sorted[0].account_id);
  }, [sorted, selectedId]);

  const selected = sorted.find((c) => c.account_id === selectedId) ?? null;

  const investigate = useCallback(
    async (c: ScreeningCandidate) => {
      setInvestigating(c.account_id);
      setInvestigateError(null);
      try {
        const cases = await api.getCases();
        for (const cs of cases) {
          const assessments = await api.getCaseAssessments(cs.id).catch(() => []);
          const hit = assessments.find((a) => a.account_pseudo_id === c.pseudo_id);
          if (!hit) continue;
          const leaf = await api
            .getTraceTree(hit.trace_run_id)
            .then((t) => leafThroughAccount(t.root, c.pseudo_id))
            .catch(() => null);
          onNavigate({ view: 'flow', caseId: cs.id, runId: hit.trace_run_id, leafId: leaf?.lot_id ?? null });
          return;
        }
        setOpenCaseFor(c);
      } catch (err) {
        setInvestigateError(`Could not look up the cases for ${c.pseudo_id}: ${errorMessage(err)}`);
      } finally {
        setInvestigating(null);
      }
    },
    [onNavigate]
  );

  const header = (
    <PageHeader
      title="Alerts"
      subtitle="Accounts flagged by the screening typologies. Each flag is a reason to look, not a finding: every typology names the innocent behaviour it can be confused with."
    />
  );

  if (error) {
    return (
      <div>
        {header}
        <InlineMessage
          tone="danger"
          title="Could not load the screening alerts"
          action={
            <Button size="sm" onClick={() => setReload((v) => v + 1)}>
              Try again
            </Button>
          }
        >
          {error}
        </InlineMessage>
      </div>
    );
  }

  if (data === null) {
    return (
      <div>
        {header}
        <LoadingBlock label="Screening accounts" rows={6} />
      </div>
    );
  }

  if (data.candidates.length === 0) {
    return (
      <div>
        {header}
        <EmptyState
          icon={Bell}
          title="No accounts flagged"
          description={`All ${data.total_screened_accounts.toLocaleString('en-IN')} screened accounts passed every typology. New transfers from the bank simulator are screened the next time this view loads.`}
        />
      </div>
    );
  }

  return (
    <div>
      {header}

      {investigateError && (
        <InlineMessage tone="danger" className="mb-4" onDismiss={() => setInvestigateError(null)}>
          {investigateError}
        </InlineMessage>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <section aria-labelledby="alerts-queue-title" className="min-w-0">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <h2 id="alerts-queue-title" className="text-title font-medium text-ink">
              <span className="num">{data.total_flagged_candidates.toLocaleString('en-IN')}</span> flagged of{' '}
              <span className="num">{data.total_screened_accounts.toLocaleString('en-IN')}</span> screened accounts
            </h2>
            <Field label="Typology" className="w-64">
              {(p) => (
                <Select {...p} value={filter} onChange={(e) => setFilter(e.target.value)}>
                  <option value="ALL">All typologies ({data.candidates.length})</option>
                  {TYPOLOGY_ORDER.map((code) => (
                    <option key={code} value={code} disabled={!counts[code]}>
                      {code} {typology(code).label} ({counts[code] ?? 0})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>

          <TableContainer label="Screening alerts">
            <Table>
              <thead>
                <tr>
                  <Th sort={sortState('account')} onSort={() => toggle('account')}>
                    Account
                  </Th>
                  <Th sort={sortState('bank')} onSort={() => toggle('bank')}>
                    Bank
                  </Th>
                  <Th sort={sortState('count')} onSort={() => toggle('count')}>
                    Typologies
                  </Th>
                  <Th sort={sortState('score')} onSort={() => toggle('score')}>
                    Score
                  </Th>
                </tr>
              </thead>
              <tbody>
                {sorted.length === 0 ? (
                  <TableMessageRow colSpan={4}>No account matches this typology.</TableMessageRow>
                ) : (
                  sorted.map((c) => {
                    const isSel = c.account_id === selectedId;
                    return (
                      <Tr
                        key={c.account_id}
                        selected={isSel}
                        interactive
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('button,a')) return;
                          setSelectedId(c.account_id);
                        }}
                      >
                        <Td className="whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setSelectedId(c.account_id)}
                            aria-current={isSel ? 'true' : undefined}
                            className="id rounded-tag text-left font-medium text-ink underline decoration-n-400 underline-offset-2 hover:decoration-n-900"
                          >
                            {c.pseudo_id}
                            <span className="sr-only">, show details</span>
                          </button>
                        </Td>
                        <Td muted className="whitespace-nowrap">
                          {c.bank_code}
                        </Td>
                        <Td>
                          <span className="flex flex-wrap gap-1">
                            {codesOf(c).map((code) => (
                              <Badge key={code} tone="outline" size="sm" className="font-mono" title={typology(code).label}>
                                {code}
                              </Badge>
                            ))}
                          </span>
                        </Td>
                        <Td className="whitespace-nowrap">
                          <RiskBadge score={toScore(c.behavioral_score)} size="sm" />
                        </Td>
                      </Tr>
                    );
                  })
                )}
              </tbody>
            </Table>
          </TableContainer>
        </section>

        <div className="min-w-0 lg:sticky lg:top-4 lg:self-start">
          {selected ? (
            <AlertDetail
              candidate={selected}
              busy={investigating === selected.account_id}
              onInvestigate={() => investigate(selected)}
            />
          ) : (
            <Panel title="Alert detail">
              <p className="text-body text-ink-secondary">Choose an account to see why it was flagged.</p>
            </Panel>
          )}
        </div>
      </div>

      <OpenCaseDialog
        candidate={openCaseFor}
        createdBy={role}
        onClose={() => setOpenCaseFor(null)}
        onCreated={(caseId, ref) => {
          setOpenCaseFor(null);
          toast.success(`Case ${ref} opened`, 'Run a trace from the Flow graph to follow the transfer.');
          onNavigate({ view: 'flow', caseId });
        }}
      />
    </div>
  );
};

const AlertDetail: React.FC<{ candidate: ScreeningCandidate; busy: boolean; onInvestigate: () => void }> = ({
  candidate: c,
  busy,
  onInvestigate,
}) => {
  const rows = useMemo(() => detectedTypologies(c), [c]);
  return (
    <Panel
      title={c.pseudo_id}
      description={`${c.bank_name}, ${c.account_type.toLowerCase()} account`}
    >
      <KeyValueList
        labelWidth="40%"
        items={[
          { label: 'Score', value: <RiskBadge score={toScore(c.behavioral_score)} /> },
          { label: 'Balance', value: <Money value={c.current_balance} /> },
          { label: 'Typologies', value: <span className="num">{rows.length}</span> },
        ]}
      />

      <details className="mt-4 rounded-control border border-line px-3 py-2">
        <summary className="cursor-pointer text-dense font-medium text-ink">Why flagged</summary>
        <ul className="mt-2 divide-y divide-line text-dense">
          {rows.map((t) => (
            <li key={t.code} className="flex items-baseline justify-between gap-2 py-1.5">
              <span className="min-w-0 text-ink">
                {t.label} <span className="font-mono text-meta text-ink-muted">{t.code}</span>
              </span>
              <span className="num shrink-0 text-ink-secondary">{t.points != null ? `+${t.points}` : 'no points'}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-meta text-ink-muted">Indicators are grounds for suspicion, not proof.</p>
      </details>

      <ol className="mt-5 space-y-5 border-t border-line pt-5">
        {rows.map((t) => (
          <li key={t.code}>
            <h3 className="flex flex-wrap items-center gap-2">
              <Badge tone="outline" className="font-mono">
                {t.code}
              </Badge>
              <span className="text-body font-medium text-ink">{t.label}</span>
              {t.score > 0 && <span className="num text-dense text-ink-secondary">score {t.score}</span>}
            </h3>
            {t.meaning && <p className="mt-1.5 text-dense text-ink-secondary">{t.meaning}</p>}

            {t.evidence.length > 0 ? (
              <div className="mt-2">
                <h4 className="text-meta font-medium text-ink-secondary">Evidence</h4>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-dense text-ink">
                  {t.evidence.slice(0, 4).map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
                {t.evidence.length > 4 && (
                  <p className="mt-1 text-meta text-ink-muted">and {t.evidence.length - 4} more matching transfers</p>
                )}
              </div>
            ) : (
              <p className="mt-2 text-dense text-ink-muted">No evidence lines were recorded for this typology.</p>
            )}

            {t.lookalike && (
              <div className="mt-2 rounded-control bg-raised px-3 py-2">
                <p className="text-dense text-ink">
                  <span className="font-medium">Could also be: </span>
                  {t.lookalike}
                </p>
                {t.lookalikeRisk && (
                  <p className="mt-1 flex items-start gap-1.5 text-meta text-ink-secondary">
                    <Info className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    The account type makes this innocent explanation more likely.
                  </p>
                )}
              </div>
            )}
            {t.source && <p className="mt-1.5 text-meta text-ink-muted">{t.source}</p>}
          </li>
        ))}
      </ol>

      <div className="mt-6 border-t border-line pt-4">
        <Button variant="primary" iconRight={ArrowRight} loading={busy} onClick={onInvestigate} className="w-full">
          Investigate<span className="sr-only">{` ${c.pseudo_id}`}</span>
        </Button>
        <p className="mt-2 text-meta text-ink-muted">
          Opens the Flow graph of the case that reached this account, with its trail selected.
        </p>
      </div>
    </Panel>
  );
};

/** Shown when no traced case has reached the account: open a case from one of its transfers. */
const OpenCaseDialog: React.FC<{
  candidate: ScreeningCandidate | null;
  createdBy: string;
  onClose: () => void;
  onCreated: (caseId: string, caseRef: string) => void;
}> = ({ candidate, createdBy, onClose, onCreated }) => {
  const seeds = useMemo(() => {
    if (!candidate) return [];
    // Credits into the account first: they are the transfers that brought money in
    return [...candidate.potential_seeds].sort(
      (a, b) =>
        Number(b.receiver_pseudo_id === candidate.pseudo_id) - Number(a.receiver_pseudo_id === candidate.pseudo_id)
    );
  }, [candidate]);
  const [seedRef, setSeedRef] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!candidate) return;
    setSeedRef(seeds[0]?.transaction_ref ?? '');
    setTitle(`Screening alert on ${candidate.pseudo_id}`);
    setError(null);
  }, [candidate, seeds]);

  const submit = async () => {
    if (!candidate) return;
    if (!title.trim()) {
      setError('Enter a case title.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await api.createCase({
        title: title.trim(),
        description: `Opened from a screening alert on ${candidate.pseudo_id} (${codesOf(candidate).join(', ')}).`,
        seed_transaction_ref: seedRef || undefined,
        created_by: createdBy,
      });
      onCreated(created.id, created.case_ref);
    } catch (err) {
      setError(`The case was not opened: ${errorMessage(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={candidate !== null}
      onClose={() => !busy && onClose()}
      title="No case has reached this account yet"
      description={
        candidate
          ? `No traced case includes ${candidate.pseudo_id}. Open a case with one of its transfers as the seed, then trace it.`
          : undefined
      }
      dismissible={!busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={submit} disabled={seeds.length === 0}>
            Open case
          </Button>
        </>
      }
    >
      {candidate && (
        <div className="space-y-4">
          <Field label="Case title" error={error && !title.trim() ? error : undefined}>
            {(p) => <Input {...p} value={title} onChange={(e) => setTitle(e.target.value)} />}
          </Field>
          {seeds.length > 0 ? (
            <Field label="Seed transfer" hint="The trace starts from this transfer and follows the money forward.">
              {(p) => (
                <Select {...p} value={seedRef} onChange={(e) => setSeedRef(e.target.value)}>
                  {seeds.map((s) => (
                    <option key={s.id} value={s.transaction_ref}>
                      {s.transaction_ref}: {inr(s.amount)} {channelLabel(s.channel)},{' '}
                      {s.receiver_pseudo_id === candidate.pseudo_id ? `from ${s.sender_pseudo_id}` : `to ${s.receiver_pseudo_id}`},{' '}
                      {formatDateTime(s.timestamp, { seconds: false })}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : (
            <InlineMessage tone="warning" live="none">
              This account has no posted transfers to start a trace from.
            </InlineMessage>
          )}
          {error && title.trim() && (
            <InlineMessage tone="danger">{error}</InlineMessage>
          )}
        </div>
      )}
    </Dialog>
  );
};

export default AlertsPage;
