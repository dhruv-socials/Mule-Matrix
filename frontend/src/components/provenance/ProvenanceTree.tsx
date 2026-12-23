/**
 * Provenance tree canvas: hash-linked fund-lot blocks, left to right, one column per depth.
 * Layout is computed by hand in layout.ts; React Flow only renders and pans.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  useViewport,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ChevronDown, ChevronUp, CircleX, Unlink, Maximize, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { EndpointCategory, VerifyResponse } from '../../types';
import {
  categoryMeta,
  channelLabel,
  cn,
  color,
  formatDuration,
  formatTime,
  GROUP_ORDER,
  GROUPS,
  CATEGORY_ORDER,
  Hash,
  IconButton,
  inr,
  inrCompact,
  motion,
  pct,
  prefersReducedMotion,
  RiskBadge,
} from '../ui';
import {
  COLUMN_WIDTH,
  edgeWidth,
  layoutTree,
  leafCategory,
  NODE_HEIGHT,
  NODE_WIDTH,
  type FlatBlock,
  type Placed,
  type TreeIndex,
} from './layout';
import { stopReasonLabel } from './BlocksTable';

// ------------------------------------------------------------------ context shared with nodes and edges

interface TreeCtxValue {
  index: TreeIndex;
  trailSet: Set<string>;
  leafId: string | null;
  hasTrail: boolean;
  activeId: string;
  focusedId: string | null;
  highlightId: string | null;
  selectedBlockId: string | null;
  filterCategory: EndpointCategory | null;
  unverifiedIds: Set<string>;
  brokenId: string | null;
  onActivate: (id: string) => void;
  onNodeKey: (e: React.KeyboardEvent, id: string) => void;
  onNodeFocus: (id: string | null) => void;
}

const TreeCtx = createContext<TreeCtxValue | null>(null);
const useTreeCtx = () => useContext(TreeCtx)!;

export const nodeDomId = (id: string) => `pnode-${id}`;

const RISKY = new Set(['HIGH', 'CRITICAL']);

function accountShort(b: FlatBlock) {
  return [b.account_bank_code, b.account_pseudo_id].filter(Boolean).join(' account ') || 'unknown account';
}

export function blockAccessibleName(b: FlatBlock, onTrail: boolean): string {
  const parts = [
    b.kind === 'ROOT' ? `Seed transfer ${b.transfer_ref ?? ''}`.trim() : `Lot ${b.lot_ref}`,
    accountShort(b),
    inr(b.amount),
    `${pct(b.pct_of_origin)} of origin`,
    `hop ${b.hop}`,
  ];
  const t = formatTime(b.timestamp);
  if (t) parts.push(t);
  if (b.account_risk) parts.push(`risk ${b.account_risk.band.toLowerCase()}`);
  if (b.isLeaf) parts.push(`off-ramp ${b.endpoint ? categoryMeta(b.endpoint.category).label : 'not classified'}`);
  if (b.isLeaf && b.stop_reason) parts.push(`stopped: ${stopReasonLabel(b.stop_reason)}`);
  if (b.isLeaf && b.chain_status === 'documentary_chain_broken') parts.push('documentary chain broken');
  if (onTrail) parts.push('on the selected trail');
  return parts.join(', ');
}

// ------------------------------------------------------------------ nodes

type BlockNodeData = { block: FlatBlock };
type AggNodeData = { parentId: string; count: number; total: number; depth: number };
type BlockRFNode = Node<BlockNodeData, 'block'>;
type AggRFNode = Node<AggNodeData, 'aggregate'>;

const hiddenHandle: React.CSSProperties = { opacity: 0, pointerEvents: 'none', width: 1, height: 1, minWidth: 0, minHeight: 0, border: 0 };

const nodeFocus =
  'outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-n-900';

const BlockNode: React.FC<NodeProps<BlockRFNode>> = ({ data }) => {
  const ctx = useTreeCtx();
  const b = data.block;
  const id = b.lot_id;
  const onTrail = ctx.trailSet.has(id);
  const isRoot = b.kind === 'ROOT';
  const cat = b.isLeaf ? leafCategory(b) : null;
  const meta = cat ? categoryMeta(cat) : null;
  const filteredOut = ctx.filterCategory !== null && b.isLeaf && cat !== ctx.filterCategory;
  const recessive = (ctx.hasTrail && !onTrail) || filteredOut;
  const unverified = ctx.unverifiedIds.has(id);
  const broken = ctx.brokenId === id;
  const highlighted = ctx.highlightId === id;
  const selectedBlock = ctx.selectedBlockId === id;
  const risky = b.account_risk && RISKY.has(b.account_risk.band);

  let ring: string | undefined;
  if (broken) ring = `inset 0 0 0 2px ${color.broken}`;
  else if (onTrail) ring = `inset 0 0 0 2px ${color.trail}`;
  else if (selectedBlock) ring = `inset 0 0 0 2px ${color.n900}`;

  const Icon = meta?.icon;
  const g = meta?.groupMeta;

  return (
    <div
      id={nodeDomId(id)}
      role="treeitem"
      aria-level={b.depth + 1}
      aria-selected={b.isLeaf ? ctx.leafId === id : undefined}
      aria-expanded={b.isLeaf ? undefined : true}
      aria-label={blockAccessibleName(b, onTrail)}
      tabIndex={ctx.activeId === id ? 0 : -1}
      title={b.account_pseudo_id ?? undefined}
      onClick={() => ctx.onActivate(id)}
      onKeyDown={(e) => ctx.onNodeKey(e, id)}
      onFocus={() => ctx.onNodeFocus(id)}
      onBlur={() => ctx.onNodeFocus(null)}
      className={cn(
        'group relative flex h-full w-full cursor-pointer flex-col justify-between rounded-control border px-2.5 py-2 text-left',
        'transition-[border-color,box-shadow,background-color] duration-200 ease-out motion-reduce:transition-none',
        nodeFocus,
        isRoot
          ? 'border-n-1000 bg-n-1000 text-n-0'
          : b.isLeaf && g?.hollow
            ? 'border-dashed border-control bg-surface text-ink'
            : 'border-line bg-surface text-ink hover:border-control',
        recessive && !isRoot && 'bg-n-25',
        highlighted && 'outline outline-2 outline-offset-2 outline-n-900'
      )}
      style={ring ? { boxShadow: ring, borderColor: 'transparent' } : undefined}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} style={hiddenHandle} />
      <Handle type="source" position={Position.Right} isConnectable={false} style={hiddenHandle} />

      {/* Line 1 */}
      <div className="flex min-w-0 items-center gap-1.5" aria-hidden="true">
        {isRoot ? (
          <>
            <span className="text-meta font-medium">Seed transfer</span>
            <span className="truncate font-mono text-meta text-n-300">{b.transfer_ref}</span>
          </>
        ) : (
          <>
            {b.account_bank_code && (
              <span className="shrink-0 rounded-tag bg-n-100 px-1 font-mono text-meta text-ink">{b.account_bank_code}</span>
            )}
            <span className="min-w-0 truncate font-mono text-meta text-ink">{b.account_pseudo_id ?? 'Unknown account'}</span>
          </>
        )}
        <span className="ml-auto shrink-0">
          {unverified ? (
            <span className="rounded-tag border border-dashed border-control px-1 text-meta text-ink-secondary">Unverified</span>
          ) : risky ? (
            <RiskBadge risk={b.account_risk} hideScore size="sm" />
          ) : null}
        </span>
      </div>

      {/* Line 2 */}
      <div className="flex items-baseline justify-between gap-2" aria-hidden="true">
        <span className="num text-body font-medium">{inr(b.amount)}</span>
        <span className={cn('num text-meta', isRoot ? 'text-n-300' : 'text-ink-muted')}>{pct(b.pct_of_origin)}</span>
      </div>

      {/* Line 3 */}
      <div className="flex min-w-0 items-center gap-1.5 text-meta" aria-hidden="true">
        {b.isLeaf && !isRoot ? (
          <>
            <span
              className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-tag"
              style={{
                background: g?.hollow || !g ? 'transparent' : g.fill,
                border: g?.hollow || !g ? `1.5px dashed ${color.n400}` : undefined,
              }}
            >
              {Icon && (
                <Icon className={cn('h-3 w-3', g?.hollow ? 'text-ink-secondary' : 'text-n-0')} strokeWidth={2} aria-hidden="true" />
              )}
            </span>
            <span className="truncate text-ink">{meta ? meta.label : 'Not classified'}</span>
            {b.chain_status === 'documentary_chain_broken' && (
              <Unlink className="h-3 w-3 shrink-0 text-warn" strokeWidth={2} aria-hidden="true" />
            )}
            {b.stop_reason && (
              <span
                className="ml-auto shrink-0 truncate rounded-tag bg-n-100 px-1 text-ink-secondary"
                title={b.chain_status === 'documentary_chain_broken' ? 'Documentary chain broken after cash withdrawal' : undefined}
              >
                {stopReasonLabel(b.stop_reason)}
              </span>
            )}
          </>
        ) : (
          <span className={cn('truncate', isRoot ? 'text-n-300' : 'text-ink-muted')}>
            {isRoot
              ? [b.account_bank_code, b.account_pseudo_id].filter(Boolean).join(' ')
              : `Hop ${b.hop}${b.timestamp ? `, ${formatTime(b.timestamp)}` : ''}`}
          </span>
        )}
      </div>
    </div>
  );
};

