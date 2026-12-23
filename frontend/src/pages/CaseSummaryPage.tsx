/**
 * Case Summary: number-only stats, where the origin amount ended up, the shown trace run with its
 * Merkle root, run history, the top red-flag indicators and the next views to open.
 * Absorbs the case card and stat strip of the old Overview page.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, FileText, GitFork, Network, Play, Users } from 'lucide-react';
import type { PageProps } from '../app/routes';
import { api, errorMessage } from '../api/client';
import type { StrDueStatus, ExposureResponse, HoldRecommendation, IdentityRequest, TraceRunDetail, TraceRunSummary } from '../types';
import {
  Badge,
  Button,
  EmptyState,
  Hash,
  InlineMessage,
  KeyValueList,
  LoadingBlock,
  Money,
  PageHeader,
  Panel,
  Skeleton,
  StatStrip,
  formatDate,
  formatDateTime,
  inr,
  policyLabel,
  sumMoney,
  toNumber,
  useToast,
} from '../components/ui';
import { ReconciliationBar } from '../components/cases/ReconciliationBar';
import { RunHistory } from '../components/cases/RunHistory';
import { TopIndicators, summariseIndicators, type AssessmentWithIndicators } from '../components/cases/TopIndicators';
import { linkButtonGhost, linkButtonSecondary, navLinkProps, navStateOf, textLink } from '../components/cases/navLink';

interface RunData {
  detail: TraceRunDetail;
  exposure: ExposureResponse | null;
  holds: HoldRecommendation[];
  assessments: AssessmentWithIndicators[];
}

/** Latest completed run, else the latest run of any status. */
const pickLatest = (runs: TraceRunSummary[]) => runs.find((r) => r.status === 'COMPLETED') ?? runs[0] ?? null;

