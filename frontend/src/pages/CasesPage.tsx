/**
 * Cases: the investigation queue. One row per case with its status, origin amount, the latest
 * trace run (policy and time) and the highest risk band among the accounts that run reached.
 * Choosing a row opens the case summary.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Briefcase, Check } from 'lucide-react';
import type { PageProps } from '../app/routes';
import { api, errorMessage } from '../api/client';
import type { AccountAssessment, Case, TraceRunSummary } from '../types';
import {
  Badge,
  Button,
  EmptyState,
  InlineMessage,
  LoadingBlock,
  Money,
  PageHeader,
  RiskBadge,
  Table,
  TableContainer,
  Td,
  Th,
  Tr,
  formatDate,
  formatDateTime,
  parseDate,
  policyShort,
  sumMoney,
  toScore,
  useSort,
} from '../components/ui';
import { CaseStatusBadge } from '../components/layout/CaseHeader';
import { navLinkProps, navStateOf } from '../components/cases/navLink';

/** Categories left out of the highest-risk column: they are not suspects. */
const NOT_SUSPECT = new Set(['MERCHANT', 'LEGITIMATE_COUNTERPARTY', 'SEED_ACCOUNT']);

interface CaseExtras {
  latestRun: TraceRunSummary | null;
  /** 0 to 100, or null when the case has no completed run or no suspect accounts */
  topScore: number | null;
  failed: boolean;
}

interface Row {
  c: Case;
  origin: number;
  extras: CaseExtras | undefined;
}

async function loadExtras(c: Case): Promise<CaseExtras> {
  const [runs, assessments] = await Promise.all([
    api.listTraceRuns(c.id).catch(() => null),
    api.getCaseAssessments(c.id).catch(() => null as AccountAssessment[] | null),
  ]);
  const scores = (assessments ?? []).filter((a) => !NOT_SUSPECT.has(a.category)).map((a) => toScore(a.confidence_score));
  return {
    latestRun: runs?.[0] ?? null,
    topScore: scores.length ? Math.max(...scores) : null,
    failed: runs === null && assessments === null,
  };
}

const StrChip: React.FC<{ status?: string | null; due?: string | null }> = ({ status, due }) => {
  if (!status) return <span className="text-ink-muted">–</span>;
  const tone = status === 'overdue' ? 'danger' : status === 'due_soon' ? 'warning' : status === 'filed' ? 'outline' : 'neutral';
  const text = ({ on_track: 'On track', due_soon: 'Due soon', overdue: 'Overdue', filed: 'Filed' } as Record<string, string>)[status] ?? status;
  return (
    <Badge tone={tone} size="sm" icon={status === 'filed' ? Check : undefined}>
      {text}
      {due ? `, ${formatDate(due)}` : ''}
    </Badge>
  );
};

