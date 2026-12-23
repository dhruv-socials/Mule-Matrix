/**
 * Audit event presentation shared by the Audit log page and the Report's audit excerpt:
 * plain labels per action, the three integrity events shown as badges, a one-line summary of the
 * details, and a matcher that tells which events belong to a case.
 */
import React from 'react';
import {
  CircleCheck,
  CircleMinus,
  CircleX,
  FileText,
  FlaskConical,
  PackageCheck,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';
import type { AuditEvent } from '../../types';
import { Badge, Hash, cn, inr } from '../ui';

export interface ActionMeta {
  label: string;
  group: 'integrity' | 'tracing' | 'disclosures' | 'sandbox';
}

export const ACTIONS: Record<string, ActionMeta> = {
  TRACE_VERIFIED: { label: 'Trail verified', group: 'integrity' },
  EVIDENCE_EXPORTED: { label: 'Evidence pack exported', group: 'integrity' },
  STR_DRAFT_GENERATED: { label: 'STR draft generated', group: 'integrity' },
  TAMPER_SIMULATED: { label: 'Tamper simulated (demo)', group: 'integrity' },
  CASE_CREATED: { label: 'Case opened', group: 'tracing' },
  TRACE_RUN_COMPLETED: { label: 'Trace run completed', group: 'tracing' },
  TRACE_RUN_FAILED: { label: 'Trace run failed', group: 'tracing' },
  TRACE_POLICIES_COMPARED: { label: 'Policies compared', group: 'tracing' },
  IDENTITY_REQUEST_SUBMITTED: { label: 'Disclosure requested', group: 'disclosures' },
  IDENTITY_REQUEST_APPROVED: { label: 'Disclosure approved', group: 'disclosures' },
  IDENTITY_REQUEST_REJECTED: { label: 'Disclosure rejected', group: 'disclosures' },
  IDENTITY_DISCLOSURE_ACCESSED: { label: 'Disclosed identity viewed', group: 'disclosures' },
  IDENTITY_DISCLOSURE_ACCESS_DENIED: { label: 'Disclosure access refused', group: 'disclosures' },
  SIMULATED_TRANSFER_EXECUTED: { label: 'Simulated transfer', group: 'sandbox' },
  SIMULATION_RESET_AND_RESEEDED: { label: 'Demo data reset', group: 'sandbox' },
};

export const ACTION_GROUPS: { key: ActionMeta['group']; label: string }[] = [
  { key: 'integrity', label: 'Integrity and exports' },
  { key: 'tracing', label: 'Cases and tracing' },
  { key: 'disclosures', label: 'Disclosures' },
  { key: 'sandbox', label: 'Sandbox' },
];

/** Actors the demo writes. The filter adds any other actor it sees in loaded events. */
export const KNOWN_ACTORS = [
  'investigator',
  'lead_investigator',
  'compliance_officer_apex',
  'bank_simulator',
  'system_admin',
];

export const actionLabel = (action: string) =>
  ACTIONS[action]?.label ?? action.charAt(0) + action.slice(1).toLowerCase().replace(/_/g, ' ');

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);

/**
 * The action as shown in tables. TRACE_VERIFIED, EVIDENCE_EXPORTED and TAMPER_SIMULATED get a
 * badge with an icon and words, as does STR_DRAFT_GENERATED; every other action is plain text.
 */
export const AuditAction: React.FC<{ event: AuditEvent; showCode?: boolean }> = ({ event, showCode = true }) => {
  const d = event.details ?? {};
  let badge: React.ReactNode = null;
  if (event.action === 'TRACE_VERIFIED') {
    const failed = event.result !== 'SUCCESS';
    const scope = d.scope === 'run' ? 'Run' : 'Trail';
    badge = failed ? (
      <Badge tone="danger" icon={ShieldX}>
        Verification failed
      </Badge>
    ) : (
      <Badge tone="outline" icon={ShieldCheck}>
        {scope} verified
      </Badge>
    );
  } else if (event.action === 'EVIDENCE_EXPORTED') {
    badge = (
      <Badge tone="inverse" icon={PackageCheck}>
        Evidence exported
      </Badge>
    );
  } else if (event.action === 'STR_DRAFT_GENERATED') {
    badge = (
      <Badge tone="outline" icon={FileText}>
        STR draft generated
      </Badge>
    );
  } else if (event.action === 'TAMPER_SIMULATED') {
    badge = (
      <Badge tone="warning" icon={FlaskConical}>
        Tamper demo
      </Badge>
    );
  }
  return (
    <div className="min-w-0">
      {badge ?? <span className="text-body text-ink">{actionLabel(event.action)}</span>}
      {showCode && <div className="mt-0.5 font-mono text-meta text-ink-muted">{event.action}</div>}
    </div>
  );
};

/** Result as icon plus word. Only a failure uses the danger colour. */
export const AuditResult: React.FC<{ result: string }> = ({ result }) => {
  const r = result.toUpperCase();
  const meta =
    r === 'SUCCESS'
      ? { icon: CircleCheck, text: 'Success', cls: 'text-ink' }
      : r === 'FAILED' || r === 'FAILURE' || r === 'ERROR'
        ? { icon: CircleX, text: 'Failed', cls: 'text-danger' }
        : r === 'DENIED'
          ? { icon: CircleMinus, text: 'Denied', cls: 'text-ink-secondary' }
          : { icon: CircleMinus, text: result.charAt(0) + result.slice(1).toLowerCase(), cls: 'text-ink-secondary' };
  const Icon = meta.icon;
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-body', meta.cls)}>
      <Icon className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      {meta.text}
    </span>
  );
};

