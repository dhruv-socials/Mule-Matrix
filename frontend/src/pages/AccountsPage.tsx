import React, { useEffect, useMemo, useState } from 'react';
import { Play, RotateCw, Users } from 'lucide-react';
import type { PageProps } from '../app/routes';
import { api, errorMessage } from '../api/client';
import type { AccountAssessment, AssessmentCategory } from '../types';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  InlineMessage,
  LoadingBlock,
  Money,
  PageHeader,
  RiskBadge,
  RowHeader,
  Select,
  Table,
  TableContainer,
  TableMessageRow,
  Td,
  Th,
  Tr,
  categoryLabel,
  indicatorList,
  toScore,
  useSort,
  useToast,
} from '../components/ui';
import { AccountPanel } from '../components/accounts/AccountPanel';
import { IdentityRequestDialog } from '../components/graph/IdentityRequestDialog';
import { RunSelect } from '../components/graph/RunSelect';
import { useCaseRun } from '../components/graph/useCaseRun';

const CATEGORIES: AssessmentCategory[] = ['LIKELY_MULE', 'UNRESOLVED', 'LEGITIMATE_COUNTERPARTY', 'MERCHANT', 'SEED_ACCOUNT'];

type SortKey = 'account' | 'bank' | 'category' | 'score' | 'amount' | 'indicators';

const codesOf = (a: AccountAssessment) =>
  indicatorList(a.indicators && a.indicators.length ? a.indicators : a.patterns_detected).map((i) => i.code);

