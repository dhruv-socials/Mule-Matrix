/**
 * Audit log: every trace run, verification, export, tamper demo and disclosure decision.
 *
 * The API filters by action and actor; the case filter runs in the browser using the case's
 * trace run ids and identity request ids (components/governance/caseScope).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw, ScrollText } from 'lucide-react';
import { api, errorMessage } from '../api/client';
import type { PageProps } from '../app/routes';
import type { AuditEvent, Case } from '../types';
import {
  Button,
  EmptyState,
  Field,
  Hash,
  IconButton,
  InlineMessage,
  PageHeader,
  Select,
  StatStrip,
  Table,
  TableContainer,
  TableMessageRow,
  Td,
  Th,
  Tr,
  formatDateTime,
  Skeleton,
} from '../components/ui';
import {
  ACTIONS,
  ACTION_GROUPS,
  AuditAction,
  AuditResult,
  AuditSummary,
  KNOWN_ACTORS,
  detailText,
  eventInCase,
  isHash,
  type CaseScope,
} from '../components/governance/auditMeta';
import { loadCaseScope } from '../components/governance/caseScope';

const PAGE_SIZE = 100;
const INTEGRITY = ['TRACE_VERIFIED', 'EVIDENCE_EXPORTED', 'TAMPER_SIMULATED', 'STR_DRAFT_GENERATED'];

export const AuditPage: React.FC<PageProps> = ({ caseId }) => {
  const [action, setAction] = useState('');
  const [actor, setActor] = useState('');
  const [caseFilter, setCaseFilter] = useState<string>('');
  const [cases, setCases] = useState<Case[]>([]);
  const [scope, setScope] = useState<CaseScope | null>(null);
  const [scopeLoading, setScopeLoading] = useState(false);

  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [seenActors, setSeenActors] = useState<string[]>([]);

  useEffect(() => {
    api
      .getCases()
      .then((c) => {
        setCases(c);
        // Start on the open case, when there is one
        if (caseId && c.some((x) => x.id === caseId)) setCaseFilter(caseId);
      })
      .catch(() => setCases([]));
    // Only on mount: later filter changes are the user's
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await api.getAuditEvents({ action: action || undefined, actor: actor || undefined, limit: PAGE_SIZE, offset: 0 });
      setEvents(rows);
      setHasMore(rows.length === PAGE_SIZE);
      setSeenActors((prev) => Array.from(new Set([...prev, ...rows.map((r) => r.actor)])));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [action, actor]);

  useEffect(() => {
    load();
  }, [load]);

  async function loadMore() {
    if (!events) return;
    setLoadingMore(true);
    try {
      const rows = await api.getAuditEvents({
        action: action || undefined,
        actor: actor || undefined,
        limit: PAGE_SIZE,
        offset: events.length,
      });
      setEvents([...events, ...rows]);
      setHasMore(rows.length === PAGE_SIZE);
      setSeenActors((prev) => Array.from(new Set([...prev, ...rows.map((r) => r.actor)])));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  }

  // Case scope for browser-side filtering
  useEffect(() => {
    if (!caseFilter) {
      setScope(null);
      return;
    }
    const c = cases.find((x) => x.id === caseFilter);
    if (!c) return;
    let alive = true;
    setScopeLoading(true);
    loadCaseScope(c.id, c.case_ref)
      .then((s) => alive && setScope(s))
      .finally(() => alive && setScopeLoading(false));
    return () => {
      alive = false;
    };
  }, [caseFilter, cases]);

  const rows = useMemo(() => {
    if (!events) return [];
    if (!caseFilter || !scope) return events;
    return events.filter((e) => eventInCase(e, scope));
  }, [events, caseFilter, scope]);

  const actorOptions = useMemo(
    () => Array.from(new Set([...KNOWN_ACTORS, ...seenActors, ...(actor ? [actor] : [])])).sort(),
    [seenActors, actor]
  );

  const counts = useMemo(() => {
    const integrity = rows.filter((e) => INTEGRITY.includes(e.action)).length;
    const failed = rows.filter((e) => e.result !== 'SUCCESS').length;
    const disclosures = rows.filter((e) => e.action.startsWith('IDENTITY_')).length;
    return { integrity, failed, disclosures };
  }, [rows]);

  const toggle = (id: string) =>
    setExpanded((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const filtersActive = !!(action || actor || caseFilter);
  const caseRefOf = (id: string) => cases.find((c) => c.id === id)?.case_ref ?? 'this case';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        subtitle="Every trace run, verification, export, tamper demo and disclosure decision, newest first. Entries cannot be edited."
        actions={
          <Button icon={RefreshCw} size="sm" onClick={load} loading={loading}>
            Refresh
          </Button>
        }
      />

      <form
        className="grid gap-4 rounded-card border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto]"
        aria-label="Filter audit events"
        onSubmit={(e) => e.preventDefault()}
      >
        <Field label="Action">
          {(p) => (
            <Select {...p} value={action} onChange={(e) => setAction(e.target.value)}>
              <option value="">All actions</option>
              {ACTION_GROUPS.map((g) => (
                <optgroup key={g.key} label={g.label}>
                  {Object.entries(ACTIONS)
                    .filter(([, m]) => m.group === g.key)
                    .map(([code, m]) => (
                      <option key={code} value={code}>
                        {m.label}
                      </option>
                    ))}
                </optgroup>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Actor">
          {(p) => (
            <Select {...p} value={actor} onChange={(e) => setActor(e.target.value)}>
              <option value="">All actors</option>
              {actorOptions.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Case" hint="Matches the case, its trace runs and its disclosure requests.">
          {(p) => (
            <Select {...p} value={caseFilter} onChange={(e) => setCaseFilter(e.target.value)}>
              <option value="">All cases</option>
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.case_ref}: {c.title}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="flex items-start pt-6">
          <Button
            variant="ghost"
            size="md"
            disabled={!filtersActive}
            onClick={() => {
              setAction('');
              setActor('');
              setCaseFilter('');
            }}
          >
            Clear filters
          </Button>
        </div>
      </form>

      {events && (
        <StatStrip
          items={[
            { label: 'Events shown', value: rows.length.toLocaleString('en-IN'), note: hasMore ? 'More available' : undefined },
            { label: 'Integrity and exports', value: counts.integrity.toLocaleString('en-IN') },
            { label: 'Disclosure events', value: counts.disclosures.toLocaleString('en-IN') },
            { label: 'Failed or denied', value: counts.failed.toLocaleString('en-IN') },
          ]}
        />
      )}

      {error && (
        <InlineMessage
          tone="danger"
          title="Could not load the audit log"
          action={
            <Button size="sm" onClick={load}>
              Try again
            </Button>
          }
        >
          {error}
        </InlineMessage>
      )}

      {caseFilter && hasMore && (
        <InlineMessage tone="info" live="none">
          The case filter checks the {events?.length ?? 0} most recent events loaded so far. Load more to search further back.
        </InlineMessage>
      )}

      <TableContainer label="Audit events">
        <Table>
          <thead>
            <tr>
              <Th className="w-10">
                <span className="sr-only">Details</span>
              </Th>
              <Th className="w-[200px]">Time</Th>
              <Th className="w-[180px]">Actor</Th>
              <Th className="w-[240px]">Action</Th>
              <Th className="w-[110px]">Result</Th>
              <Th>Summary</Th>
            </tr>
          </thead>
          <tbody>
            {!events &&
              !error &&
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={i} aria-hidden="true">
                  <td colSpan={6} className="px-3 py-2">
                    <Skeleton className="h-5 w-full" />
                  </td>
                </tr>
              ))}
            {events && (scopeLoading || (caseFilter && !scope) ? (
              <TableMessageRow colSpan={6}>Matching events to {caseRefOf(caseFilter)}</TableMessageRow>
            ) : rows.length === 0 ? (
              <TableMessageRow colSpan={6}>
                <EmptyState
                  bare
                  icon={ScrollText}
                  title={filtersActive ? 'No events match these filters' : 'No audit events yet'}
                  description={
                    filtersActive
                      ? 'Clear a filter or load more events.'
                      : 'Events appear as investigators open cases, run traces and export evidence.'
                  }
                />
              </TableMessageRow>
            ) : (
              rows.map((e) => {
                const open = expanded.has(e.id);
                return (
                  <React.Fragment key={e.id}>
                    <Tr>
                      <Td className="align-top">
                        <IconButton
                          label={`${open ? 'Hide' : 'Show'} details of ${e.action} at ${formatDateTime(e.timestamp)}`}
                          icon={open ? ChevronDown : ChevronRight}
                          size="xs"
                          variant="ghost"
                          aria-expanded={open}
                          aria-controls={`audit-${e.id}`}
                          onClick={() => toggle(e.id)}
                        />
                      </Td>
                      <Td className="whitespace-nowrap align-top" muted>
                        {formatDateTime(e.timestamp)}
                      </Td>
                      <Td mono className="align-top">
                        {e.actor}
                      </Td>
                      <Td className="align-top">
                        <AuditAction event={e} />
                      </Td>
                      <Td className="align-top">
                        <AuditResult result={e.result} />
                      </Td>
                      <Td className="align-top text-dense">
                        <AuditSummary event={e} />
                        {e.reason && e.result !== 'SUCCESS' && <div className="text-ink-secondary">{e.reason}</div>}
                      </Td>
                    </Tr>
                    {open && (
                      <tr id={`audit-${e.id}`} className="bg-raised">
                        <td />
                        <td colSpan={5} className="px-3 py-3">
                          <EventDetails event={e} />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            ))}
          </tbody>
        </Table>
      </TableContainer>

      {events && hasMore && (
        <div className="flex justify-center">
          <Button onClick={loadMore} loading={loadingMore}>
            Load {PAGE_SIZE} more
          </Button>
        </div>
      )}
    </div>
  );
};

const EventDetails: React.FC<{ event: AuditEvent }> = ({ event }) => {
  const entries: [string, unknown][] = [
    ['Event id', event.id],
    ['Target', [event.target_type, event.target_id].filter(Boolean).join(' ') || null],
    ...(event.reason ? ([['Reason', event.reason]] as [string, unknown][]) : []),
    ...Object.entries(event.details ?? {}),
  ];
  return (
    <dl className="grid gap-x-6 gap-y-2 text-dense sm:grid-cols-[180px_minmax(0,1fr)]">
      {entries.map(([k, v]) => (
        <React.Fragment key={k}>
          <dt className="text-ink-muted">{k.replace(/_/g, ' ')}</dt>
          <dd className="min-w-0 break-words text-ink">
            {isHash(v) ? (
              <Hash value={v} kind={k.replace(/_/g, ' ')} label={`event ${event.action}`} expandable />
            ) : typeof v === 'object' && v !== null && !Array.isArray(v) ? (
              <pre className="whitespace-pre-wrap font-mono text-meta">{detailText(v)}</pre>
            ) : (
              <span className={typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? 'font-mono' : undefined}>{detailText(v)}</span>
            )}
          </dd>
        </React.Fragment>
      ))}
    </dl>
  );
};

export default AuditPage;
