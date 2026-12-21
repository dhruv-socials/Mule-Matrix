/**
 * LiveFeedPanel: real-time WebSocket events for a page.
 *
 * Renders straight from the `events` array the page accumulates, newest first,
 * so several events that arrive within one render are all shown.
 */
import React from 'react';
import { Activity, ArrowLeftRight, KeyRound, X } from 'lucide-react';
import { inr } from '../ui';
import type { WsStatus } from '../../hooks/useWebSocket';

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

interface LiveFeedPanelProps {
  events: WsEvent[];
  wsStatus: WsStatus;
  onClose?: () => void;
}

const MAX_ROWS = 50;

// Each parsed event is a distinct object, so its arrival time can be keyed on it.
const receivedAt = new WeakMap<WsEvent, Date>();
function arrival(event: WsEvent): Date {
  let at = receivedAt.get(event);
  if (!at) {
    at = new Date();
    receivedAt.set(event, at);
  }
  return at;
}

const iconClass = 'w-4 h-4 mt-0.5 text-neutral-400 shrink-0';
const metaClass = 'text-xs text-mute mt-0.5';

function EventRow({ event }: { event: WsEvent }) {
  const time = arrival(event).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  switch (event.type) {
    case 'TRANSACTION_FIRED': {
      const p = event.payload;
      return (
        <Row icon={<ArrowLeftRight className={iconClass} strokeWidth={1.5} />}>
          <div className="flex items-center gap-1.5 flex-wrap text-sm">
            <span className="id text-[13px]">{p.sender}</span>
            <span className="text-mute">to</span>
            <span className="id text-[13px]">{p.receiver}</span>
            <span className="font-medium num ml-auto">{inr(p.amount, 0)}</span>
          </div>
          <div className={`${metaClass} flex gap-2`}>
            <span className="font-mono">{p.channel}</span>
            <span className="font-mono">{p.transaction_ref}</span>
            <span className="ml-auto num">{time}</span>
          </div>
        </Row>
      );
    }
    case 'TRACE_STARTED': {
      const p = event.payload;
      return (
        <Row icon={<Activity className={iconClass} strokeWidth={1.5} />}>
          <div className="text-sm font-medium">Trace started for {p.case_ref}</div>
          <div className={metaClass}>
            {p.policy} · {p.direction} · up to {p.max_hops} hops · <span className="num">{time}</span>
          </div>
        </Row>
      );
    }
    case 'TRACE_COMPLETED': {
      const p = event.payload;
      return (
        <Row icon={<Activity className={iconClass} strokeWidth={1.5} />}>
          <div className="text-sm font-medium">
            Trace completed: {p.discovered_accounts} accounts, {p.endpoints_count} off-ramps, {p.cycles_detected} cycles
          </div>
          <div className={metaClass}>
            <span className="num">{inr(p.total_attributed, 0)}</span> attributed · <span className="num">{time}</span>
          </div>
        </Row>
      );
    }
    case 'IDENTITY_DECISION': {
      const p = event.payload;
      const approved = p.decision === 'APPROVED';
      return (
        <Row icon={<KeyRound className={iconClass} strokeWidth={1.5} />}>
          <div className="text-sm font-medium">
            <span className={approved ? 'text-emerald-700' : 'text-red-700'}>{approved ? 'Approved' : 'Rejected'}</span>{' '}
            identity request for <span className="id text-[13px]">{p.pseudo_id}</span>
          </div>
          <div className={metaClass}>
            {approved ? `Disclosed ${p.disclosed_fields.join(', ')}` : 'No fields disclosed'} · {p.reviewer} ·{' '}
            <span className="num">{time}</span>
          </div>
        </Row>
      );
    }
    default:
      return null;
  }
}

function Row({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 py-2.5 border-b border-line last:border-0">
      {icon}
      <div className="flex-1 min-w-0">{children}</div>
    </li>
  );
}

const STATUS: Record<WsStatus, { dot: string; label: string }> = {
  open: { dot: 'bg-flame-500', label: 'Live' },
  connecting: { dot: 'bg-neutral-400', label: 'Connecting' },
  closed: { dot: 'bg-red-500', label: 'Disconnected' },
  error: { dot: 'bg-red-500', label: 'Disconnected' },
};

export const LiveFeedPanel: React.FC<LiveFeedPanelProps> = ({ events, wsStatus, onClose }) => {
  const rows = events.slice(-MAX_ROWS).reverse();
  const status = STATUS[wsStatus];

  return (
    <section className="card flex flex-col h-80" aria-label="Live feed">
      <div className="flex items-center justify-between px-4 py-3 border-b border-line shrink-0">
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${status.dot}`} />
          <h2 className="font-sans font-medium text-sm tracking-normal">Live feed</h2>
          <span className="text-xs text-mute">{status.label}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-mute num">{rows.length} events</span>
          {onClose && (
            <button onClick={onClose} aria-label="Close live feed" className="text-neutral-400 hover:text-black transition-colors">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4" aria-live="polite">
        {rows.length === 0 ? (
          <div className="h-full flex items-center justify-center text-mute text-sm">
            {wsStatus === 'open' ? 'Waiting for events' : 'Not connected'}
          </div>
        ) : (
          <ul>
            {rows.map((event) => (
              <EventRow key={receivedKey(event)} event={event} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};

// Stable React key per event object.
const keys = new WeakMap<WsEvent, number>();
let nextKey = 0;
function receivedKey(event: WsEvent): number {
  let k = keys.get(event);
  if (k === undefined) {
    k = nextKey++;
    keys.set(event, k);
  }
  return k;
}
