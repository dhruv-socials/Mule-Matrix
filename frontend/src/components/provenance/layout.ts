/**
 * Hand-written left-to-right layout for the provenance tree.
 *
 * x: one 280px column per tree depth (the hop header shows the hop numbers in that column).
 * y: depth-first leaf order; each parent is centred on its children. Siblings are sorted by amount,
 * largest on top. Small siblings (under 0.5% of origin) fold into one aggregate node until expanded.
 */
import type { Block, BlockBase, EndpointCategory } from '../../types';
import { toNumber } from '../ui';

export const COLUMN_WIDTH = 280;
export const NODE_WIDTH = 224;
export const NODE_HEIGHT = 76;
export const ROW_GAP = 16;
export const ROW_HEIGHT = NODE_HEIGHT + ROW_GAP;
/** Siblings below this share of the origin fold into an aggregate node. */
export const FOLD_PCT = 0.5;
/** Folding only kicks in when a parent has at least this many children. */
const FOLD_MIN_CHILDREN = 4;

export interface FlatBlock extends BlockBase {
  depth: number;
  /** Parent lot id from the nesting (null for the root) */
  parentId: string | null;
  isLeaf: boolean;
  childIds: string[];
  /** Sum of leaf amounts below this block (itself for a leaf), in rupees */
  subtreeTotal: number;
  leafCount: number;
}

export interface TreeIndex {
  root: Block;
  byId: Map<string, FlatBlock>;
  /** Depth-first order, children sorted by amount desc */
  order: FlatBlock[];
  leaves: FlatBlock[];
  rootAmount: number;
  maxDepth: number;
}

const amountDesc = (a: BlockBase, b: BlockBase) =>
  toNumber(b.amount) - toNumber(a.amount) || a.lot_ref.localeCompare(b.lot_ref, 'en-IN', { numeric: true });

export function sortedChildren(b: Block): Block[] {
  return [...(b.children ?? [])].sort(amountDesc);
}

/** Flattens the nested tree once. Iterative, so deep chains cannot overflow the stack. */
export function indexTree(root: Block): TreeIndex {
  const byId = new Map<string, FlatBlock>();
  const order: FlatBlock[] = [];
  const stack: Array<{ b: Block; depth: number; parentId: string | null }> = [{ b: root, depth: 0, parentId: null }];
  let maxDepth = 0;
  while (stack.length) {
    const { b, depth, parentId } = stack.pop()!;
    const kids = sortedChildren(b);
    const { children: _children, ...base } = b;
    void _children;
    const flat: FlatBlock = {
      ...base,
      depth,
      parentId,
      isLeaf: kids.length === 0,
      childIds: kids.map((k) => k.lot_id),
      subtreeTotal: 0,
      leafCount: 0,
    };
    byId.set(b.lot_id, flat);
    order.push(flat);
    maxDepth = Math.max(maxDepth, depth);
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ b: kids[i], depth: depth + 1, parentId: b.lot_id });
  }
  // Subtree totals bottom-up (reverse preorder visits children before parents).
  for (let i = order.length - 1; i >= 0; i--) {
    const f = order[i];
    if (f.isLeaf) {
      f.subtreeTotal = Math.round(toNumber(f.amount) * 100) / 100;
      f.leafCount = 1;
    } else {
      let paise = 0;
      let count = 0;
      for (const id of f.childIds) {
        const c = byId.get(id)!;
        paise += Math.round(c.subtreeTotal * 100);
        count += c.leafCount;
      }
      f.subtreeTotal = paise / 100;
      f.leafCount = count;
    }
  }
  return {
    root,
    byId,
    order,
    leaves: order.filter((f) => f.isLeaf),
    rootAmount: toNumber(root.amount) || 1,
    maxDepth,
  };
}

/** Lot ids from the root down to the given lot (inclusive). */
export function pathTo(index: TreeIndex, lotId: string | null | undefined): string[] {
  if (!lotId) return [];
  const out: string[] = [];
  let cur = index.byId.get(lotId);
  const guard = new Set<string>();
  while (cur && !guard.has(cur.lot_id)) {
    guard.add(cur.lot_id);
    out.push(cur.lot_id);
    cur = cur.parentId ? index.byId.get(cur.parentId) : undefined;
  }
  return out.reverse();
}

export function leafCategory(b: BlockBase | undefined | null): EndpointCategory | null {
  return (b?.endpoint?.category as EndpointCategory | undefined) ?? null;
}

// ------------------------------------------------------------------ positioned layout

export interface PlacedBlock {
  kind: 'block';
  id: string;
  block: FlatBlock;
  x: number;
  y: number;
}

export interface PlacedAggregate {
  kind: 'aggregate';
  /** agg:<parent lot id> */
  id: string;
  parentId: string;
  depth: number;
  hiddenIds: string[];
  total: number;
  x: number;
  y: number;
}

export type Placed = PlacedBlock | PlacedAggregate;

