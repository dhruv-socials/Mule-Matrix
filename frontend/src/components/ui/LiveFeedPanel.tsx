/**
 * LiveFeedPanel: real-time WebSocket events for a page.
 *
 * Renders straight from the `events` array the page accumulates, newest first,
 * so several events that arrive within one render are all shown.
 */
import React from 'react';
import { Activity, ArrowLeftRight, KeyRound, X } from 'lucide-react';
import { cn } from './cn';
import { inr } from './format';
import { IconButton } from './Button';
import { StatusDot } from './Status';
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
  /** Overrides the default height (h-80) and layout */
  className?: string;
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

const iconClass = 'w-4 h-4 mt-0.5 text-ink-muted shrink-0';
const metaClass = 'text-meta text-ink-muted mt-0.5';

function EventRow({ event }: { event: WsEvent }) {
  const time = arrival(event).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  switch (event.type) {
    case 'TRANSACTION_FIRED': {
      const p = event.payload;
      return (
        <Row icon={<ArrowLeftRight className={iconClass} strokeWidth={1.5} />}>
          <div className="flex items-center gap-1.5 flex-wrap text-dense">
            <span className="id">{p.sender}</span>
            <span className="text-ink-muted">to</span>
            <span className="id">{p.receiver}</span>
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
          <div className="text-dense font-medium text-ink">Trace started for {p.case_ref}</div>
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
          <div className="text-dense font-medium text-ink">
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
          <div className="text-dense font-medium text-ink">
            <span className={approved ? 'text-ink' : 'text-danger'}>{approved ? 'Approved' : 'Rejected'}</span>{' '}
            identity request for <span className="id">{p.pseudo_id}</span>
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

const STATUS: Record<WsStatus, { tone: 'ok' | 'pending' | 'offline'; label: string }> = {
  open: { tone: 'ok', label: 'Live' },
  connecting: { tone: 'pending', label: 'Connecting' },
  closed: { tone: 'offline', label: 'Disconnected' },
  error: { tone: 'offline', label: 'Disconnected' },
};

export const LiveFeedPanel: React.FC<LiveFeedPanelProps> = ({ events, wsStatus, onClose, className }) => {
  const rows = events.slice(-MAX_ROWS).reverse();
  const status = STATUS[wsStatus];

  return (
    <section className={cn('flex h-80 flex-col rounded-card border border-line bg-surface', className)} aria-labelledby="live-feed-title">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <div className="flex items-center gap-3">
          <h2 id="live-feed-title" className="text-dense font-medium text-ink">
            Live feed
          </h2>
          <StatusDot tone={status.tone} className="text-meta text-ink-secondary">{status.label}</StatusDot>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-meta text-ink-muted num">{rows.length} events</span>
          {onClose && <IconButton label="Close live feed" icon={X} size="xs" onClick={onClose} />}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4">
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center text-dense text-ink-muted">
            {wsStatus === 'open' ? 'Waiting for events' : 'Not connected'}
          </div>
        ) : (
          <ul aria-live="polite" aria-relevant="additions">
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