export const CasesPage: React.FC<PageProps> = (props) => {
  const { onNavigate, dataVersion } = props;
  const [cases, setCases] = useState<Case[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [extras, setExtras] = useState<Record<string, CaseExtras>>({});
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    setError(null);
    api
      .getCases()
      .then((list) => {
        if (!alive) return;
        setCases(list);
        list.forEach((c) =>
          loadExtras(c).then((x) => alive && setExtras((prev) => ({ ...prev, [c.id]: x })))
        );
      })
      .catch((err) => alive && setError(errorMessage(err)));
    return () => {
      alive = false;
    };
  }, [dataVersion, reload]);

  const rows = useMemo<Row[]>(
    () =>
      (cases ?? []).map((c) => ({
        c,
        origin: sumMoney(c.origins.map((o) => o.origin_amount)),
        extras: extras[c.id],
      })),
    [cases, extras]
  );

  const { sorted, sortState, toggle } = useSort(rows, {
    ref: (r: Row) => r.c.case_ref,
    title: (r: Row) => r.c.title,
    status: (r: Row) => r.c.status,
    origin: (r: Row) => r.origin,
    run: (r: Row) => parseDate(r.extras?.latestRun?.started_at)?.getTime() ?? null,
    risk: (r: Row) => r.extras?.topScore ?? null,
  });

  const here = navStateOf('cases', props);
  const open = useCallback((caseId: string) => onNavigate({ view: 'summary', caseId }), [onNavigate]);

  const header = (
    <PageHeader
      title="Cases"
      subtitle={
        cases && cases.length > 0
          ? `${cases.length === 1 ? '1 reported transfer' : `${cases.length} reported transfers`} under investigation. Choose a case to open its summary.`
          : 'Reported transfers under investigation, with trace status, highest risk and origin amount.'
      }
    />
  );

  if (error) {
    return (
      <div>
        {header}
        <InlineMessage
          tone="danger"
          title="Could not load the cases"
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

  if (cases === null) {
    return (
      <div>
        {header}
        <LoadingBlock label="Loading cases" rows={6} />
      </div>
    );
  }

  if (cases.length === 0) {
    return (
      <div>
        {header}
        <EmptyState
          icon={Briefcase}
          title="No cases yet"
          description="Reset the demo from the top bar to load the synthetic case, or open a case from a screening alert on the Alerts view."
          action={
            <Button onClick={() => onNavigate({ view: 'alerts' })}>Open alerts</Button>
          }
        />
      </div>
    );
  }

  return (
    <div>
      {header}
      <TableContainer label="Case queue">
        <Table>
          <thead>
            <tr>
              <Th sort={sortState('ref')} onSort={() => toggle('ref')}>
                Case
              </Th>
              <Th sort={sortState('title')} onSort={() => toggle('title')}>
                Title
              </Th>
              <Th sort={sortState('status')} onSort={() => toggle('status')}>
                Status
              </Th>
              <Th numeric sort={sortState('origin')} onSort={() => toggle('origin')}>
                Origin amount
              </Th>
              <Th>STR due</Th>
              <Th sort={sortState('run')} onSort={() => toggle('run')}>
                Latest run
              </Th>
              <Th sort={sortState('risk')} onSort={() => toggle('risk')}>
                Highest risk
              </Th>
            </tr>
          </thead>
          <tbody>
            {sorted.map(({ c, origin, extras: x }) => {
              const link = navLinkProps(here, { view: 'summary', caseId: c.id }, (to) => onNavigate(to));
              return (
                <Tr
                  key={c.id}
                  interactive
                  onClick={(e) => {
                    // The link in the first cell handles its own clicks (and modifier keys)
                    if ((e.target as HTMLElement).closest('a,button')) return;
                    open(c.id);
                  }}
                >
                  <Td className="whitespace-nowrap">
                    <a
                      {...link}
                      className="id font-medium text-ink underline decoration-n-400 underline-offset-2 hover:decoration-n-900"
                    >
                      {c.case_ref}
                      <span className="sr-only">{`, open the summary of ${c.title}`}</span>
                    </a>
                  </Td>
                  <Td className="max-w-[28rem]">
                    <span className="line-clamp-2 text-ink">{c.title}</span>
                  </Td>
                  <Td>
                    <CaseStatusBadge status={c.status} />
                  </Td>
                  <Td numeric>{c.origins.length ? <Money value={origin} /> : <span className="text-ink-muted">No origin</span>}</Td>
                  <Td className="whitespace-nowrap">
                    <StrChip status={c.str_status?.due_status} due={c.str_status?.str_due_at} />
                  </Td>
                  <Td className="whitespace-nowrap">
                    {x === undefined ? (
                      <span className="text-ink-muted">Loading</span>
                    ) : x.latestRun ? (
                      <span className="text-dense">
                        <span className="text-ink">{policyShort(x.latestRun.allocation_policy)}</span>
                        <span className="text-ink-secondary">
                          {', '}
                          <span className="num">{formatDateTime(x.latestRun.started_at, { seconds: false })}</span>
                        </span>
                        {x.latestRun.status === 'FAILED' && <span className="text-danger">, failed</span>}
                      </span>
                    ) : (
                      <span className="text-ink-muted">{x.failed ? 'Not available' : 'Not traced'}</span>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap">
                    {x === undefined ? (
                      <span className="text-ink-muted">Loading</span>
                    ) : x.topScore !== null ? (
                      <RiskBadge score={x.topScore} size="sm" />
                    ) : (
                      <span className="text-ink-muted">{x.latestRun ? 'No suspects' : '–'}</span>
                    )}
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      </TableContainer>
      <p className="mt-3 text-meta text-ink-muted">
        Highest risk is taken from the latest completed trace run and leaves out merchants, legitimate counterparties and
        the victim account.
      </p>
    </div>
  );
};

export default CasesPage;