export interface LayoutEdge {
  id: string;
  source: string;
  target: string;
  /** Amount carried by the edge, in rupees */
  amount: number;
  /** Target block, when the target is a real block */
  targetBlock?: FlatBlock;
  parentAmount: number;
}

export interface LayoutResult {
  placed: Placed[];
  edges: LayoutEdge[];
  /** Columns that hold at least one node: depth, x, and the blocks in it */
  columns: Array<{ depth: number; x: number; blocks: FlatBlock[] }>;
  height: number;
}

/**
 * Lays the tree out. expanded: parent ids whose small branches are shown individually.
 * forceShow: lot ids that must stay visible (the selected trail), so their groups never fold.
 */
export function layoutTree(index: TreeIndex, expanded: Set<string>, forceShow: Set<string>): LayoutResult {
  const placed: Placed[] = [];
  const edges: LayoutEdge[] = [];
  const colMap = new Map<number, FlatBlock[]>();
  let nextRow = 0;
  const threshold = (index.rootAmount * FOLD_PCT) / 100;

  // Visible children per block, computed lazily.
  const visible = (f: FlatBlock): { shown: FlatBlock[]; folded: FlatBlock[] } => {
    const kids = f.childIds.map((id) => index.byId.get(id)!);
    if (expanded.has(f.lot_id) || kids.length < FOLD_MIN_CHILDREN) return { shown: kids, folded: [] };
    const small = kids.filter((k) => toNumber(k.amount) < threshold && !forceShow.has(k.lot_id));
    if (small.length < 2) return { shown: kids, folded: [] };
    const smallIds = new Set(small.map((k) => k.lot_id));
    return { shown: kids.filter((k) => !smallIds.has(k.lot_id)), folded: small };
  };

  // Iterative post-order placement: leaves take the next row, parents centre on their children.
  type Frame = { f: FlatBlock; stage: 0 | 1; childYs: number[] };
  const yOf = new Map<string, number>();
  const stack: Frame[] = [{ f: index.byId.get(index.root.lot_id)!, stage: 0, childYs: [] }];
  const pending = new Map<string, { shown: FlatBlock[]; folded: FlatBlock[] }>();

  while (stack.length) {
    const top = stack[stack.length - 1];
    const f = top.f;
    if (top.stage === 0) {
      top.stage = 1;
      const v = visible(f);
      pending.set(f.lot_id, v);
      for (let i = v.shown.length - 1; i >= 0; i--) stack.push({ f: v.shown[i], stage: 0, childYs: [] });
      continue;
    }
    stack.pop();
    const v = pending.get(f.lot_id)!;
    const x = f.depth * COLUMN_WIDTH;
    const ys: number[] = v.shown.map((k) => yOf.get(k.lot_id)!);
    let aggY: number | null = null;
    if (v.folded.length) {
      aggY = nextRow++ * ROW_HEIGHT;
      ys.push(aggY);
    }
    const y = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : nextRow++ * ROW_HEIGHT;
    yOf.set(f.lot_id, y);
    placed.push({ kind: 'block', id: f.lot_id, block: f, x, y });
    const col = colMap.get(f.depth) ?? [];
    col.push(f);
    colMap.set(f.depth, col);

    const parentAmount = toNumber(f.amount);
    for (const k of v.shown) {
      edges.push({ id: `e:${k.lot_id}`, source: f.lot_id, target: k.lot_id, amount: toNumber(k.amount), targetBlock: k, parentAmount });
    }
    if (v.folded.length && aggY !== null) {
      const total = v.folded.reduce((acc, k) => acc + Math.round(toNumber(k.amount) * 100), 0) / 100;
      const id = `agg:${f.lot_id}`;
      placed.push({
        kind: 'aggregate',
        id,
        parentId: f.lot_id,
        depth: f.depth + 1,
        hiddenIds: v.folded.map((k) => k.lot_id),
        total,
        x: (f.depth + 1) * COLUMN_WIDTH,
        y: aggY,
      });
      edges.push({ id: `e:${id}`, source: f.lot_id, target: id, amount: total, parentAmount });
    }
  }

  const columns = [...colMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([depth, blocks]) => ({ depth, x: depth * COLUMN_WIDTH, blocks }));
  // Aggregates can sit in a column with no real block.
  for (const p of placed) {
    if (p.kind === 'aggregate' && !colMap.has(p.depth)) {
      columns.push({ depth: p.depth, x: p.x, blocks: [] });
      colMap.set(p.depth, []);
    }
  }
  columns.sort((a, b) => a.depth - b.depth);
  return { placed, edges, columns, height: Math.max(1, nextRow) * ROW_HEIGHT };
}

/** Edge width: linear in the share of the root amount, 1.5px to 12px. */
export function edgeWidth(amount: number, rootAmount: number): number {
  const w = 1.5 + 10.5 * (amount / (rootAmount || 1));
  return Math.max(1.5, Math.min(12, w));
}

/** Lower-cases a leading capitalised word for use mid-sentence; keeps acronyms such as ATM. */
export const midSentence = (label: string) => label.replace(/^([A-Z])(?=[a-z])/, (m) => m.toLowerCase());
