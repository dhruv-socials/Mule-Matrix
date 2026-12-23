import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type OnSelectionChangeParams,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import type { GraphEdgeData, GraphNodeData } from '../../types';
import { categoryFill, color, inr, motion, prefersReducedMotion, toNumber } from '../ui';
import { AccountNode, type AccountFlowNode } from './AccountNode';
import { layoutByHop } from './layout';

export type GraphSelection = { kind: 'node'; id: string } | { kind: 'edge'; id: string } | null;

interface InvestigationGraphProps {
  nodesData: GraphNodeData[];
  edgesData: GraphEdgeData[];
  selection: GraphSelection;
  onSelect: (selection: GraphSelection) => void;
  /** Accessible name of the canvas */
  label: string;
}

// Outside the component so React Flow does not re-register it.
const nodeTypes = { accountNode: AccountNode };

type FlowEdge = Edge<GraphEdgeData & Record<string, unknown>>;

function buildFlow(
  nodesData: GraphNodeData[],
  edgesData: GraphEdgeData[],
  selection: GraphSelection
): { nodes: AccountFlowNode[]; edges: FlowEdge[] } {
  const { laid } = layoutByHop(nodesData, edgesData);
  const byId = new Map(nodesData.map((n) => [n.id, n]));

  // Edges touching the selected node, or the selected edge itself, are drawn as the selection
  const selNode = selection?.kind === 'node' ? selection.id : null;
  const selEdge = selection?.kind === 'edge' ? selection.id : null;
  const related = new Set<string>();
  if (selNode) {
    related.add(selNode);
    for (const e of edgesData) {
      if (e.source === selNode) related.add(e.target);
      if (e.target === selNode) related.add(e.source);
    }
  }
  if (selEdge) {
    const e = edgesData.find((x) => x.id === selEdge);
    if (e) {
      related.add(e.source);
      related.add(e.target);
    }
  }
  const anySelection = !!(selNode || selEdge);

  const nodes: AccountFlowNode[] = laid.map(({ node, hop, x, y }) => ({
    id: node.id,
    type: 'accountNode',
    position: { x, y },
    selected: node.id === selNode,
    ariaLabel: `${node.is_seed ? 'Seed account' : 'Account'} ${node.pseudo_id}, ${node.bank_code}, hop ${hop}, ${inr(node.attributed_amount)} attributed`,
    data: { ...node, hop, dimmed: anySelection && !related.has(node.id) },
  }));

  const maxAmt = Math.max(1, ...edgesData.map((e) => toNumber(e.attributed_amount)));
  const edges: FlowEdge[] = edgesData.map((e) => {
    const isSel = e.id === selEdge || (!!selNode && (e.source === selNode || e.target === selNode));
    const target = byId.get(e.target);
    const terminal = target?.is_endpoint && target.endpoint_type ? categoryFill(target.endpoint_type) : null;
    const base = terminal ?? color.edge;
    const stroke = isSel ? color.trail : anySelection ? color.edgeDim : base;
    const width = 1.5 + (toNumber(e.attributed_amount) / maxAmt) * 3;
    const from = byId.get(e.source)?.pseudo_id ?? 'unknown';
    const to = target?.pseudo_id ?? 'unknown';
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      selected: e.id === selEdge,
      ariaLabel: `Transfer ${e.transaction_ref} from ${from} to ${to}, ${inr(e.attributed_amount)} attributed${e.is_reversal ? ', reversal' : ''}`,
      style: {
        stroke,
        strokeWidth: isSel ? Math.max(width, 2.5) : width,
        strokeDasharray: e.is_reversal ? '6 5' : undefined,
        transition: `stroke ${motion.trail}ms ${motion.ease}`,
      },
      zIndex: isSel ? 1 : 0,
      markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 16, height: 16 },
      label: `${inr(e.attributed_amount, 0)}${e.is_reversal ? ' reversal' : ''}`,
      labelStyle: { fill: color.textPrimary, fontWeight: 500, fontSize: 12, fontVariantNumeric: 'tabular-nums' },
      labelBgStyle: { fill: color.surface, stroke: isSel ? color.trail : color.hairline, strokeWidth: 1 },
      labelBgPadding: [6, 3] as [number, number],
      labelBgBorderRadius: 4,
      data: { ...e },
    };
  });

  return { nodes, edges };
}

