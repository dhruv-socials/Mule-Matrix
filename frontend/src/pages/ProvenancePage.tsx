/**
 * Provenance: the hash-linked fund-lot tree of a trace run, from the seed transfer to every off-ramp.
 * Tree, Table, Off-ramps and Compare views share one run selector, one reconciliation strip and one
 * selected trail (?run=…&leaf=…).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, GitCompareArrows, GitFork, ListTree, Plus, Table2, Waypoints } from 'lucide-react';
import type { PageProps } from '../app/routes';
import { api, errorMessage, isConflict, isNotFound, saveDownload } from '../api/client';
import type { BlockBase, EndpointCategory, TraceRunDetail, TraceRunSummary, TrailResponse, TreeResponse, VerifyResponse } from '../types';
import {
  Button,
  categoryMeta,
  EmptyState,
  formatDateTime,
  Hash,
  InlineMessage,
  PageHeader,
  policyShort,
  SegmentedControl,
  Select,
  Skeleton,
  toNumber,
  useToast,
} from '../components/ui';
import { indexTree, midSentence, pathTo } from '../components/provenance/layout';
import { ProvenanceTree, TreeSkeleton } from '../components/provenance/ProvenanceTree';
import { TrailPanel, type TrailLoad } from '../components/provenance/TrailPanel';
import { ReconciliationStrip } from '../components/provenance/ReconciliationStrip';
import { BlocksTable } from '../components/provenance/BlocksTable';
import { OfframpsView } from '../components/provenance/OfframpsView';
import { CompareView } from '../components/provenance/CompareView';
import { NewTraceDialog } from '../components/provenance/NewTraceDialog';

type ViewKey = 'tree' | 'table' | 'offramps' | 'compare';
type TreeState = 'idle' | 'loading' | 'ready' | 'conflict' | 'notfound' | 'error';

const VIEW_OPTIONS = [
  { value: 'tree' as const, label: 'Tree', icon: Waypoints },
  { value: 'table' as const, label: 'Table', icon: Table2 },
  { value: 'offramps' as const, label: 'Off-ramps', icon: ListTree },
  { value: 'compare' as const, label: 'Compare', icon: GitCompareArrows },
];

const STATUS_WORD: Record<string, string> = { RUNNING: 'running', FAILED: 'failed', CANCELLED: 'cancelled' };

const runOptionLabel = (r: TraceRunSummary, latest: boolean) =>
  [
    formatDateTime(r.started_at, { seconds: false }),
    policyShort(r.allocation_policy),
    STATUS_WORD[r.status],
    !r.merkle_root && r.status === 'COMPLETED' ? 'no hashes' : undefined,
    latest ? 'latest' : undefined,
  ]
    .filter(Boolean)
    .join(', ');

export const ProvenancePage: React.FC<PageProps> = ({
  caseId,
  runId,
  leafId,
  role,
  onNavigate,
  onSelectRun,
  onSelectLeaf,
  onCaseChanged,
}) => {
  const toast = useToast();
  const [view, setView] = useState<ViewKey>('tree');
  const [dialogOpen, setDialogOpen] = useState(false);

  // ---------------------------------------------------------------- runs
  const [runs, setRuns] = useState<TraceRunSummary[] | null>(null);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [runsVersion, setRunsVersion] = useState(0);

  useEffect(() => {
    if (!caseId) return;
    let cancelled = false;
    setRunsError(null);
    api
      .listTraceRuns(caseId)
      .then((r) => {
        if (!cancelled) setRuns(r);
      })
      .catch((err) => {
        if (!cancelled) setRunsError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [caseId, runsVersion]);

  // No run in the URL: use the latest, keeping any leaf that came with the link.
  useEffect(() => {
    if (!runId && runs && runs.length > 0) onNavigate({ runId: runs[0].id, leafId }, { replace: true });
  }, [runId, runs, leafId, onNavigate]);

  const effectiveRunId = runId ?? runs?.[0]?.id ?? null;
  const runSummary = runs?.find((r) => r.id === effectiveRunId) ?? null;

  // ---------------------------------------------------------------- tree and run detail
  const [tree, setTree] = useState<TreeResponse | null>(null);
  const [detail, setDetail] = useState<TraceRunDetail | null>(null);
  const [treeState, setTreeState] = useState<TreeState>('idle');
  const [treeError, setTreeError] = useState<string | null>(null);
  const [treeAttempt, setTreeAttempt] = useState(0);

  useEffect(() => {
    if (!effectiveRunId) return;
    let cancelled = false;
    setTree(null);
    setDetail(null);
    setTreeError(null);
    setTreeState('loading');
    api
      .getTraceRun(effectiveRunId)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch(() => {
        /* The strip shows its own placeholder; the tree request reports the error. */
      });
    api
      .getTraceTree(effectiveRunId)
      .then((t) => {
        if (cancelled) return;
        setTree(t);
        setTreeState('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        setTreeError(errorMessage(err));
        setTreeState(isConflict(err) ? 'conflict' : isNotFound(err) ? 'notfound' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveRunId, treeAttempt]);

  const index = useMemo(() => (tree ? indexTree(tree.root) : null), [tree]);
  const leafIds = useMemo(() => new Set(index?.leaves.map((l) => l.lot_id) ?? []), [index]);
  const leaf = index && leafId ? index.byId.get(leafId) ?? null : null;
  const validLeaf = leaf && leaf.isLeaf ? leaf : null;

  // A leaf in the URL that is not a leaf of this run is dropped once the tree is known.
  useEffect(() => {
    if (index && leafId && !validLeaf) onSelectLeaf(null);
  }, [index, leafId, validLeaf, onSelectLeaf]);

  const trailIds = useMemo(() => (index && validLeaf ? pathTo(index, validLeaf.lot_id) : []), [index, validLeaf]);
  const trailSet = useMemo(() => new Set(trailIds), [trailIds]);

  // ---------------------------------------------------------------- trail and verification
  const [trail, setTrail] = useState<TrailResponse | null>(null);
  const [trailLoad, setTrailLoad] = useState<TrailLoad>('idle');
  const [trailError, setTrailError] = useState<string | null>(null);
  const [verify, setVerify] = useState<VerifyResponse | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const trailKey = effectiveRunId && validLeaf ? `${effectiveRunId}:${validLeaf.lot_id}` : null;
  const trailKeyRef = useRef(trailKey);
  trailKeyRef.current = trailKey;

  useEffect(() => {
    setVerify(null);
    setVerifyError(null);
    setVerifying(false);
    setTrail(null);
    setTrailError(null);
    if (!trailKey || !effectiveRunId || !validLeaf) {
      setTrailLoad('idle');
      return;
    }
    let cancelled = false;
    setTrailLoad('loading');
    api
      .getTrail(effectiveRunId, validLeaf.lot_id)
      .then((t) => {
        if (cancelled) return;
        setTrail(t);
        setTrailLoad('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        if (isConflict(err)) setTrailLoad('legacy');
        else {
          setTrailError(errorMessage(err));
          setTrailLoad('error');
        }
      });
    return () => {
      cancelled = true;
    };
    // validLeaf is derived from trailKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trailKey]);

  const runVerify = useCallback(async () => {
    if (!effectiveRunId || !validLeaf) return;
    const key = trailKeyRef.current;
    setVerifying(true);
    setVerifyError(null);
    try {
      const res = await api.verifyTraceRun(effectiveRunId, { lot_id: validLeaf.lot_id, actor: role });
      if (trailKeyRef.current !== key) return;
      setVerify(res);
    } catch (err) {
      if (trailKeyRef.current !== key) return;
      setVerifyError(isConflict(err) ? 'This trace run predates hash-linked blocks, so there is nothing to verify.' : errorMessage(err));
    } finally {
      if (trailKeyRef.current === key) setVerifying(false);
    }
  }, [effectiveRunId, validLeaf, role]);

  const clearTrail = useCallback(() => onSelectLeaf(null), [onSelectLeaf]);

  // Escape clears the trail, unless a dialog is open (it handles its own Escape).
  useEffect(() => {
    if (!leafId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      onSelectLeaf(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [leafId, onSelectLeaf]);

  const [hoverId, setHoverId] = useState<string | null>(null);
  const [filter, setFilter] = useState<EndpointCategory | null>(null);
  useEffect(() => setFilter(null), [effectiveRunId]);

  const tableRef = useRef<HTMLDivElement>(null);
  const skipToTable = () => {
    setView('table');
    requestAnimationFrame(() => tableRef.current?.querySelector<HTMLElement>('[role="region"]')?.focus());
  };

  const selectLeaf = useCallback((id: string) => onSelectLeaf(id), [onSelectLeaf]);

  const suggestions = useMemo(
    () =>
      index
        ? [...index.leaves]
            .filter((l) => !filter || l.endpoint?.category === filter)
            .sort((a, b) => toNumber(b.amount) - toNumber(a.amount))
            .slice(0, 5)
        : [],
    [index, filter]
  );

  const panelBlocks: BlockBase[] = trail?.blocks ?? (index ? trailIds.map((id) => index.byId.get(id)!).filter(Boolean) : []);
  const originAmount = toNumber(detail?.origin.origin_amount ?? index?.root.amount);

  // ---------------------------------------------------------------- actions
  const onTraceCreated = (newRunId: string) => {
    setDialogOpen(false);
    toast.success('Trace run finished', 'The new run is selected.');
    onCaseChanged();
    setRunsVersion((v) => v + 1);
    setView((v) => (v === 'compare' ? 'tree' : v));
    onSelectRun(newRunId);
  };

  const onRunsCreated = () => {
    setRunsVersion((v) => v + 1);
    onCaseChanged();
  };

  const openRun = (id: string) => {
    setView('tree');
    onSelectRun(id);
  };

  const [scheduling, setScheduling] = useState(false);
  const downloadSchedule = async () => {
    if (!effectiveRunId) return;
    setScheduling(true);
    try {
      saveDownload(await api.downloadTraceSchedule(effectiveRunId, 'csv'));
    } catch (e) {
      toast.error('Could not download the schedule', errorMessage(e));
    } finally {
      setScheduling(false);
    }
  };

  // ---------------------------------------------------------------- render
  const header = (
    <PageHeader
      compact
      title="Provenance"
      subtitle="Hash-linked fund-lot blocks from the reported transfer to every off-ramp."
      actions={
        runs && runs.length > 0 ? (
          <Button icon={Plus} onClick={() => setDialogOpen(true)}>
            New trace run
          </Button>
        ) : undefined
      }
    />
  );

  const dialog = caseId ? (
    <NewTraceDialog open={dialogOpen} caseId={caseId} base={runSummary} onClose={() => setDialogOpen(false)} onCreated={onTraceCreated} />
  ) : null;

  if (!caseId) {
    return <div>{header}</div>;
  }

  if (runsError && !runs) {
    return (
      <div className="flex flex-1 flex-col gap-4">
        {header}
        <InlineMessage
          tone="danger"
          title="Could not load the trace runs"
          action={
            <Button size="sm" onClick={() => setRunsVersion((v) => v + 1)}>
              Retry
            </Button>
          }
        >
          {runsError}
        </InlineMessage>
      </div>
    );
  }

  if (runs && runs.length === 0) {
    return (
      <div className="flex flex-1 flex-col gap-4">
        {header}
        <EmptyState
          icon={GitFork}
          title="No trace run for this case yet"
          description="Run a trace from the seed transfer to build the provenance tree."
          action={
            <Button variant="primary" icon={Plus} onClick={() => setDialogOpen(true)}>
              New trace run
            </Button>
          }
        />
        {dialog}
      </div>
    );
  }

  const runLabel = runSummary
    ? `trace run of ${formatDateTime(runSummary.started_at, { seconds: false })}, ${policyShort(runSummary.allocation_policy)}`
    : 'this trace run';

  const showPanel = view !== 'compare' && treeState === 'ready' && !!index;
  // Below 1280px the panel overlays the canvas, and only when a trail is selected.
  const panelClass = validLeaf
    ? 'absolute inset-y-0 right-0 z-drawer shadow-float xl:static xl:z-auto xl:shadow-none'
    : 'hidden xl:flex';

  let body: React.ReactNode;
  if (view === 'compare') {
    body = <CompareView caseId={caseId} baseRun={runSummary} onOpenRun={openRun} onRunsCreated={onRunsCreated} />;
  } else if (treeState === 'loading' || treeState === 'idle' || !runs) {
    body = view === 'tree' ? <TreeSkeleton /> : <Skeleton className="h-full w-full" />;
  } else if (treeState === 'conflict') {
    body = (
      <div className="p-4">
        <InlineMessage
          tone="warning"
          title={runSummary?.status === 'FAILED' ? 'This trace run failed' : 'This trace run has no lot tree'}
          action={
            <Button size="sm" icon={Plus} onClick={() => setDialogOpen(true)}>
              New trace run
            </Button>
          }
        >
          {runSummary?.error_message || treeError}
        </InlineMessage>
      </div>
    );
  } else if (treeState === 'notfound') {
    body = (
      <div className="p-4">
        <InlineMessage
          tone="warning"
          title="Trace run not found"
          action={
            <Button size="sm" onClick={() => onSelectRun(runs[0]?.id ?? null)}>
              Open the latest run
            </Button>
          }
        >
          The run in this link does not exist. It may have been removed by a demo reset.
        </InlineMessage>
      </div>
    );
  } else if (treeState === 'error' || !index) {
    body = (
      <div className="p-4">
        <InlineMessage
          tone="danger"
          title="Could not load the trace run"
          action={
            <Button size="sm" onClick={() => setTreeAttempt((a) => a + 1)}>
              Retry
            </Button>
          }
        >
          {treeError ?? 'The backend is not responding.'}
        </InlineMessage>
      </div>
    );
  } else if (view === 'tree') {
    body = (
      <ProvenanceTree
        index={index}
        runLabel={runLabel}
        leafId={validLeaf?.lot_id ?? null}
        trailIds={trailIds}
        highlightId={hoverId}
        filterCategory={filter}
        verify={verify}
        onSelectLeaf={selectLeaf}
        onSkipToTable={skipToTable}
      />
    );
  } else if (view === 'table') {
    body = (
      <div className="flex h-full flex-col p-3">
        <BlocksTable
          ref={tableRef}
          index={index}
          leafId={validLeaf?.lot_id ?? null}
          trailSet={trailSet}
          filterCategory={filter}
          onSelectLeaf={selectLeaf}
        />
      </div>
    );
  } else {
    body = (
      <div className="flex h-full flex-col overflow-auto p-4">
        <OfframpsView
          caseId={caseId}
          runId={effectiveRunId!}
          leafId={validLeaf?.lot_id ?? null}
          leafIds={leafIds}
          onSelectLeaf={selectLeaf}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-[680px] flex-1 flex-col gap-3">
      {header}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor="prov-run" className="text-dense font-medium text-ink">
            Trace run
          </label>
          {runs ? (
            <Select
              id="prov-run"
              className="h-8 w-auto max-w-[360px] text-dense"
              value={effectiveRunId ?? ''}
              onChange={(e) => onSelectRun(e.target.value)}
            >
              {runs.map((r, i) => (
                <option key={r.id} value={r.id}>
                  {runOptionLabel(r, i === 0)}
                </option>
              ))}
            </Select>
          ) : (
            <Skeleton className="h-8 w-64" />
          )}
        </div>
        {runSummary && (
          <div className="flex items-center gap-1.5 text-dense">
            <span className="text-ink-secondary">Merkle root</span>
            {runSummary.merkle_root ? (
              <Hash value={runSummary.merkle_root} kind="Merkle root" label="this trace run" />
            ) : (
              <span className="text-ink-muted">none, this run predates hash-linked blocks</span>
            )}
          </div>
        )}
        <Button size="sm" icon={Download} onClick={downloadSchedule} loading={scheduling} disabled={!effectiveRunId || scheduling}>
          Tracing schedule (CSV)
        </Button>
        <SegmentedControl<ViewKey>
          className="ml-auto"
          label="View"
          size="sm"
          value={view}
          onChange={setView}
          options={VIEW_OPTIONS}
        />
      </div>

      {view !== 'compare' && (
        <ReconciliationStrip
          recon={detail?.reconciliation ?? null}
          loading={!detail && treeState === 'loading'}
          filter={filter}
          onFilter={setFilter}
        />
      )}

      {filter && view !== 'compare' && (
        <p className="text-dense text-ink-secondary" role="status">
          Showing {midSentence(categoryMeta(filter).label)} leaves.{' '}
          <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={() => setFilter(null)}>
            Clear filter
          </button>
        </p>
      )}

      <div
        className={
          view === 'compare'
            ? 'flex min-h-0 flex-1 flex-col'
            : 'relative flex min-h-[520px] flex-1 overflow-hidden rounded-card border border-line bg-surface'
        }
      >
        <div className="relative min-w-0 flex-1">
          {view === 'compare' ? body : <div className="absolute inset-0">{body}</div>}
        </div>
        {showPanel && (
          <TrailPanel
            className={panelClass}
            runId={effectiveRunId}
            leaf={validLeaf}
            blocks={panelBlocks}
            trail={trail}
            load={trailLoad}
            loadError={trailError}
            verify={verify}
            verifying={verifying}
            verifyError={verifyError}
            onVerify={runVerify}
            onClear={clearTrail}
            onHoverBlock={setHoverId}
            suggestions={suggestions}
            onSelectLeaf={selectLeaf}
            originAmount={originAmount}
          />
        )}
      </div>
      {dialog}
    </div>
  );
};

export default ProvenancePage;
