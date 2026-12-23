import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Clock, History, Play, RotateCw } from 'lucide-react';
import type { PageProps } from '../app/routes';
import { api, errorMessage, isConflict, isNotFound } from '../api/client';
import type { Block, TreeResponse } from '../types';
import {
  Badge,
  Button,
  CategoryTag,
  Checkbox,
  EmptyState,
  Field,
  InlineMessage,
  LoadingBlock,
  Money,
  PageHeader,
  Select,
  StatStrip,
  channelLabel,
  cn,
  endpointLabel,
  formatDate,
  formatDuration,
  formatTime,
  inr,
  parseDate,
} from '../components/ui';
import { RunSelect } from '../components/graph/RunSelect';
import { useCaseRun } from '../components/graph/useCaseRun';

/** MM-DWELL fires when money leaves within 60 minutes of arriving. */
const SHORT_DWELL_SECONDS = 60 * 60;

interface TimelineTransfer {
  ref: string;
  at: Date | null;
  channel: string | null;
  from: string | null;
  fromBank: string | null;
  to: string | null;
  toBank: string | null;
  /** Traced amount in paise (integer, exact) */
  tracedPaise: number;
  hop: number;
  /** Shortest receive-to-send gap of the traced money moved by this transfer */
  dwell: number | null;
  isSeed: boolean;
  lotIds: string[];
  /** Off-ramp category when this transfer ends a branch */
  endpoint: string | null;
}

function flatten(root: Block): Block[] {
  const out: Block[] = [];
  const stack = [root];
  while (stack.length) {
    const b = stack.pop()!;
    out.push(b);
    for (let i = b.children.length - 1; i >= 0; i--) stack.push(b.children[i]);
  }
  return out;
}

function buildTransfers(blocks: Block[]): TimelineTransfer[] {
  const byRef = new Map<string, TimelineTransfer>();
  for (const b of blocks) {
    // Real money movements carry a channel; RETAINED, HOP_LIMIT and CYCLE leaves do not
    if (!b.channel || !b.transfer_ref) continue;
    const at = parseDate(b.timestamp ?? null);
    let t = byRef.get(b.transfer_ref);
    if (!t) {
      t = {
        ref: b.transfer_ref,
        at,
        channel: b.channel,
        from: b.from_pseudo_id ?? null,
        fromBank: b.from_bank_code ?? null,
        to: b.account_pseudo_id ?? null,
        toBank: b.account_bank_code ?? null,
        tracedPaise: 0,
        hop: b.hop,
        dwell: null,
        isSeed: b.kind === 'ROOT',
        lotIds: [],
        endpoint: null,
      };
      byRef.set(b.transfer_ref, t);
    }
    t.tracedPaise += Math.round(Number(b.amount) * 100);
    t.lotIds.push(b.lot_id);
    t.isSeed = t.isSeed || b.kind === 'ROOT';
    if (at && (!t.at || at < t.at)) t.at = at;
    if (b.dwell_seconds !== null && b.dwell_seconds !== undefined) {
      t.dwell = t.dwell === null ? b.dwell_seconds : Math.min(t.dwell, b.dwell_seconds);
    }
    if (b.endpoint && !t.endpoint) t.endpoint = b.endpoint.category;
  }
  return Array.from(byRef.values()).sort(
    (a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0) || a.hop - b.hop || a.ref.localeCompare(b.ref)
  );
}

function elapsed(seconds: number): string {
  return seconds <= 0 ? 'Start' : `+${formatDuration(seconds)}`;
}

