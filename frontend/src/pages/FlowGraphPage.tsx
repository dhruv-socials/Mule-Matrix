import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Network, Play, RotateCw } from 'lucide-react';
import type { PageProps } from '../app/routes';
import { api, errorMessage, isNotFound } from '../api/client';
import type { AccountAssessment, GraphResponse } from '../types';
import {
  Badge,
  Button,
  CategorySwatch,
  EmptyState,
  GROUPS,
  GROUP_ORDER,
  InlineMessage,
  LoadingBlock,
  PageHeader,
  categoryMeta,
  color,
  useToast,
} from '../components/ui';
import { LiveFeedPanel, type WsEvent } from '../components/ui/LiveFeedPanel';
import { useWebSocket, type WsStatus } from '../hooks/useWebSocket';
import { InvestigationGraph, type GraphSelection } from '../components/graph/InvestigationGraph';
import { NodeDetailsPanel } from '../components/graph/NodeDetailsPanel';
import { TraceRunDialog } from '../components/graph/TraceRunDialog';
import { IdentityRequestDialog } from '../components/graph/IdentityRequestDialog';
import { RunSelect } from '../components/graph/RunSelect';
import { useCaseRun } from '../components/graph/useCaseRun';
import { computeHops } from '../components/graph/layout';

export const FlowGraphPage: React.FC<PageProps> = ({
  caseId,
  runId,
  activeCase,
  role,
  onSelectRun,
  onCaseChanged,
  onPendingRequestsChanged,
  dataVersion,
}) => {
  const toast = useToast();
  const caseRun = useCaseRun(caseId, runId, onSelectRun, dataVersion);
  const { run, shownId } = caseRun;

  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [graphState, setGraphState] = useState<'idle' | 'loading' | 'ready' | 'none' | 'error'>('idle');
  const [graphError, setGraphError] = useState<string | null>(null);
  const [graphVersion, setGraphVersion] = useState(0);
  const [selection, setSelection] = useState<GraphSelection>(null);

  const [traceOpen, setTraceOpen] = useState(false);
  const [identityFor, setIdentityFor] = useState<string | null>(null);
  const [showFeed, setShowFeed] = useState(false);
  const [feed, setFeed] = useState<WsEvent[]>([]);

  const [assessments, setAssessments] = useState<AccountAssessment[]>([]);
  useEffect(() => {
    if (!caseId || !shownId) return;
    let alive = true;
    api
      .getCaseAssessments(caseId, shownId)
      .then((rows) => alive && setAssessments(rows))
      .catch(() => alive && setAssessments([]));
    return () => {
      alive = false;
    };
  }, [caseId, shownId, dataVersion]);

  // ------------------------------------------------------------ graph of the shown run
  useEffect(() => {
    if (!caseId) return;
    if (caseRun.runs && caseRun.runs.length === 0) {
      setGraph(null);
      setGraphState('none');
      return;
    }
    if (!shownId) return;
    let alive = true;
    setGraphState('loading');
    setGraphError(null);
    api
      .getCaseGraph(caseId, shownId)
      .then((g) => {
        if (!alive) return;
        setGraph(g);
        setGraphState('ready');
        setSelection(null);
      })
      .catch((err) => {
        if (!alive) return;
        setGraph(null);
        if (isNotFound(err)) setGraphState('none');
        else {
          setGraphError(errorMessage(err));
          setGraphState('error');
        }
      });
    return () => {
      alive = false;
    };
  }, [caseId, shownId, caseRun.runs, graphVersion]);

  // ------------------------------------------------------------ live events
  const pushEvent = useCallback((e: WsEvent) => setFeed((prev) => [...prev.slice(-99), e]), []);

  const { status: caseWs } = useWebSocket<WsEvent>(
    caseId ? `/ws/investigation/${caseId}` : '',
    (event) => {
      pushEvent(event);
      if (event.type === 'TRACE_COMPLETED') caseRun.reload();
      if (event.type === 'IDENTITY_DECISION') {
        const p = event.payload;
        if (p.decision === 'APPROVED') toast.info(`Identity request for ${p.pseudo_id} approved`, `Reviewed by ${p.reviewer}.`);
        else toast.info(`Identity request for ${p.pseudo_id} rejected`, `Reviewed by ${p.reviewer}.`);
        onPendingRequestsChanged();
      }
    },
    !!caseId
  );
  const { status: globalWs } = useWebSocket<WsEvent>('/ws/global', pushEvent);
  const wsStatus: WsStatus =
    caseWs === 'open' || globalWs === 'open' ? 'open' : caseWs === 'connecting' || globalWs === 'connecting' ? 'connecting' : 'closed';

  // ------------------------------------------------------------ derived
  const nodes = graph?.nodes ?? [];
  const edges = graph?.edges ?? [];
  const hops = useMemo(() => computeHops(nodes, edges), [nodes, edges]);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = selection?.kind === 'node' ? nodeById.get(selection.id) ?? null : null;
  const selectedEdge = selection?.kind === 'edge' ? edges.find((e) => e.id === selection.id) ?? null : null;
  const groupsPresent = useMemo(() => {
    const s = new Set(nodes.filter((n) => n.is_endpoint && n.endpoint_type).map((n) => categoryMeta(n.endpoint_type).group));
    return GROUP_ORDER.filter((g) => s.has(g));
  }, [nodes]);
  const maxHop = nodes.length ? Math.max(...nodes.map((n) => hops.get(n.id) ?? 0)) : 0;

  // ------------------------------------------------------------ actions
  function handleTraceDone(r: Awaited<ReturnType<typeof api.runTrace>>) {
    setTraceOpen(false);
    onCaseChanged();
    caseRun.reload();
    onSelectRun(r.id);
    setSelection(null);
    if (r.status === 'FAILED') {
      toast.error('The trace run failed', r.error_message || 'No details were recorded.');
    } else {
      toast.success('Trace complete', `${r.total_accounts_discovered} accounts reached, ${r.total_endpoints} endpoints recorded.`);
    }
  }

  function handleIdentitySubmitted(pseudoId: string) {
    setIdentityFor(null);
    onPendingRequestsChanged();
    toast.success(`Identity request sent for ${pseudoId}`, 'A compliance reviewer must approve it in Disclosures.');
  }

  const canTrace = !!caseId && (activeCase?.origins?.length ?? 0) > 0;

  // ------------------------------------------------------------ render
  const header = (
    <PageHeader
      compact
      title="Flow graph"
      subtitle="Accounts the traced money reached, left to right by hop from the seed account. Select an account or transfer for details."
      meta={
        caseRun.runs && caseRun.runs.length > 0 ? (
          <>
            <RunSelect runs={caseRun.runs} value={shownId} onChange={(id) => onSelectRun(id)} />
            {graphState === 'ready' && nodes.length > 0 && (
              <span className="text-dense text-ink-secondary num">
                {nodes.length} accounts, {edges.length} transfers, {maxHop} {maxHop === 1 ? 'hop' : 'hops'}
              </span>
            )}
          </>
        ) : undefined
      }
      actions={
        <>
          <Button
            variant="ghost"
            size="sm"
            icon={Activity}
            aria-pressed={showFeed}
            onClick={() => setShowFeed((v) => !v)}
          >
            {showFeed ? 'Hide live feed' : 'Live feed'}
          </Button>
          <Button variant="primary" size="sm" icon={Play} disabled={!canTrace} onClick={() => setTraceOpen(true)}>
            New trace run
          </Button>
        </>
      }
    />
  );

  let canvas: React.ReactNode;
  if (caseRun.error) {
    canvas = (
      <div className="p-6">
        <InlineMessage
          tone="danger"
          title="Trace runs could not be loaded"
          action={
            <Button size="sm" icon={RotateCw} onClick={caseRun.reload}>
              Try again
            </Button>
          }
        >
          {caseRun.error}
        </InlineMessage>
      </div>
    );
  } else if (graphState === 'error') {
    canvas = (
      <div className="p-6">
        <InlineMessage
          tone="danger"
          title="The graph could not be loaded"
          action={
            <Button size="sm" icon={RotateCw} onClick={() => setGraphVersion((v) => v + 1)}>
              Try again
            </Button>
          }
        >
          {graphError}
        </InlineMessage>
      </div>
    );
  } else if (graphState === 'none') {
    canvas = (
      <EmptyState
        bare
        icon={Network}
        title="No trace run yet"
        description={
          canTrace
            ? 'Run a trace to map where the reported money went.'
            : 'This case has no origin transfer to trace from.'
        }
        action={
          canTrace ? (
            <Button variant="secondary" icon={Play} onClick={() => setTraceOpen(true)}>
              New trace run
            </Button>
          ) : undefined
        }
        className="h-full"
      />
    );
  } else if (graphState !== 'ready') {
    canvas = (
      <div className="p-6">
        <LoadingBlock label="Loading the flow graph" rows={5} />
      </div>
    );
  } else if (run?.status === 'FAILED') {
    canvas = (
      <div className="p-6">
        <InlineMessage tone="danger" title="This trace run failed">
          {run.error_message || 'No details were recorded.'} Choose another run or start a new one.
        </InlineMessage>
      </div>
    );
  } else if (nodes.length === 0) {
    canvas = (
      <EmptyState
        bare
        icon={Network}
        title="This run reached no accounts"
        description="No transfers met the run's settings. Try a lower minimum amount or more hops."
        className="h-full"
      />
    );
  } else {
    canvas = (
      <InvestigationGraph
        nodesData={nodes}
        edgesData={edges}
        selection={selection}
        onSelect={setSelection}
        label={`Flow graph of ${nodes.length} accounts. Tab to an account and press Enter to see its details.`}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header}

      <div className="flex flex-1 flex-col gap-4 lg:flex-row">
        <div className="relative h-[60vh] min-h-[440px] flex-1 overflow-hidden rounded-card border border-line bg-canvas lg:h-[calc(100vh-15rem)]">
          {canvas}
        </div>
        {(selectedNode || selectedEdge) && (
          <NodeDetailsPanel
            node={selectedNode ? { ...selectedNode, hop: hops.get(selectedNode.id) } : null}
            edge={selectedEdge}
            pseudoOf={(id) => nodeById.get(id)?.pseudo_id ?? 'Unknown account'}
            role={role}
            onClose={() => setSelection(null)}
            onRequestIdentity={(pid) => setIdentityFor(pid)}
            assessment={selectedNode ? assessments.find((a) => a.account_id === selectedNode.id || a.account_pseudo_id === selectedNode.pseudo_id) ?? null : null}
          />
        )}
      </div>

      {graphState === 'ready' && nodes.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-dense text-ink-secondary" aria-label="Legend">
          <span className="flex items-center gap-2">
            <Badge tone="inverse" size="sm">
              Seed account
            </Badge>
            where the reported money left
          </span>
          <span className="flex items-center gap-2">
            <svg width="28" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="28" y2="4" stroke={color.edge} strokeWidth="2" />
            </svg>
            Transfer, thicker for more traced value
          </span>
          <span className="flex items-center gap-2">
            <svg width="28" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="28" y2="4" stroke={color.edge} strokeWidth="2" strokeDasharray="6 5" />
            </svg>
            Reversal
          </span>
          <span className="flex items-center gap-2">
            <svg width="28" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="28" y2="4" stroke={color.trail} strokeWidth="2.5" />
            </svg>
            Selected
          </span>
          {groupsPresent.map((g) => (
            <span key={g} className="flex items-center gap-2">
              <CategorySwatch group={g} />
              {GROUPS[g].label}
            </span>
          ))}
        </div>
      )}

      {showFeed && <LiveFeedPanel className="mt-4 h-64" events={feed} wsStatus={wsStatus} onClose={() => setShowFeed(false)} />}

      {caseId && (
        <TraceRunDialog open={traceOpen} caseId={caseId} onClose={() => setTraceOpen(false)} onDone={handleTraceDone} />
      )}
      {caseId && (
        <IdentityRequestDialog
          open={!!identityFor}
          caseId={caseId}
          caseRef={activeCase?.case_ref}
          pseudoId={identityFor}
          onClose={() => setIdentityFor(null)}
          onSubmitted={handleIdentitySubmitted}
        />
      )}
    </div>
  );
};

export default FlowGraphPage;