const AggregateNode: React.FC<NodeProps<AggRFNode>> = ({ id, data }) => {
  const ctx = useTreeCtx();
  const recessive = ctx.hasTrail || ctx.filterCategory !== null;
  return (
    <div
      id={nodeDomId(id)}
      role="treeitem"
      aria-level={data.depth + 1}
      aria-expanded={false}
      aria-label={`${data.count} smaller branches, ${inr(data.total)} in total. Press Enter to show them.`}
      tabIndex={ctx.activeId === id ? 0 : -1}
      onClick={() => ctx.onActivate(id)}
      onKeyDown={(e) => ctx.onNodeKey(e, id)}
      onFocus={() => ctx.onNodeFocus(id)}
      onBlur={() => ctx.onNodeFocus(null)}
      className={cn(
        'flex h-full w-full cursor-pointer flex-col justify-center gap-0.5 rounded-control border border-line px-2.5 text-left',
        'transition-colors duration-200 ease-out hover:border-control motion-reduce:transition-none',
        nodeFocus,
        recessive ? 'bg-n-50' : 'bg-n-100'
      )}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} style={hiddenHandle} />
      <span className="text-body font-medium text-ink" aria-hidden="true">
        +{data.count} smaller branches
      </span>
      <span className="num text-meta text-ink-secondary" aria-hidden="true">
        {inr(data.total)}, show them
      </span>
    </div>
  );
};