const GraphCanvas: React.FC<InvestigationGraphProps> = ({ nodesData, edgesData, selection, onSelect, label }) => {
  const built = useMemo(() => buildFlow(nodesData, edgesData, selection), [nodesData, edgesData, selection]);
  const [nodes, setNodes, onNodesChange] = useNodesState<AccountFlowNode>(built.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>(built.edges);
  const { fitView } = useReactFlow();

  // Always replace: an empty re-trace must clear the old nodes. When only the selection changed,
  // keep positions the investigator dragged.
  const lastData = useRef<GraphNodeData[] | null>(null);
  useEffect(() => {
    const sameData = lastData.current === nodesData;
    lastData.current = nodesData;
    setNodes((prev) => {
      if (!sameData) return built.nodes;
      const pos = new Map(prev.map((n) => [n.id, n.position]));
      return built.nodes.map((n) => ({ ...n, position: pos.get(n.id) ?? n.position }));
    });
    setEdges(built.edges);
  }, [built, nodesData, setNodes, setEdges]);

  // Fit when the data changes (not on selection)
  useEffect(() => {
    if (!nodesData.length) return;
    const t = window.setTimeout(
      () => fitView({ padding: 0.15, duration: prefersReducedMotion() ? 0 : motion.fitView }),
      30
    );
    return () => window.clearTimeout(t);
  }, [nodesData, edgesData, fitView]);

  // Keyboard selection (Tab to a node, Enter or Space) arrives here as well as clicks
  const onSelectionChange = useCallback(
    ({ nodes: ns, edges: es }: OnSelectionChangeParams) => {
      if (ns.length === 1 && ns[0].id !== (selection?.kind === 'node' ? selection.id : null)) {
        onSelect({ kind: 'node', id: ns[0].id });
      } else if (ns.length === 0 && es.length === 1 && es[0].id !== (selection?.kind === 'edge' ? selection.id : null)) {
        onSelect({ kind: 'edge', id: es[0].id });
      }
    },
    [onSelect, selection]
  );

  return (
    <ReactFlow<AccountFlowNode, FlowEdge>
      aria-label={label}
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onNodeClick={(_, n) => onSelect({ kind: 'node', id: n.id })}
      onEdgeClick={(_, e) => onSelect({ kind: 'edge', id: e.id })}
      onPaneClick={() => onSelect(null)}
      onSelectionChange={onSelectionChange}
      nodeTypes={nodeTypes}
      nodesConnectable={false}
      edgesFocusable
      nodesFocusable
      fitView
      fitViewOptions={{ padding: 0.15 }}
      minZoom={0.2}
      maxZoom={2}
      proOptions={{ hideAttribution: true }}
      style={{ background: color.canvas }}
    >
      <Background variant={BackgroundVariant.Dots} color={color.n300} gap={22} size={1.2} />
      <Controls showInteractive={false} position="bottom-left" />
      <MiniMap
        pannable
        zoomable
        ariaLabel="Overview of the flow graph"
        className="hidden md:block"
        nodeStrokeColor={color.n400}
        nodeColor={(n) => {
          const d = n.data as unknown as GraphNodeData;
          if (d?.is_seed) return color.n900;
          if (d?.is_endpoint && d.endpoint_type) return categoryFill(d.endpoint_type);
          return color.n200;
        }}
        maskColor="rgba(23, 23, 22, 0.06)"
      />
    </ReactFlow>
  );
};

/** Account network of a trace run, laid out left to right by hop from the seed account. */
export const InvestigationGraph: React.FC<InvestigationGraphProps> = (props) => (
  <ReactFlowProvider>
    <GraphCanvas {...props} />
  </ReactFlowProvider>
);