export const CaseSummaryPage: React.FC<PageProps> = (props) => {
  const { caseId, runId, onSelectRun, onNavigate, onCaseChanged, activeCase, dataVersion } = props;
  const toast = useToast();

  const [runs, setRuns] = useState<TraceRunSummary[] | null>(null);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [data, setData] = useState<RunData | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [requests, setRequests] = useState<IdentityRequest[] | null>(null);
  const [tracing, setTracing] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);
  const [runsVersion, setRunsVersion] = useState(0);

  // ------------------------------------------------------------ runs of the case
  useEffect(() => {
    if (!caseId) return;
    let alive = true;
    setRunsError(null);
    api
      .listTraceRuns(caseId)
      .then((r) => alive && setRuns(r))
      .catch((err) => alive && setRunsError(errorMessage(err)));
    api
      .getIdentityRequests(caseId)
      .then((r) => alive && setRequests(r))
      .catch(() => alive && setRequests(null));
    return () => {
      alive = false;
    };
  }, [caseId, dataVersion, runsVersion]);

  const latest = useMemo(() => (runs ? pickLatest(runs) : null), [runs]);
  const shownId = runId ?? latest?.id ?? null;

  // Resolve "latest" into the URL so the run is shareable and other views agree on it
  useEffect(() => {
    if (!runId && latest) onSelectRun(latest.id);
    // onSelectRun is recreated by the shell on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, latest?.id]);

  // ------------------------------------------------------------ data of the shown run
  useEffect(() => {
    if (!caseId || !shownId) {
      setData(null);
      return;
    }
    let alive = true;
    setDataLoading(true);
    setDataError(null);
    (async () => {
      try {
        const detail = await api.getTraceRun(shownId);
        const completed = detail.status === 'COMPLETED';
        const [exposure, holds, assessments] = await Promise.all([
          completed ? api.getExposure(shownId).catch(() => null) : Promise.resolve(null),
          completed ? api.getHolds(shownId).catch(() => [] as HoldRecommendation[]) : Promise.resolve([] as HoldRecommendation[]),
          completed
            ? (api.getCaseAssessments(caseId, shownId) as Promise<AssessmentWithIndicators[]>).catch(() => [] as AssessmentWithIndicators[])
            : Promise.resolve([] as AssessmentWithIndicators[]),
        ]);
        if (alive) setData({ detail, exposure, holds, assessments });
      } catch (err) {
        if (alive) {
          setData(null);
          setDataError(errorMessage(err));
        }
      } finally {
        if (alive) setDataLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [caseId, shownId, dataVersion]);

  const indicators = useMemo(() => (data ? summariseIndicators(data.assessments) : []), [data]);

  const runTrace = useCallback(async () => {
    if (!caseId) return;
    setTracing(true);
    setTraceError(null);
    try {
      const run = await api.runTrace(caseId, { allocation_policy: 'FIFO' });
      onCaseChanged();
      setRunsVersion((v) => v + 1);
      onSelectRun(run.id);
      toast.success('Trace complete', `${run.total_accounts_discovered} accounts reached, ${run.total_endpoints} endpoints recorded.`);
    } catch (err) {
      setTraceError(`The trace did not finish: ${errorMessage(err)}`);
    } finally {
      setTracing(false);
    }
  }, [caseId, onCaseChanged, onSelectRun, toast]);

  const here = navStateOf('summary', props);
  const link = (view: 'provenance' | 'flow' | 'report' | 'accounts' | 'disclosures') =>
    navLinkProps(here, { view }, (to) => onNavigate(to));

  const header = (
    <PageHeader
      compact
      title="Summary"
      subtitle="What was traced, where it ended up and what can still be frozen."
      actions={
        data ? (
          <>
            <a {...link('provenance')} className={linkButtonSecondary}>
              <GitFork className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              Provenance
            </a>
            <a {...link('flow')} className={linkButtonSecondary}>
              <Network className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              Flow graph
            </a>
            <a {...link('report')} className={linkButtonSecondary}>
              <FileText className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              Report
            </a>
          </>
        ) : undefined
      }
    />
  );

  // ------------------------------------------------------------ states
  if (runsError) {
    return (
      <div>
        {header}
        <InlineMessage
          tone="danger"
          title="Could not load the trace runs for this case"
          action={
            <Button size="sm" onClick={() => setRunsVersion((v) => v + 1)}>
              Try again
            </Button>
          }
        >
          {runsError}
        </InlineMessage>
      </div>
    );
  }

  if (runs === null) {
    return (
      <div>
        {header}
        <LoadingBlock label="Loading case summary" rows={5} />
      </div>
    );
  }

  if (runs.length === 0) {
    const origin = activeCase ? sumMoney(activeCase.origins.map((o) => o.origin_amount)) : null;
    return (
      <div>
        {header}
        <EmptyState
          icon={GitFork}
          title="This case has not been traced yet"
          description={
            <>
              A trace follows the reported {origin ? <span className="num">{inr(origin)}</span> : 'amount'} hop by hop
              across the participating banks until every rupee reaches an endpoint. It starts with the FIFO policy;
              other policies are on the Flow graph and Provenance views.
            </>
          }
          action={
            <Button variant="primary" icon={Play} loading={tracing} onClick={runTrace} disabled={!activeCase?.origins.length}>
              Run the first trace
            </Button>
          }
        />
        {activeCase && !activeCase.origins.length && (
          <InlineMessage tone="warning" className="mt-4" title="No reported transfer on this case" live="none">
            A case needs a seed transfer before it can be traced.
          </InlineMessage>
        )}
        {traceError && (
          <InlineMessage tone="danger" className="mt-4" onDismiss={() => setTraceError(null)}>
            {traceError}
          </InlineMessage>
        )}
      </div>
    );
  }

  const detail = data?.detail;
  const failed = detail?.status === 'FAILED';
  const recon = detail?.reconciliation;
  // Integer paise, never float rupees
  const offRamps = recon ? (Math.round(toNumber(recon.total_endpoints) * 100) - Math.round(toNumber(recon.total_retained) * 100)) / 100 : 0;
  const freezable = data ? sumMoney(data.holds.map((h) => h.amount_to_hold)) : 0;
  const pending = requests?.filter((r) => r.status === 'PENDING').length ?? 0;
  const approved = requests?.filter((r) => r.status === 'APPROVED').length ?? 0;
  const newerFailed = runs[0] && runs[0].status === 'FAILED' && runs[0].id !== shownId ? runs[0] : null;

  return (
    <div className="space-y-6">
      {header}

      {dataError && (
        <InlineMessage
          tone="danger"
          title="Could not load this trace run"
          action={
            runId && latest && runId !== latest.id ? (
              <Button size="sm" onClick={() => onSelectRun(latest.id)}>
                Show the latest run
              </Button>
            ) : undefined
          }
        >
          {dataError}
        </InlineMessage>
      )}

      {newerFailed && (
        <InlineMessage tone="warning" title="The most recent trace run failed" live="none">
          The run started {formatDateTime(newerFailed.started_at)} stopped with: {newerFailed.error_message || 'no reason recorded'}.
          This page shows the latest completed run.
        </InlineMessage>
      )}

      {dataLoading && !data ? (
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-card border border-line bg-line lg:grid-cols-4" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-surface p-5">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="mt-2 h-8 w-36" />
            </div>
          ))}
        </div>
      ) : detail && !failed && recon ? (
        <StatStrip
          items={[
            {
              label: 'Traced origin',
              value: <Money value={detail.origin.origin_amount} />,
              note: `${detail.origin.origin_ref}, seed ${detail.origin.seed_transaction_ref ?? 'not recorded'}`,
            },
            {
              label: 'Accounts reached',
              value: detail.accounts_count.toLocaleString('en-IN'),
              note: `${detail.endpoints_count} endpoints, ${detail.cycles_detected} loops stopped`,
            },
            {
              label: 'Off-ramps',
              value: <Money value={offRamps} />,
              note: 'Left the traced accounts',
            },
            {
              label: 'Freezable now',
              value: <Money value={freezable} />,
              note: `${inr(recon.total_retained)} retained in ${data?.holds.length ?? 0} accounts`,
            },
          ]}
        />
      ) : null}

      {failed && detail && (
        <InlineMessage tone="danger" title="This trace run failed" live="none">
          {detail.error_message || 'No reason was recorded.'} Run a new trace from the Flow graph view.
        </InlineMessage>
      )}

      {detail && !failed && recon && data?.exposure && (
        <Panel padding="lg">
          <ReconciliationBar
            originAmount={recon.origin_amount}
            rows={data.exposure.by_category}
            isBalanced={recon.is_balanced}
            discrepancy={recon.discrepancy}
            reversed={toNumber(recon.total_reversed) > 0 ? recon.total_reversed : null}
          />
        </Panel>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <div className="space-y-6 xl:col-span-3">
          <Panel
            title="Top red-flag indicators"
            description="Typologies seen on the accounts this run reached. Merchants and legitimate counterparties are left out."
            actions={
              indicators.length > 0 ? (
                <a {...link('accounts')} className={linkButtonGhost}>
                  <Users className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                  All accounts
                </a>
              ) : undefined
            }
          >
            {dataLoading && !data ? (
              <LoadingBlock label="Loading indicators" rows={3} />
            ) : indicators.length > 0 ? (
              <TopIndicators items={indicators} />
            ) : (
              <p className="text-body text-ink-secondary">
                {failed ? 'A failed run has no account assessments.' : 'No red-flag indicators on the accounts this run reached.'}
              </p>
            )}
          </Panel>

          <Panel title="Trace runs" description="Each run is kept as it was. Show an earlier run to compare its outcome.">
            <RunHistory runs={runs} selectedId={shownId} onSelect={(id) => onSelectRun(id)} />
          </Panel>
        </div>

        <div className="space-y-6 xl:col-span-2">
          <Panel title="Shown run">
            {detail ? (
              <KeyValueList
                labelWidth="38%"
                items={[
                  { label: 'Policy', value: policyLabel(detail.allocation_policy) },
                  { label: 'Started', value: <span className="num">{formatDateTime(detail.started_at)}</span> },
                  { label: 'Maximum hops', value: <span className="num">{detail.max_hops}</span> },
                  {
                    label: 'Merkle root',
                    value: (
                      <Hash
                        value={detail.merkle_root}
                        kind="Merkle root"
                        label="the shown trace run"
                        expandable
                        empty={failed ? 'None, the run failed' : 'None, this run predates hash-linked blocks'}
                      />
                    ),
                  },
                  {
                    label: 'Attributed',
                    value: <Money value={detail.total_attributed} />,
                  },
                  ...(recon && recon.check_ok != null
                    ? [
                        {
                          label: 'Reconciliation',
                          value: recon.check_ok ? (
                            <span className="text-ink">Checked, the buckets add up to the seed amount</span>
                          ) : (
                            <span className="text-danger">
                              Does not add up, difference <Money value={recon.difference} />. Review before reporting.
                            </span>
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            ) : (
              <LoadingBlock label="Loading run" rows={4} />
            )}
            {detail?.merkle_root && (
              <p className="mt-3 text-meta text-ink-muted">
                The Merkle root fingerprints every endpoint block of this run. Verify a trail against it on the Provenance view.
              </p>
            )}
          </Panel>

          {activeCase?.str_status && (
            <Panel title="STR decision">
              <KeyValueList
                labelWidth="38%"
                items={[
                  { label: 'Decision', value: STR_DECISION_LABEL[activeCase.str_status.decision] ?? activeCase.str_status.decision },
                  {
                    label: 'Due',
                    value: (
                      <StrDueChip
                        status={activeCase.str_status.due_status}
                        due={activeCase.str_status.str_due_at}
                        decision={activeCase.str_status.decision}
                      />
                    ),
                  },
                ]}
              />
              <p className="mt-3 text-meta text-ink-muted">
                Set or change the decision on the Report view. The due date is 7 working days after suspicion was formed.
              </p>
            </Panel>
          )}

          <Panel title="Next steps">
            <ul className="space-y-1">
              <NextLink {...link('provenance')} icon={GitFork} title="Provenance" note="Follow one trail block by block and verify its hashes." />
              <NextLink {...link('flow')} icon={Network} title="Flow graph" note="See every account and transfer the trace reached." />
              <NextLink {...link('report')} icon={FileText} title="Report" note="Draft the suspicious transaction report and export evidence." />
            </ul>
          </Panel>

          <Panel title="Disclosure requests">
            {requests === null ? (
              <p className="text-body text-ink-secondary">Not available.</p>
            ) : requests.length === 0 ? (
              <p className="text-body text-ink-secondary">
                None yet. Every account stays pseudonymous until a compliance reviewer approves a request.
              </p>
            ) : (
              <p className="text-body text-ink">
                <span className="num">{pending}</span> pending, <span className="num">{approved}</span> approved,{' '}
                <span className="num">{requests.length - pending - approved}</span> rejected.{' '}
                <a {...link('disclosures')} className={textLink}>
                  Open disclosures
                </a>
              </p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
};

const STR_DECISION_LABEL: Record<string, string> = {
  PENDING: 'Not decided yet',
  FILE: 'File an STR',
  NOT_FILE: 'Do not file',
};

const StrDueChip: React.FC<{ status?: StrDueStatus | null; due?: string | null; decision?: string }> = ({ status, due, decision }) => {
  if (!status) return <span className="text-ink-muted">{decision === 'NOT_FILE' ? 'Not required' : 'No due date yet'}</span>;
  const tone = status === 'overdue' ? 'danger' : status === 'due_soon' ? 'warning' : status === 'filed' ? 'outline' : 'neutral';
  const text = { on_track: 'On track', due_soon: 'Due soon', overdue: 'Overdue', filed: 'Filed' }[status];
  return (
    <Badge tone={tone} size="sm" icon={status === 'filed' ? Check : undefined}>
      {text}
      {due ? `, ${formatDate(due)}` : ''}
    </Badge>
  );
};

const NextLink: React.FC<{
  href: string;
  onClick: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  icon: React.ElementType;
  title: string;
  note: string;
}> = ({ href, onClick, icon: Icon, title, note }) => (
  <li>
    <a
      href={href}
      onClick={onClick}
      className="group -mx-2 flex items-start gap-3 rounded-control px-2 py-2 transition-colors duration-120 hover:bg-raised"
    >
      <Icon className="mt-0.5 h-[18px] w-[18px] shrink-0 text-ink-secondary" strokeWidth={1.5} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium text-ink">{title}</span>
        <span className="block text-dense text-ink-secondary">{note}</span>
      </span>
      <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted group-hover:text-ink" strokeWidth={1.5} aria-hidden="true" />
    </a>
  </li>
);

export default CaseSummaryPage;