/** One readable line about what happened. Hashes stay copyable. */
export const AuditSummary: React.FC<{ event: AuditEvent }> = ({ event }) => {
  const d = event.details ?? {};
  const caseRef = str(d.case_ref);
  const lotRef = str(d.lot_ref);
  switch (event.action) {
    case 'TRACE_VERIFIED': {
      const scope = d.scope === 'run' ? 'Whole run' : lotRef ? `Trail ending at ${lotRef}` : 'Trail';
      const blocks = typeof d.checked_blocks === 'number' ? `, ${d.checked_blocks} blocks checked` : '';
      const broken = str(d.first_broken);
      return (
        <span>
          {scope}
          {blocks}.{' '}
          {broken && <span className="text-danger">First broken link at {broken}. </span>}
          {str(d.merkle_root) && (
            <span className="whitespace-nowrap">
              Merkle root <Hash value={str(d.merkle_root)} kind="Merkle root" label="this verification" head={6} tail={6} />
            </span>
          )}
        </span>
      );
    }
    case 'EVIDENCE_EXPORTED':
      return (
        <span>
          {caseRef ? `${caseRef}. ` : ''}
          <span className="whitespace-nowrap">
            Manifest <Hash value={str(d.manifest_sha256)} kind="manifest hash" label="this evidence pack" head={6} tail={6} />
          </span>
        </span>
      );
    case 'STR_DRAFT_GENERATED':
      return (
        <span>
          {caseRef ? `${caseRef}, ` : ''}
          {d.format === 'goaml_xml' ? 'goAML XML draft' : 'JSON draft'}
          {d.identity_disclosure === 'PSEUDONYMOUS' ? ', pseudonymous' : ''}
        </span>
      );
    case 'TAMPER_SIMULATED':
      return (
        <span>
          Block {lotRef ?? 'unknown'}: stored amount changed from {inr(str(d.previous_amount))} to{' '}
          {inr(str(d.tampered_amount))} without re-hashing.
        </span>
      );
    case 'TRACE_RUN_COMPLETED':
      return (
        <span>
          {caseRef ? `${caseRef}, ` : ''}
          {str(d.policy) ?? 'trace'}: {str(d.discovered_accounts) ?? '0'} accounts, {str(d.endpoints_count) ?? '0'} endpoints
        </span>
      );
    case 'TRACE_RUN_FAILED':
      return <span>{[caseRef, str(d.policy), event.reason].filter(Boolean).join(', ')}</span>;
    case 'TRACE_POLICIES_COMPARED': {
      const runs = d.runs && typeof d.runs === 'object' ? Object.keys(d.runs as object) : [];
      return <span>{runs.length ? `New runs for ${runs.join(', ')}` : 'Policies compared'}</span>;
    }
    case 'CASE_CREATED':
      return <span>{[caseRef, str(d.title)].filter(Boolean).join(': ')}</span>;
    case 'IDENTITY_REQUEST_SUBMITTED':
      return <span>Account {str(d.account_pseudo_id) ?? 'unknown'}</span>;
    case 'IDENTITY_REQUEST_APPROVED': {
      const fields = Array.isArray(d.disclosed_fields) ? (d.disclosed_fields as string[]) : [];
      return <span>{fields.length ? `Fields released: ${fields.join(', ')}` : 'Approved'}</span>;
    }
    case 'IDENTITY_DISCLOSURE_ACCESSED': {
      const keys = Array.isArray(d.disclosed_keys) ? (d.disclosed_keys as string[]) : [];
      return <span>{keys.length ? `Fields shown: ${keys.join(', ')}` : 'Disclosure opened'}</span>;
    }
    case 'SIMULATED_TRANSFER_EXECUTED':
      return (
        <span>
          {str(d.sender) ?? '?'} to {str(d.receiver) ?? '?'}, {inr(typeof d.amount === 'number' || typeof d.amount === 'string' ? d.amount : null)}
          {str(d.channel) ? ` by ${str(d.channel)}` : ''}
        </span>
      );
    default:
      return <span>{event.reason || caseRef || ''}</span>;
  }
};

/** Identifiers that tie an event to a case. */
export interface CaseScope {
  caseId: string;
  caseRef: string;
  /** Trace run ids and identity request ids of the case */
  relatedIds: Set<string>;
}

export function eventInCase(e: AuditEvent, scope: CaseScope): boolean {
  const d = e.details ?? {};
  if (d.case_ref === scope.caseRef || d.case_id === scope.caseId) return true;
  if (e.target_id && (e.target_id === scope.caseId || scope.relatedIds.has(e.target_id))) return true;
  for (const k of ['trace_run_id', 'request_id']) {
    const v = d[k];
    if (typeof v === 'string' && scope.relatedIds.has(v)) return true;
  }
  if (d.runs && typeof d.runs === 'object') {
    for (const v of Object.values(d.runs as Record<string, unknown>)) {
      if (typeof v === 'string' && scope.relatedIds.has(v)) return true;
    }
  }
  return false;
}

/** Detail value as text for the expanded row. */
export function detailText(v: unknown): string {
  if (v === null || v === undefined || v === '') return '–';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') : '–';
  return JSON.stringify(v, null, 1);
}

/** True when a details value looks like a SHA-256 hex string. */
export const isHash = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v);
