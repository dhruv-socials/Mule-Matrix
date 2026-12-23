/**
 * Left-to-right layout of the account graph by hop: the seed account is column 0, every other
 * account sits in the column of its shortest hop distance from the seed. Within a column, nodes
 * are ordered by the average row of their predecessors (fewer crossings), then by amount.
 */
import type { GraphEdgeData, GraphNodeData } from '../../types';

export const NODE_WIDTH = 240;
export const COLUMN_GAP = 140;
export const ROW_GAP = 156;

export interface LaidOutNode {
  node: GraphNodeData;
  hop: number;
  x: number;
  y: number;
}

export function computeHops(nodes: GraphNodeData[], edges: GraphEdgeData[]): Map<string, number> {
  const out = new Map<string, string[]>();
  const incoming = new Set<string>();
  for (const e of edges) {
    if (!out.has(e.source)) out.set(e.source, []);
    out.get(e.source)!.push(e.target);
    incoming.add(e.target);
  }
  let starts = nodes.filter((n) => n.is_seed).map((n) => n.id);
  // No seed in the payload: start from accounts nothing flows into
  if (starts.length === 0) starts = nodes.filter((n) => !incoming.has(n.id)).map((n) => n.id);
  if (starts.length === 0 && nodes.length) starts = [nodes[0].id];

  const hop = new Map<string, number>();
  const queue: string[] = [];
  for (const s of starts) {
    hop.set(s, 0);
    queue.push(s);
  }
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    const h = hop.get(id)!;
    for (const t of out.get(id) ?? []) {
      if (!hop.has(t)) {
        hop.set(t, h + 1);
        queue.push(t);
      }
    }
  }
  // Unreachable accounts go in a column after the last one
  const max = Math.max(0, ...Array.from(hop.values()));
  for (const n of nodes) if (!hop.has(n.id)) hop.set(n.id, max + 1);
  return hop;
}

export function layoutByHop(nodes: GraphNodeData[], edges: GraphEdgeData[]): { laid: LaidOutNode[]; hops: Map<string, number> } {
  const hops = computeHops(nodes, edges);
  const preds = new Map<string, string[]>();
  for (const e of edges) {
    if (!preds.has(e.target)) preds.set(e.target, []);
    preds.get(e.target)!.push(e.source);
  }

  const columns = new Map<number, GraphNodeData[]>();
  for (const n of nodes) {
    const h = hops.get(n.id)!;
    if (!columns.has(h)) columns.set(h, []);
    columns.get(h)!.push(n);
  }

  const row = new Map<string, number>();
  const laid: LaidOutNode[] = [];
  const order = Array.from(columns.keys()).sort((a, b) => a - b);
  for (const h of order) {
    const col = columns.get(h)!;
    const bary = (n: GraphNodeData) => {
      const ps = (preds.get(n.id) ?? []).filter((p) => row.has(p) && (hops.get(p) ?? 0) < h);
      return ps.length ? ps.reduce((s, p) => s + row.get(p)!, 0) / ps.length : Number.POSITIVE_INFINITY;
    };
    col.sort((a, b) => {
      const ba = bary(a);
      const bb = bary(b);
      if (ba !== bb) return ba < bb ? -1 : 1;
      return Number(b.attributed_amount) - Number(a.attributed_amount) || a.pseudo_id.localeCompare(b.pseudo_id);
    });
    col.forEach((n, i) => {
      const y = (i - (col.length - 1) / 2) * ROW_GAP;
      row.set(n.id, y);
      laid.push({ node: n, hop: h, x: h * (NODE_WIDTH + COLUMN_GAP), y });
    });
  }
  return { laid, hops };
}