export const TimelineView: React.FC<PageProps> = ({ caseId, runId, leafId, onSelectRun, onSelectLeaf, onNavigate, dataVersion }) => {
  const caseRun = useCaseRun(caseId, runId, onSelectRun, dataVersion);
  const { shownId } = caseRun;

  const [tree, setTree] = useState<TreeResponse | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'none' | 'failed' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [trailOnly, setTrailOnly] = useState(false);

  useEffect(() => {
    if (caseRun.runs && caseRun.runs.length === 0) {
      setTree(null);
      setState('none');
      return;
    }
    if (!shownId) return;
    let alive = true;
    setState('loading');
    setError(null);
    api
      .getTraceTree(shownId)
      .then((t) => {
        if (!alive) return;
        setTree(t);
        setState('ready');
      })
      .catch((err) => {
        if (!alive) return;
        setTree(null);
        if (isNotFound(err)) setState('none');
        else if (isConflict(err)) {
          setError(errorMessage(err));
          setState('failed');
        } else {
          setError(errorMessage(err));
          setState('error');
        }
      });
    return () => {
      alive = false;
    };
  }, [shownId, caseRun.runs, version]);

  const blocks = useMemo(() => (tree ? flatten(tree.root) : []), [tree]);
  const transfers = useMemo(() => buildTransfers(blocks), [blocks]);
  const leaves = useMemo(
    () => blocks.filter((b) => b.children.length === 0).sort((a, b) => Number(b.amount) - Number(a.amount)),
    [blocks]
  );

  // Lots on the selected trail: walk from the leaf up to the root
  const trailLots = useMemo(() => {
    const set = new Set<string>();
    if (!leafId || !blocks.length) return set;
    const byId = new Map(blocks.map((b) => [b.lot_id, b]));
    let cur = byId.get(leafId);
    while (cur) {
      set.add(cur.lot_id);
      cur = cur.parent_lot_id ? byId.get(cur.parent_lot_id) : undefined;
    }
    return set;
  }, [leafId, blocks]);
  const trailActive = trailLots.size > 0;
  const onTrail = (t: TimelineTransfer) => t.lotIds.some((id) => trailLots.has(id));
  const shown = trailActive && trailOnly ? transfers.filter(onTrail) : transfers;

  const t0 = transfers[0]?.at?.getTime() ?? 0;
  const lastAt = transfers.length ? transfers[transfers.length - 1].at?.getTime() ?? t0 : t0;
  const dwells = transfers.map((t) => t.dwell).filter((d): d is number => d !== null);
  const shortDwells = dwells.filter((d) => d < SHORT_DWELL_SECONDS).length;
  const medianDwell = dwells.length ? [...dwells].sort((a, b) => a - b)[Math.floor(dwells.length / 2)] : null;

  const header = (
    <PageHeader
      compact
      title="Timeline"
      subtitle="Traced transfers in time order. The gap shows how long the money sat in an account before it moved on."
      meta={
        caseRun.runs && caseRun.runs.length > 0 ? (
          <RunSelect runs={caseRun.runs} value={shownId} onChange={(id) => onSelectRun(id)} />
        ) : undefined
      }
    />
  );

  let body: React.ReactNode;
  if (caseRun.error || state === 'error') {
    body = (
      <InlineMessage
        tone="danger"
        title="The timeline could not be loaded"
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
  } else if (state === 'none') {
    body = (
      <EmptyState
        icon={History}
        title="No trace run yet"
        description="The timeline lists the transfers a trace follows. Start a trace from the flow graph."
        action={
          <Button icon={Play} onClick={() => onNavigate({ view: 'flow' })}>
            Go to flow graph
          </Button>
        }
      />
    );
  } else if (state === 'failed') {
    body = (
      <InlineMessage tone="danger" title="This trace run has no transfers to show">
        {error} Choose another run.
      </InlineMessage>
    );
  } else if (state === 'loading') {
    body = <LoadingBlock label="Loading the timeline" rows={6} />;
  } else if (transfers.length === 0) {
    body = <EmptyState icon={History} title="This run followed no transfers" description="The trace stopped at the seed account." />;
  } else {
    body = (
      <div className="space-y-5">
        <StatStrip
          items={[
            { label: 'Transfers', value: <span className="num">{transfers.length}</span> },
            {
              label: 'Seed to last transfer',
              value: <span className="num">{formatDuration((lastAt - t0) / 1000) || '0 s'}</span>,
            },
            {
              label: 'Median gap before sending',
              value: <span className="num">{medianDwell === null ? '–' : formatDuration(medianDwell)}</span>,
            },
            {
              label: 'Sent on within an hour',
              value: (
                <span className="num">
                  {shortDwells} of {dwells.length}
                </span>
              ),
            },
          ]}
        />

        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <Field label="Trail" hint="Mark the transfers that carried money to one endpoint." className="min-w-[18rem] max-w-xl flex-1">
            {(p) => (
              <Select {...p} value={leafId ?? ''} onChange={(e) => onSelectLeaf(e.target.value || null)}>
                <option value="">No trail selected</option>
                {leaves.map((l) => (
                  <option key={l.lot_id} value={l.lot_id}>
                    {l.lot_ref} · {l.account_pseudo_id ?? 'unknown'} ·{' '}
                    {l.endpoint ? endpointLabel(l.endpoint.category) : l.transfer_ref} · {inr(l.amount)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {trailActive && (
            <div className="flex flex-wrap items-center gap-3 pb-6">
              <Checkbox label="Show trail transfers only" checked={trailOnly} onChange={(e) => setTrailOnly(e.target.checked)} />
              <Button size="sm" variant="ghost" onClick={() => onNavigate({ view: 'provenance', leafId })}>
                Open trail in provenance
              </Button>
            </div>
          )}
        </div>

        <ol className="rounded-card border border-line bg-surface" aria-label="Transfers in time order">
          {shown.map((t, i) => {
            const trail = trailActive && onTrail(t);
            const prevDay = i > 0 ? formatDate(shown[i - 1].at) : null;
            const day = formatDate(t.at);
            const short = t.dwell !== null && t.dwell < SHORT_DWELL_SECONDS;
            return (
              <li
                key={t.ref}
                className={cn(
                  'grid grid-cols-[5.5rem_1fr] gap-x-4 border-b border-line px-4 py-3 last:border-b-0 sm:grid-cols-[7rem_1fr]',
                  trail && 'bg-flame-50 shadow-row-selected'
                )}
              >
                <div className="text-right">
                  {day !== prevDay && <div className="text-meta text-ink-muted">{day}</div>}
                  <div className="font-medium text-ink num">{formatTime(t.at, true)}</div>
                  <div className="text-meta text-ink-muted num">{elapsed(t0 && t.at ? (t.at.getTime() - t0) / 1000 : 0)}</div>
                </div>

                <div className="min-w-0">
                  {t.dwell !== null && (
                    <div className={cn('mb-1.5 flex items-center gap-1.5 text-dense', short ? 'text-warning' : 'text-ink-secondary')}>
                      <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                      <span>
                        Held <span className="num font-medium">{formatDuration(t.dwell)}</span> at{' '}
                        <span className="id">{t.from}</span> before this transfer
                        {short ? ', under an hour' : ''}
                      </span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="id text-ink">{t.ref}</span>
                      {t.channel && <Badge tone="neutral">{channelLabel(t.channel)}</Badge>}
                      {t.isSeed && <Badge tone="inverse">Seed transfer</Badge>}
                      {trail && <Badge tone="selected">On trail</Badge>}
                      {t.endpoint && <CategoryTag category={t.endpoint} size="sm" />}
                      <span className="text-meta text-ink-muted">hop {t.hop}</span>
                    </div>
                    <div className="text-right">
                      <Money value={t.tracedPaise / 100} className="text-title font-medium text-ink" />
                      <div className="text-meta text-ink-muted">traced</div>
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-dense">
                    <span className="id">{t.from ?? 'Unknown'}</span>
                    {t.fromBank && <span className="text-ink-muted">{t.fromBank}</span>}
                    <ArrowRight className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                    <span className="sr-only">to</span>
                    <span className="id">{t.to ?? 'Unknown'}</span>
                    {t.toBank && <span className="text-ink-muted">{t.toBank}</span>}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
        <p className="text-meta text-ink-muted">
          Traced amounts follow the run's allocation policy. Total traced across transfers:{' '}
          <Money value={transfers.reduce((s, t) => s + t.tracedPaise, 0) / 100} />, which counts money again at every hop it moves.
        </p>
      </div>
    );
  }

  return (
    <div>
      {header}
      {body}
    </div>
  );
};

export default TimelineView;
