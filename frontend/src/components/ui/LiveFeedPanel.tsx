/**
 * LiveFeedPanel — displays real-time WebSocket events.
 *
 * Shows:
 *  - TRANSACTION_FIRED events (simulator ticker, Idea #2)
 *  - TRACE_STARTED / TRACE_COMPLETED events (Idea #1)
 *  - IDENTITY_DECISION events (Idea #3)
 */
import React, { useEffect, useRef, useState } from 'react';
import { Activity, Zap, KeyRound, X } from 'lucide-react';

export type WsEvent =
  | { type: 'TRANSACTION_FIRED'; payload: TransactionFiredPayload }
  | { type: 'TRACE_STARTED'; payload: TraceStartedPayload }
  | { type: 'TRACE_COMPLETED'; payload: TraceCompletedPayload }
  | { type: 'IDENTITY_DECISION'; payload: IdentityDecisionPayload };

interface TransactionFiredPayload {
  transaction_ref: string;
  sender: string;
  receiver: string;
  amount: number;
  channel: string;
  timestamp: string;
  description: string;
}

interface TraceStartedPayload {
  case_ref: string;
  origin_ref: string;
  policy: string;
  direction: string;
  max_hops: number;
}

interface TraceCompletedPayload {
  trace_run_id: string;
  status: string;
  discovered_accounts: number;
  endpoints_count: number;
  cycles_detected: number;
  total_attributed: number;
}

interface IdentityDecisionPayload {
  pseudo_id: string;
  decision: string;
  disclosed_fields: string[];
  reviewer: string;
}

interface FeedEntry {
  id: number;
  event: WsEvent;
  at: Date;
}

interface LiveFeedPanelProps {
  events: WsEvent[];
  wsStatus: 'connecting' | 'open' | 'closed' | 'error';
  onClose?: () => void;
}

function inr(n: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);
}

function EventRow({ entry }: { entry: FeedEntry }) {
  const { event, at } = entry;
  const time = at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  if (event.type === 'TRANSACTION_FIRED') {
    const p = event.payload;
    return (
      <div className="flex items-start gap-2.5 py-2 border-b border-neutral-100 last:border-0 animate-in fade-in slide-in-from-top-1 duration-300">
        <Zap className="w-3.5 h-3.5 mt-0.5 text-amber-500 shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-mono text-xs font-semibold text-flame-700">{p.sender}</span>
            <span className="text-muted-foreground">→</span>
            <span className="font-mono text-xs font-semibold">{p.receiver}</span>
            <span className="font-semibold text-xs ml-auto">{inr(p.amount)}</span>
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-[11px] text-neutral-500 font-mono">{p.channel}</span>
            <span className="text-[11px] text-neutral-400">{p.transaction_ref}</span>
            <span className="text-[11px] text-neutral-400 ml-auto">{time}</span>
          </div>
        </div>
      </div>
    );
  }

  if (event.type === 'TRACE_STARTED') {
    const p = event.payload;
    return (
      <div className="flex items-start gap-2.5 py-2 border-b border-neutral-100 last:border-0 animate-in fade-in slide-in-from-top-1 duration-300">
        <Activity className="w-3.5 h-3.5 mt-0.5 text-blue-500 shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="text-xs font-semibold text-blue-700">Trace started — {p.case_ref}</div>
          <div className="text-[11px] text-neutral-500 mt-0.5">{p.policy} · {p.direction} · max {p.max_hops} hops · {time}</div>
        </div>
      </div>
    );
  }

  if (event.type === 'TRACE_COMPLETED') {
    const p = event.payload;
    return (
      <div className="flex items-start gap-2.5 py-2 border-b border-neutral-100 last:border-0 animate-in fade-in slide-in-from-top-1 duration-300">
        <Activity className="w-3.5 h-3.5 mt-0.5 text-emerald-500 shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="text-xs font-semibold text-emerald-700">Trace completed — {p.discovered_accounts} accounts · {p.endpoints_count} off-ramps · {p.cycles_detected} cycles</div>
          <div className="text-[11px] text-neutral-500 mt-0.5">Attributed {inr(p.total_attributed)} · {time}</div>
        </div>
      </div>
    );
  }

  if (event.type === 'IDENTITY_DECISION') {
    const p = event.payload;
    const approved = p.decision === 'APPROVED';
    return (
      <div className="flex items-start gap-2.5 py-2 border-b border-neutral-100 last:border-0 animate-in fade-in slide-in-from-top-1 duration-300">
        <KeyRound className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${approved ? 'text-emerald-500' : 'text-red-500'}`} />
        <div className="flex-1 min-w-0">
          <div className={`text-xs font-semibold ${approved ? 'text-emerald-700' : 'text-red-700'}`}>
            Identity {approved ? 'approved' : 'rejected'} — {p.pseudo_id}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">
            {approved ? `Fields: ${p.disclosed_fields.join(', ')}` : 'No fields disclosed'} · by {p.reviewer} · {time}
          </div>
        </div>
      </div>
    );
  }

  return null;
}

export const LiveFeedPanel: React.FC<LiveFeedPanelProps> = ({ events, wsStatus, onClose }) => {
  const [entries, setEntries] = useState<FeedEntry[]>([]);
  const counter = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (events.length === 0) return;
    const latest = events[events.length - 1];
    setEntries((prev) => {
      const next = [{ id: counter.current++, event: latest, at: new Date() }, ...prev].slice(0, 50);
      return next;
    });
  }, [events]);

  const statusColor = wsStatus === 'open' ? 'bg-emerald-400' : wsStatus === 'connecting' ? 'bg-amber-400' : 'bg-red-400';
  const statusLabel = wsStatus === 'open' ? 'Live' : wsStatus === 'connecting' ? 'Connecting…' : 'Disconnected';

  return (
    <div className="card flex flex-col" style={{ height: 320 }}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-line shrink-0">
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${statusColor} ${wsStatus === 'open' ? 'animate-pulse' : ''}`} />
          <span className="font-semibold text-sm">Live feed</span>
          <span className="text-xs text-neutral-400">{statusLabel}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-neutral-400">{entries.length} events</span>
          {onClose && (
            <button onClick={onClose} className="text-neutral-400 hover:text-neutral-700">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Feed */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4">
        {entries.length === 0 ? (
          <div className="h-full flex items-center justify-center text-neutral-400 text-sm">
            {wsStatus === 'open' ? 'Waiting for events…' : 'WebSocket not connected'}
          </div>
        ) : (
          entries.map((entry) => <EventRow key={entry.id} entry={entry} />)
        )}
      </div>
    </div>
  );
};