// Module scope so React Flow does not warn about new objects each render.
const nodeTypes = { block: BlockNode, aggregate: AggregateNode };

// ------------------------------------------------------------------ edges

type FlowEdgeData = {
  width: number;
  stroke: string;
  dashed: boolean;
  onTrail: boolean;
  broken: boolean;
  showAmount: boolean;
  amount: number;
  tooltip: { title: string; lines: string[] };
};
type FlowRFEdge = Edge<FlowEdgeData, 'flow'>;

const FlowEdge: React.FC<EdgeProps<FlowRFEdge>> = ({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}) => {
  const ctx = useTreeCtx();
  const [hover, setHover] = useState(false);
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  if (!data) return null;
  const showTip = hover || ctx.focusedId === target;
  void source;
  return (
    <>
      <path
        id={id}
        d={path}
        fill="none"
        stroke={data.stroke}
        strokeWidth={data.width}
        strokeLinecap="butt"
        strokeDasharray={data.dashed ? '6 4' : undefined}
        className={cn('react-flow__edge-path', data.onTrail && 'trail-edge')}
        style={{ stroke: data.stroke, strokeWidth: data.width }}
      />
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={Math.max(14, data.width + 6)}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
      />
      <EdgeLabelRenderer>
        {data.broken && (
          <div
            className="nodrag nopan pointer-events-none absolute rounded-full bg-surface"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            aria-hidden="true"
          >
            <CircleX className="h-5 w-5 text-danger" strokeWidth={2} />
          </div>
        )}
        {data.showAmount && !showTip && !data.broken && (
          <div
            className="nodrag nopan pointer-events-none absolute rounded-tag bg-surface/90 px-1 num text-meta text-ink-secondary"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            aria-hidden="true"
          >
            {inr(data.amount)}
          </div>
        )}
        {showTip && (
          <div
            className="nodrag nopan pointer-events-none absolute z-overlay w-max max-w-[260px] rounded-control border border-line bg-surface px-2.5 py-2 text-meta text-ink shadow-float"
            style={{ transform: `translate(-50%, calc(-100% - 10px)) translate(${labelX}px, ${labelY}px)` }}
            aria-hidden="true"
          >
            <div className="font-mono text-meta text-ink">{data.tooltip.title}</div>
            {data.tooltip.lines.map((l) => (
              <div key={l} className="num text-ink-secondary">
                {l}
              </div>
            ))}
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
};

const edgeTypes = { flow: FlowEdge };

// ------------------------------------------------------------------ overlays

const HopHeaders: React.FC<{ columns: ReturnType<typeof layoutTree>['columns'] }> = ({ columns }) => {
  const { x, zoom } = useViewport();
  return (
    <>
      {/* Faint column guides behind the canvas */}
      <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden" aria-hidden="true">
        {columns.map((c) => (
          <div
            key={c.depth}
            className="absolute bottom-0 top-0 w-px bg-n-200"
            style={{ left: (c.x + NODE_WIDTH / 2) * zoom + x }}
          />
        ))}
      </div>
      <div
        className="pointer-events-none absolute inset-x-0 top-0 z-[5] h-11 overflow-hidden border-b border-line bg-canvas/95"
        aria-hidden="true"
      >
        {columns.map((c) => {
          const hops = [...new Set(c.blocks.map((b) => b.hop))].sort((a, b) => a - b);
          const times = c.blocks
            .map((b) => b.timestamp)
            .filter((t): t is string => !!t)
            .sort();
          const label =
            c.depth === 0
              ? 'Hop 0'
              : hops.length === 0
                ? `Column ${c.depth}`
                : hops.length === 1
                  ? `Hop ${hops[0]}`
                  : `Hops ${hops[0]} to ${hops[hops.length - 1]}`;
          const first = formatTime(times[0]);
          const last = formatTime(times[times.length - 1]);
          const sub = c.depth === 0 ? 'Seed' : first ? (first === last ? first : `${first} to ${last}`) : '';
          return (
            <div
              key={c.depth}
              className="absolute top-1.5 whitespace-nowrap"
              style={{ left: c.x * zoom + x, width: Math.max(80, NODE_WIDTH * zoom) }}
            >
              <div className="text-meta font-medium text-ink">{label}</div>
              <div className="num text-meta text-ink-muted">{sub}</div>
            </div>
          );
        })}
      </div>
    </>
  );
};

const Legend: React.FC<{ rootAmount: number }> = ({ rootAmount }) => {
  const [open, setOpen] = useState(true);
  const steps = [rootAmount, rootAmount / 10, rootAmount / 100];
  return (
    <div className="absolute bottom-3 left-3 z-[5] max-w-[300px] rounded-card border border-line bg-surface text-meta text-ink shadow-float">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-3 rounded-card px-3 py-2 text-dense font-medium"
      >
        Legend
        {open ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronUp className="h-4 w-4" aria-hidden="true" />}
      </button>
      {open && (
        <div className="space-y-2 border-t border-line px-3 pb-3 pt-2">
          <ul className="space-y-1.5">
            {GROUP_ORDER.map((gk) => {
              const g = GROUPS[gk];
              const cats = CATEGORY_ORDER.filter((c) => categoryMeta(c).group === gk).map((c) => categoryMeta(c).label);
              return (
                <li key={gk} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className="mt-0.5 inline-block h-3 w-3 shrink-0 rounded-[2px]"
                    style={{ background: g.hollow ? 'transparent' : g.fill, border: g.hollow ? `1.5px dashed ${g.fill}` : undefined }}
                  />
                  <span>
                    <span className="font-medium">{g.label}</span>
                    <span className="text-ink-muted">: {cats.join(', ')}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="space-y-1 border-t border-line pt-2">
            <div className="text-ink-secondary">Edge width is the amount carried</div>
            {steps.map((s) => (
              <div key={s} className="flex items-center gap-2">
                <svg width="40" height="12" aria-hidden="true">
                  <line x1="0" x2="40" y1="6" y2="6" stroke={color.edge} strokeWidth={edgeWidth(s, rootAmount)} />
                </svg>
                <span className="num">{inrCompact(s)}</span>
              </div>
            ))}
            <div className="flex items-center gap-2">
              <svg width="40" height="12" aria-hidden="true">
                <line x1="0" x2="40" y1="6" y2="6" stroke={color.trail} strokeWidth={3} />
              </svg>
              <span>Selected trail</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const ZoomControls: React.FC = () => {
  const rf = useReactFlow();
  const duration = prefersReducedMotion() ? 0 : motion.fitView;
  return (
    <div className="absolute bottom-3 right-3 z-[5] flex flex-col overflow-hidden rounded-control border border-line bg-surface">
      <IconButton label="Zoom in" icon={ZoomIn} size="sm" onClick={() => rf.zoomIn({ duration })} />
      <IconButton label="Zoom out" icon={ZoomOut} size="sm" onClick={() => rf.zoomOut({ duration })} />
      <IconButton label="Fit tree to view" icon={Maximize} size="sm" onClick={() => rf.fitView({ duration, padding: 0.12, maxZoom: 1 })} />
    </div>
  );
};

const BlockCard: React.FC<{ block: FlatBlock; onClose: () => void }> = ({ block, onClose }) => (
  <section
    aria-label={`Block ${block.lot_ref}`}
    className="absolute left-3 top-14 z-[6] w-[300px] rounded-card border border-line bg-surface p-3 text-dense shadow-float"
  >
    <div className="mb-2 flex items-start justify-between gap-2">
      <div>
        <h3 className="text-body font-medium text-ink">
          {block.kind === 'ROOT' ? 'Seed block' : 'Block'} <span className="id">{block.lot_ref}</span>
        </h3>
        <p className="text-meta text-ink-muted">Selecting an internal block does not change the trail.</p>
      </div>
      <IconButton label={`Close details of block ${block.lot_ref}`} icon={X} size="xs" onClick={onClose} />
    </div>
    <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-1">
      <dt className="text-ink-muted">Holder</dt>
      <dd className="id truncate">{[block.account_bank_code, block.account_pseudo_id].filter(Boolean).join(' ') || 'Unknown'}</dd>
      <dt className="text-ink-muted">Amount</dt>
      <dd className="num">{inr(block.amount)}</dd>
      <dt className="text-ink-muted">Reached off-ramps</dt>
      <dd className="num">
        {inr(block.subtreeTotal)} in {block.leafCount} {block.leafCount === 1 ? 'leaf' : 'leaves'}
      </dd>
      <dt className="text-ink-muted">Hop</dt>
      <dd className="num">
        {block.hop}
        {block.timestamp ? `, ${formatTime(block.timestamp)}` : ''}
      </dd>
      {block.transfer_ref && (
        <>
          <dt className="text-ink-muted">Transfer</dt>
          <dd className="id truncate">{block.transfer_ref}</dd>
        </>
      )}
      <dt className="text-ink-muted">Block hash</dt>
      <dd>
        <Hash value={block.block_hash} label={`block ${block.lot_ref}`} head={6} tail={6} />
      </dd>
    </dl>
  </section>
);

// ------------------------------------------------------------------ main component

export interface ProvenanceTreeProps {
  index: TreeIndex;
  /** For the tree's accessible name, for example "trace run of 23 Dec 2026, 14:07 IST" */
  runLabel: string;
  leafId: string | null;
  trailIds: string[];
  highlightId: string | null;
  filterCategory: EndpointCategory | null;
  verify: VerifyResponse | null;
  onSelectLeaf: (leafId: string) => void;
  onSkipToTable: () => void;
}

const TreeInner: React.FC<ProvenanceTreeProps> = ({
  index,
  runLabel,
  leafId,
  trailIds,
  highlightId,
  filterCategory,
  verify,
  onSelectLeaf,
  onSkipToTable,
}) => {
  const rf = useReactFlow();
  const initialized = useNodesInitialized();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [showAmounts, setShowAmounts] = useState(false);
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [activeIdState, setActiveId] = useState<string | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const trailSet = useMemo(() => new Set(trailIds), [trailIds]);
  const hasTrail = trailIds.length > 0;
  const layout = useMemo(() => layoutTree(index, expanded, trailSet), [index, expanded, trailSet]);

  // Verification state on the canvas.
  const { brokenId, unverifiedIds } = useMemo(() => {
    const out = { brokenId: null as string | null, unverifiedIds: new Set<string>() };
    if (!verify || verify.verified || !verify.first_broken) return out;
    out.brokenId = verify.first_broken.lot_id;
    let after = false;
    for (const id of trailIds) {
      if (after) out.unverifiedIds.add(id);
      if (id === out.brokenId) after = true;
    }
    return out;
  }, [verify, trailIds]);

  // Navigation structure from the visible layout.
  const nav = useMemo(() => {
    const children = new Map<string, string[]>();
    const parent = new Map<string, string>();
    for (const e of layout.edges) {
      const list = children.get(e.source) ?? [];
      list.push(e.target);
      children.set(e.source, list);
      parent.set(e.target, e.source);
    }
    const pos = new Map<string, Placed>(layout.placed.map((p) => [p.id, p]));
    for (const list of children.values()) list.sort((a, b) => pos.get(a)!.y - pos.get(b)!.y);
    const leaves = layout.placed.filter((p) => !children.has(p.id)).sort((a, b) => a.y - b.y);
    return { children, parent, pos, lastLeaf: leaves[leaves.length - 1]?.id ?? index.root.lot_id };
  }, [layout, index.root.lot_id]);

  const rootId = index.root.lot_id;
  const activeId =
    activeIdState && nav.pos.has(activeIdState) ? activeIdState : leafId && nav.pos.has(leafId) ? leafId : rootId;

  const duration = prefersReducedMotion() ? 0 : motion.fitView;

  const ensureVisible = useCallback(
    (id: string) => {
      const p = nav.pos.get(id);
      const el = wrapRef.current;
      if (!p || !el) return;
      const vp = rf.getViewport();
      const sx = p.x * vp.zoom + vp.x;
      const sy = p.y * vp.zoom + vp.y;
      const w = NODE_WIDTH * vp.zoom;
      const h = NODE_HEIGHT * vp.zoom;
      const { width, height } = el.getBoundingClientRect();
      if (sx < 0 || sy < 44 || sx + w > width || sy + h > height) {
        rf.setCenter(p.x + NODE_WIDTH / 2, p.y + NODE_HEIGHT / 2, { zoom: vp.zoom, duration });
      }
    },
    [nav, rf, duration]
  );

  const moveFocus = useCallback(
    (id: string | undefined) => {
      if (!id) return;
      setActiveId(id);
      ensureVisible(id);
      requestAnimationFrame(() => document.getElementById(nodeDomId(id))?.focus({ preventScroll: true }));
    },
    [ensureVisible]
  );

  const onActivate = useCallback(
    (id: string) => {
      setActiveId(id);
      if (id.startsWith('agg:')) {
        const parentId = id.slice(4);
        setExpanded((s) => new Set(s).add(parentId));
        // The first hidden child takes over focus after expanding.
        const p = nav.pos.get(id);
        const firstHidden = p && p.kind === 'aggregate' ? p.hiddenIds[0] : undefined;
        if (firstHidden) requestAnimationFrame(() => moveFocus(firstHidden));
        return;
      }
      const b = index.byId.get(id);
      if (!b) return;
      if (b.isLeaf) {
        setSelectedBlockId(null);
        onSelectLeaf(id);
      } else {
        setSelectedBlockId((cur) => (cur === id ? null : id));
      }
    },
    [index, nav, onSelectLeaf, moveFocus]
  );

  const onNodeKey = useCallback(
    (e: React.KeyboardEvent, id: string) => {
      const siblings = () => {
        const par = nav.parent.get(id);
        return par ? nav.children.get(par) ?? [id] : [id];
      };
      switch (e.key) {
        case 'ArrowRight':
          moveFocus(nav.children.get(id)?.[0]);
          break;
        case 'ArrowLeft':
          moveFocus(nav.parent.get(id));
          break;
        case 'ArrowDown': {
          const s = siblings();
          moveFocus(s[s.indexOf(id) + 1]);
          break;
        }
        case 'ArrowUp': {
          const s = siblings();
          moveFocus(s[s.indexOf(id) - 1]);
          break;
        }
        case 'Home':
          moveFocus(rootId);
          break;
        case 'End':
          moveFocus(nav.lastLeaf);
          break;
        case 'Enter':
        case ' ':
          onActivate(id);
          break;
        default:
          return;
      }
      e.preventDefault();
    },
    [nav, moveFocus, onActivate, rootId]
  );

  // Fit the trail when it changes (and once the nodes are in place).
  const lastFit = useRef<string | null>(null);
  useEffect(() => {
    if (!initialized) return;
    const key = trailIds.join(',');
    if (key === lastFit.current) return;
    lastFit.current = key;
    if (!trailIds.length) return;
    requestAnimationFrame(() =>
      rf.fitView({ nodes: trailIds.map((id) => ({ id })), duration, padding: 0.25, maxZoom: 1 })
    );
  }, [initialized, trailIds, rf, duration]);

  const nodes = useMemo<Node[]>(
    () =>
      layout.placed.map((p) => {
        const common = {
          id: p.id,
          position: { x: p.x, y: p.y },
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
          measured: { width: NODE_WIDTH, height: NODE_HEIGHT },
          draggable: false,
          selectable: false,
          connectable: false,
          focusable: false,
          handles: [
            { type: 'target' as const, position: Position.Left, x: 0, y: NODE_HEIGHT / 2 - 0.5, width: 1, height: 1 },
            { type: 'source' as const, position: Position.Right, x: NODE_WIDTH - 1, y: NODE_HEIGHT / 2 - 0.5, width: 1, height: 1 },
          ],
        };
        if (p.kind === 'aggregate') {
          return {
            ...common,
            type: 'aggregate',
            data: { parentId: p.parentId, count: p.hiddenIds.length, total: p.total, depth: p.depth },
          } satisfies AggRFNode;
        }
        return { ...common, type: 'block', data: { block: p.block } } satisfies BlockRFNode;
      }),
    [layout]
  );

  const edges = useMemo<FlowRFEdge[]>(() => {
    const out = layout.edges.map((e): FlowRFEdge => {
      const tb = e.targetBlock;
      const onTrail = trailSet.has(e.source) && trailSet.has(e.target);
      const cat = tb?.isLeaf ? leafCategory(tb) : null;
      const filteredOut = filterCategory !== null && (!tb || (tb.isLeaf && cat !== filterCategory));
      const broken = !!brokenId && e.target === brokenId;
      let stroke: string = color.edge;
      if (broken) stroke = color.broken;
      else if (onTrail) stroke = color.trail;
      else if (hasTrail || filteredOut) stroke = color.edgeDim;
      else if (cat) stroke = categoryMeta(cat).groupMeta.fill;
      const width = edgeWidth(e.amount, index.rootAmount);
      const lines: string[] = [inr(e.amount)];
      if (e.parentAmount > 0) lines.push(`${pct((e.amount / e.parentAmount) * 100)} of parent`);
      if (tb) {
        if (tb.channel) lines.splice(0, 0, channelLabel(tb.channel));
        if (tb.dwell_seconds !== null && tb.dwell_seconds !== undefined)
          lines.push(`Received to sent: ${formatDuration(tb.dwell_seconds)}`);
      }
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: 'flow',
        zIndex: onTrail ? 1 : 0,
        selectable: false,
        focusable: false,
        domAttributes: { 'aria-hidden': 'true' },
        data: {
          width,
          stroke,
          dashed: broken,
          onTrail,
          broken,
          showAmount: showAmounts && width > 4,
          amount: e.amount,
          tooltip: {
            title: tb ? tb.transfer_ref ?? tb.lot_ref : 'Smaller branches',
            lines,
          },
        },
      };
    });
    // Trail edges last so they paint on top.
    out.sort((a, b) => Number(a.data!.onTrail) - Number(b.data!.onTrail));
    return out;
  }, [layout, trailSet, hasTrail, filterCategory, brokenId, showAmounts, index.rootAmount]);

  const ctx: TreeCtxValue = {
    index,
    trailSet,
    leafId,
    hasTrail,
    activeId,
    focusedId,
    highlightId,
    selectedBlockId,
    filterCategory,
    unverifiedIds,
    brokenId,
    onActivate,
    onNodeKey,
    onNodeFocus: setFocusedId,
  };

  const selectedBlock = selectedBlockId ? index.byId.get(selectedBlockId) : undefined;

  return (
    <TreeCtx.Provider value={ctx}>
      <div ref={wrapRef} className="relative h-full w-full overflow-hidden bg-canvas">
        <button
          type="button"
          onClick={onSkipToTable}
          className="sr-only-focusable absolute left-3 top-12 z-[7] rounded-control bg-surface px-3 py-1.5 text-body shadow-float"
        >
          Skip to table view
        </button>
        <HopHeaders columns={layout.columns} />
        <div role="tree" aria-label={`Provenance tree for ${runLabel}`} className="absolute inset-0 z-[1]">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
            disableKeyboardA11y
            panOnScroll
            minZoom={0.2}
            maxZoom={1.5}
            fitView
            fitViewOptions={{ padding: 0.12, maxZoom: 1 }}
            onPaneClick={() => setSelectedBlockId(null)}
            proOptions={{ hideAttribution: true }}
            style={{ background: 'transparent' }}
          />
        </div>
        <div className="absolute right-3 top-14 z-[5] rounded-control border border-line bg-surface px-2.5">
          <label className="flex cursor-pointer items-center gap-2 py-1.5 text-dense text-ink">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[#171716]"
              checked={showAmounts}
              onChange={(e) => setShowAmounts(e.target.checked)}
            />
            Show amounts on edges
          </label>
        </div>
        {selectedBlock && <BlockCard block={selectedBlock} onClose={() => setSelectedBlockId(null)} />}
        <Legend rootAmount={index.rootAmount} />
        <ZoomControls />
      </div>
    </TreeCtx.Provider>
  );
};

export const ProvenanceTree: React.FC<ProvenanceTreeProps> = (props) => (
  <ReactFlowProvider>
    <TreeInner {...props} />
  </ReactFlowProvider>
);

/** Loading state: grey node outlines in columns, no spinner. */
export const TreeSkeleton: React.FC = () => (
  <div className="relative h-full w-full overflow-hidden bg-canvas" aria-hidden="true">
    {[0, 1, 2, 3].map((col) => (
      <div key={col} className="absolute top-14 flex flex-col gap-4" style={{ left: 24 + col * COLUMN_WIDTH * 0.85 }}>
        {Array.from({ length: [1, 3, 5, 4][col] }).map((_, i) => (
          <div key={i} className="rounded-control border border-line bg-surface" style={{ width: NODE_WIDTH, height: NODE_HEIGHT }} />
        ))}
      </div>
    ))}
  </div>
);