export const AccountsPage: React.FC<PageProps> = ({
  caseId,
  runId,
  activeCase,
  role,
  onSelectRun,
  onNavigate,
  onPendingRequestsChanged,
  dataVersion,
}) => {
  const toast = useToast();
  const caseRun = useCaseRun(caseId, runId, onSelectRun, dataVersion);
  const { shownId } = caseRun;

  const [rows, setRows] = useState<AccountAssessment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [category, setCategory] = useState<'ALL' | AssessmentCategory>('ALL');
  const [identityFor, setIdentityFor] = useState<string | null>(null);

  const noRuns = !!caseRun.runs && caseRun.runs.length === 0;

  useEffect(() => {
    if (!caseId || !shownId) return;
    let alive = true;
    setRows(null);
    setError(null);
    api
      .getCaseAssessments(caseId, shownId)
      .then((r) => {
        if (!alive) return;
        setRows(r);
        setSelectedId((cur) => (cur && r.some((x) => x.id === cur) ? cur : null));
      })
      .catch((err) => alive && setError(errorMessage(err)));
    return () => {
      alive = false;
    };
  }, [caseId, shownId, version]);

  const filtered = useMemo(
    () => (rows ?? []).filter((a) => category === 'ALL' || a.category === category),
    [rows, category]
  );
  const { sorted, sortState, toggle } = useSort<AccountAssessment, SortKey>(
    filtered,
    {
      account: (a) => a.account_pseudo_id ?? '',
      bank: (a) => a.bank_code ?? '',
      category: (a) => categoryLabel(a.category),
      score: (a) => a.confidence_score,
      amount: (a) => Number(a.attributed_amount),
      indicators: (a) => codesOf(a).length,
    },
    { key: 'score', dir: 'descending' }
  );
  const selected = rows?.find((a) => a.id === selectedId) ?? null;
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of rows ?? []) m.set(a.category, (m.get(a.category) ?? 0) + 1);
    return m;
  }, [rows]);

  const header = (
    <PageHeader
      compact
      title="Accounts"
      subtitle="Every account the trace reached, scored on five fixed parts. Receiving traced money does not by itself make an account a mule."
      meta={
        caseRun.runs && caseRun.runs.length > 0 ? (
          <RunSelect runs={caseRun.runs} value={shownId} onChange={(id) => onSelectRun(id)} />
        ) : undefined
      }
    />
  );

  let body: React.ReactNode;
  if (caseRun.error || error) {
    body = (
      <InlineMessage
        tone="danger"
        title="Accounts could not be loaded"
        action={
          <Button
            size="sm"
            icon={RotateCw}
            onClick={() => {
              caseRun.reload();
              setVersion((v) => v + 1);
            }}
          >
            Try again
          </Button>
        }
      >
        {caseRun.error ?? error}
      </InlineMessage>
    );
  } else if (noRuns) {
    body = (
      <EmptyState
        icon={Users}
        title="No trace run yet"
        description="Accounts are assessed when a trace reaches them. Start a trace from the flow graph."
        action={
          <Button icon={Play} onClick={() => onNavigate({ view: 'flow' })}>
            Go to flow graph
          </Button>
        }
      />
    );
  } else if (!rows) {
    body = <LoadingBlock label="Loading account assessments" rows={6} />;
  } else if (rows.length === 0) {
    body = (
      <EmptyState
        icon={Users}
        title="No accounts were assessed in this run"
        description="The run may have failed or stopped at the seed account. Choose another run."
      />
    );
  } else {
    body = (
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <Field label="Category" className="w-64">
              {(p) => (
                <Select {...p} value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
                  <option value="ALL">All categories ({rows.length})</option>
                  {CATEGORIES.filter((c) => counts.has(c)).map((c) => (
                    <option key={c} value={c}>
                      {categoryLabel(c)} ({counts.get(c)})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <p className="text-dense text-ink-secondary num" aria-live="polite">
              Showing {sorted.length} of {rows.length} accounts
            </p>
          </div>

          <TableContainer label="Assessed accounts" maxHeight="calc(100vh - 20rem)">
            <Table>
              <thead>
                <tr>
                  <Th sort={sortState('account')} onSort={() => toggle('account')}>
                    Account
                  </Th>
                  <Th sort={sortState('bank')} onSort={() => toggle('bank')}>
                    Bank
                  </Th>
                  <Th sort={sortState('category')} onSort={() => toggle('category')}>
                    Category
                  </Th>
                  <Th sort={sortState('score')} onSort={() => toggle('score')}>
                    Risk score
                  </Th>
                  <Th numeric sort={sortState('amount')} onSort={() => toggle('amount')}>
                    Attributed
                  </Th>
                  <Th sort={sortState('indicators')} onSort={() => toggle('indicators')}>
                    Indicators
                  </Th>
                </tr>
              </thead>
              <tbody>
                {sorted.length === 0 ? (
                  <TableMessageRow colSpan={6}>No accounts in this category.</TableMessageRow>
                ) : (
                  sorted.map((a) => {
                    const codes = codesOf(a);
                    const isSel = a.id === selectedId;
                    return (
                      <Tr key={a.id} interactive selected={isSel} onClick={() => setSelectedId(isSel ? null : a.id)}>
                        <RowHeader>
                          <button
                            type="button"
                            className="id text-left text-ink underline-offset-2 hover:underline"
                            aria-pressed={isSel}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedId(isSel ? null : a.id);
                            }}
                          >
                            {a.account_pseudo_id ?? 'Unknown'}
                          </button>
                        </RowHeader>
                        <Td muted title={a.bank_name ?? undefined}>
                          {a.bank_code ?? '–'}
                        </Td>
                        <Td>{categoryLabel(a.category)}</Td>
                        <Td>
                          <RiskBadge score={toScore(a.confidence_score)} pointsBand={a.band} size="sm" />
                        </Td>
                        <Td numeric>
                          <Money value={a.attributed_amount} />
                        </Td>
                        <Td>
                          {codes.length === 0 ? (
                            <span className="text-ink-muted">None</span>
                          ) : (
                            <span className="flex flex-wrap gap-1">
                              {codes.map((c) => (
                                <Badge key={c} tone="neutral" size="sm" className="font-mono">
                                  {c}
                                </Badge>
                              ))}
                            </span>
                          )}
                        </Td>
                      </Tr>
                    );
                  })
                )}
              </tbody>
            </Table>
          </TableContainer>
        </div>

        {selected ? (
          <AccountPanel
            key={selected.id}
            assessment={selected}
            role={role}
            onClose={() => setSelectedId(null)}
            onRequestIdentity={(pid) => setIdentityFor(pid)}
            onShowInGraph={() => onNavigate({ view: 'flow' })}
          />
        ) : (
          <div className="hidden rounded-card border border-dashed border-line lg:block">
            <EmptyState
              bare
              icon={Users}
              title="Select an account"
              description="Its scorecard and the indicators behind its score appear here."
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      {header}
      {body}
      {caseId && (
        <IdentityRequestDialog
          open={!!identityFor}
          caseId={caseId}
          caseRef={activeCase?.case_ref}
          pseudoId={identityFor}
          onClose={() => setIdentityFor(null)}
          onSubmitted={(pid) => {
            setIdentityFor(null);
            onPendingRequestsChanged();
            toast.success(`Identity request sent for ${pid}`, 'A compliance reviewer must approve it in Disclosures.');
          }}
        />
      )}
    </div>
  );
};

export default AccountsPage;
