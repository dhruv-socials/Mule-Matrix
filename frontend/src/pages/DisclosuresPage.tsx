/**
 * Disclosures: purpose-bound identity requests.
 *
 * Investigators work with pseudonyms. An investigator asks for an account's identity with a legal
 * basis; a compliance reviewer approves (choosing which fields) or rejects. Decisions are final.
 * Disclosed values are fetched only on demand and only by the investigator who made the request;
 * each fetch is an audited access.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyRound, Lock, RefreshCw, Send, UserCheck } from 'lucide-react';
import { api, errorMessage } from '../api/client';
import type { PageProps } from '../app/routes';
import type { AccountAssessment, Case, DisclosableField, IdentityDisclosure, IdentityRequest } from '../types';
import {
  Button,
  Card,
  CardHeader,
  Checkbox,
  Dialog,
  EmptyState,
  Field,
  InlineMessage,
  Input,
  KeyValueList,
  LoadingBlock,
  PageHeader,
  SegmentedControl,
  Select,
  Textarea,
  cn,
  formatDateTime,
  useToast,
} from '../components/ui';
import { useWebSocket } from '../hooks/useWebSocket';
import { DEFAULT_FIELDS, DISCLOSABLE_FIELDS, INVESTIGATOR, REVIEWER, fieldLabel, roleLabel } from '../components/governance/actors';
import { RequestStatusBadge } from '../components/governance/RequestStatusBadge';
import { ConnectionStatus } from '../components/governance/ConnectionStatus';

type Filter = 'pending' | 'decided' | 'all';

interface RevealState {
  loading?: boolean;
  fields?: IdentityDisclosure['fields'];
  error?: string;
}

export const DisclosuresPage: React.FC<PageProps> = ({ role, caseId, activeCase, onNavigate, onPendingRequestsChanged }) => {
  const toast = useToast();
  const [cases, setCases] = useState<Case[]>([]);
  const [requests, setRequests] = useState<IdentityRequest[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<Filter>(role === 'reviewer' ? 'pending' : 'all');

  // Disclosed identities, fetched one request at a time (each fetch is an audited access)
  const [reveals, setReveals] = useState<Record<string, RevealState>>({});

  // Review dialog
  const [reviewing, setReviewing] = useState<IdentityRequest | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [c, r] = await Promise.all([api.getCases(), api.getIdentityRequests()]);
      setCases(c);
      setRequests(r);
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Reload when a request is created or decided anywhere
  const { status: wsStatus } = useWebSocket<{ type: string }>('/ws/identity', (event) => {
    if (event?.type === 'IDENTITY_DECISION' || event?.type === 'IDENTITY_REQUEST_CREATED') {
      load();
      onPendingRequestsChanged();
    }
  });

  const caseRef = useMemo(() => {
    const m = new Map<string, string>();
    cases.forEach((c) => m.set(c.id, c.case_ref));
    return m;
  }, [cases]);

  const sorted = useMemo(() => {
    const list = [...(requests ?? [])];
    // Pending first, then newest
    list.sort((a, b) => {
      const pa = a.status === 'PENDING' ? 0 : 1;
      const pb = b.status === 'PENDING' ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return (b.requested_at ?? '').localeCompare(a.requested_at ?? '');
    });
    return list;
  }, [requests]);

  const pendingCount = sorted.filter((r) => r.status === 'PENDING').length;
  const visible = sorted.filter((r) =>
    filter === 'all' ? true : filter === 'pending' ? r.status === 'PENDING' : r.status !== 'PENDING'
  );

  async function reveal(req: IdentityRequest) {
    setReveals((p) => ({ ...p, [req.id]: { loading: true } }));
    try {
      const d = await api.getIdentityDisclosure(req.id, INVESTIGATOR);
      setReveals((p) => ({ ...p, [req.id]: { fields: d.fields } }));
    } catch (err) {
      setReveals((p) => ({ ...p, [req.id]: { error: `Could not open the disclosure: ${errorMessage(err)}` } }));
    }
  }

  const hide = (id: string) =>
    setReveals((p) => {
      const next = { ...p };
      delete next[id];
      return next;
    });

  const afterDecision = async (req: IdentityRequest, status: 'APPROVED' | 'REJECTED') => {
    setReviewing(null);
    toast.success(
      status === 'APPROVED' ? 'Disclosure approved' : 'Disclosure rejected',
      `Account ${req.account_pseudo_id ?? ''}. The decision is final and has been logged.`
    );
    await load();
    onPendingRequestsChanged();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Disclosures"
        subtitle="Investigators work with pseudonyms. Real identities stay with the bank and are released field by field, only after a compliance reviewer approves."
        meta={<ConnectionStatus status={wsStatus} liveLabel="Live decisions" />}
        actions={
          <Button icon={RefreshCw} onClick={load} loading={refreshing} size="sm">
            Refresh
          </Button>
        }
      />

      <InlineMessage tone="info" live="none">
        You are acting as <span className="font-medium">{roleLabel(role)}</span> (
        <span className="font-mono text-dense">{role === 'reviewer' ? REVIEWER : INVESTIGATOR}</span>).{' '}
        {role === 'reviewer'
          ? 'You can approve or reject pending requests. You cannot see disclosed values.'
          : 'You can request disclosures and open the ones approved for you. Switch role in the top bar to review.'}
      </InlineMessage>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <NewRequestCard
          role={role}
          cases={cases}
          defaultCaseId={caseId ?? activeCase?.id ?? null}
          onCreated={async (req) => {
            toast.success('Request sent to a reviewer', `Account ${req.account_pseudo_id ?? ''}.`);
            await load();
            onPendingRequestsChanged();
          }}
        />

        <section aria-labelledby="requests-heading" className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="requests-heading" className="text-section font-medium text-ink">
              Requests
              {requests && <span className="ml-2 text-body font-normal text-ink-muted">{pendingCount} pending</span>}
            </h2>
            <SegmentedControl<Filter>
              label="Show requests"
              size="sm"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'pending', label: `Pending (${pendingCount})` },
                { value: 'decided', label: 'Decided' },
                { value: 'all', label: 'All' },
              ]}
            />
          </div>

          {loadError && (
            <InlineMessage
              tone="danger"
              title="Could not load disclosure requests"
              action={
                <Button size="sm" onClick={load}>
                  Try again
                </Button>
              }
            >
              {loadError}
            </InlineMessage>
          )}

          {!requests && !loadError && <LoadingBlock label="Loading disclosure requests" rows={3} />}

          {requests && visible.length === 0 && (
            <Card padding="none">
              <EmptyState
                icon={KeyRound}
                title={
                  filter === 'pending'
                    ? 'No requests are waiting for review'
                    : filter === 'decided'
                      ? 'No decided requests yet'
                      : 'No disclosure requests yet'
                }
                description={
                  role === 'investigator'
                    ? 'Use the form to ask for an account identity, or choose Request identity on an account in a case.'
                    : 'New requests appear here as investigators send them.'
                }
              />
            </Card>
          )}

          <ul className="space-y-4">
            {visible.map((req) => (
              <li key={req.id}>
                <RequestCard
                  req={req}
                  role={role}
                  caseRef={caseRef.get(req.case_id)}
                  reveal={reveals[req.id]}
                  onReveal={() => reveal(req)}
                  onHide={() => hide(req.id)}
                  onReview={() => setReviewing(req)}
                  onOpenCase={() => onNavigate({ view: 'summary', caseId: req.case_id })}
                />
              </li>
            ))}
          </ul>
        </section>
      </div>

      <ReviewDialog request={reviewing} onClose={() => setReviewing(null)} onDecided={afterDecision} />
    </div>
  );
};

// ------------------------------------------------------------------ new request form

const NewRequestCard: React.FC<{
  role: PageProps['role'];
  cases: Case[];
  defaultCaseId: string | null;
  onCreated: (req: IdentityRequest) => void | Promise<void>;
}> = ({ role, cases, defaultCaseId, onCreated }) => {
  const [caseId, setCaseId] = useState<string>('');
  const [pseudo, setPseudo] = useState('');
  const [justification, setJustification] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [suggestions, setSuggestions] = useState<AccountAssessment[]>([]);

  useEffect(() => {
    if (caseId || cases.length === 0) return;
    setCaseId(defaultCaseId && cases.some((c) => c.id === defaultCaseId) ? defaultCaseId : cases[0].id);
  }, [cases, defaultCaseId, caseId]);

  // Accounts assessed in the chosen case, offered as suggestions
  useEffect(() => {
    if (!caseId) return;
    let alive = true;
    api
      .getCaseAssessments(caseId)
      .then((a) => alive && setSuggestions(a))
      .catch(() => alive && setSuggestions([]));
    return () => {
      alive = false;
    };
  }, [caseId]);

  if (role === 'reviewer') {
    return (
      <Card as="section" aria-labelledby="new-request-heading">
        <CardHeader titleId="new-request-heading" title="New disclosure request" />
        <p className="mt-2 text-body text-ink-secondary">
          Reviewers cannot request disclosures. Switch to the investigator role in the top bar to send one.
        </p>
      </Card>
    );
  }

  const pseudoError = touched && !pseudo.trim() ? 'Enter the account pseudonym.' : undefined;
  const justError =
    touched && justification.trim().length < 10 ? 'Give the legal basis and purpose, at least 10 characters.' : undefined;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    setError(null);
    if (!caseId || !pseudo.trim() || justification.trim().length < 10) return;
    setSubmitting(true);
    try {
      const req = await api.submitIdentityRequest({
        case_id: caseId,
        account_pseudo_id: pseudo.trim(),
        requested_by: INVESTIGATOR,
        justification: justification.trim(),
      });
      setPseudo('');
      setJustification('');
      setTouched(false);
      await onCreated(req);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const uniqueAccounts = Array.from(new Set(suggestions.map((a) => a.account_pseudo_id).filter(Boolean))) as string[];

  return (
    <Card as="section" aria-labelledby="new-request-heading">
      <CardHeader
        titleId="new-request-heading"
        title="New disclosure request"
        description="Only the fields the reviewer approves are released. Every step is logged."
      />
      <form onSubmit={submit} noValidate className="mt-4 space-y-4">
        <Field label="Case">
          {(p) =>
            cases.length === 0 ? (
              <Input {...p} value="No cases yet" disabled readOnly />
            ) : (
              <Select {...p} value={caseId} onChange={(e) => setCaseId(e.target.value)}>
                {cases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.case_ref}: {c.title}
                  </option>
                ))}
              </Select>
            )
          }
        </Field>
        <Field
          label="Account pseudonym"
          hint={uniqueAccounts.length ? 'Suggestions come from accounts assessed in this case.' : 'For example PSEUDO-MULE-01.'}
          error={pseudoError}
        >
          {(p) => (
            <>
              <Input
                {...p}
                className="font-mono"
                value={pseudo}
                onChange={(e) => setPseudo(e.target.value)}
                list="disclosure-account-suggestions"
                autoComplete="off"
                spellCheck={false}
                required
              />
              <datalist id="disclosure-account-suggestions">
                {uniqueAccounts.map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field
          label="Legal basis and purpose"
          hint="Cite the statute, complaint number or court order."
          error={justError}
        >
          {(p) => (
            <Textarea {...p} rows={4} value={justification} onChange={(e) => setJustification(e.target.value)} required />
          )}
        </Field>
        {error && (
          <InlineMessage tone="danger" title="The request was not sent">
            {error}
          </InlineMessage>
        )}
        <Button type="submit" variant="primary" icon={Send} loading={submitting} disabled={cases.length === 0} className="w-full">
          Send to reviewer
        </Button>
      </form>
    </Card>
  );
};

// ------------------------------------------------------------------ one request

const RequestCard: React.FC<{
  req: IdentityRequest;
  role: PageProps['role'];
  caseRef?: string;
  reveal?: RevealState;
  onReveal: () => void;
  onHide: () => void;
  onReview: () => void;
  onOpenCase: () => void;
}> = ({ req, role, caseRef, reveal, onReveal, onHide, onReview, onOpenCase }) => {
  const fields = (req.disclosed_fields ?? []) as string[];
  const isOwner = role === 'investigator' && req.requested_by === INVESTIGATOR;
  const titleId = `req-${req.id}`;

  return (
    <Card as="article" aria-labelledby={titleId} className={cn(req.status === 'PENDING' && 'border-l-4 border-l-flame-500')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={titleId} className="flex flex-wrap items-center gap-2 text-title font-medium text-ink">
            <span className="font-mono">{req.account_pseudo_id ?? 'Unknown account'}</span>
            <RequestStatusBadge status={req.status} />
          </h3>
          <p className="mt-1 text-dense text-ink-secondary">
            Requested by <span className="font-mono">{req.requested_by}</span> on {formatDateTime(req.requested_at)}
            {caseRef && (
              <>
                {' '}
                for{' '}
                <button
                  type="button"
                  onClick={onOpenCase}
                  className="rounded-tag font-mono text-flame-700 underline underline-offset-2 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                >
                  {caseRef}
                </button>
              </>
            )}
          </p>
        </div>
        {req.status === 'PENDING' && role === 'reviewer' && (
          <Button variant="primary" size="sm" icon={UserCheck} onClick={onReview}>
            Review request
          </Button>
        )}
      </div>

      <div className="mt-3">
        <div className="text-meta text-ink-muted">Legal basis and purpose</div>
        <p className="mt-1 whitespace-pre-wrap rounded-control bg-raised p-3 text-body text-ink">{req.justification}</p>
      </div>

      {req.status === 'PENDING' && role === 'investigator' && (
        <p className="mt-3 text-body text-ink-secondary">Waiting for a compliance reviewer. Switch role in the top bar to decide.</p>
      )}

      {req.status === 'REJECTED' && (
        <div className="mt-3 text-body text-ink-secondary">
          Rejected by <span className="font-mono">{req.reviewed_by ?? 'reviewer'}</span>
          {req.reviewed_at && <> on {formatDateTime(req.reviewed_at)}</>}.
          {req.review_notes && <span className="mt-1 block text-ink">Notes: {req.review_notes}</span>}
        </div>
      )}

      {req.status === 'APPROVED' && (
        <div className="mt-4 rounded-control border border-control p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-body font-medium text-ink">Disclosed identity (synthetic)</div>
              <div className="text-dense text-ink-secondary">
                Approved by <span className="font-mono">{req.reviewed_by}</span>
                {req.reviewed_at && <> on {formatDateTime(req.reviewed_at)}</>}
                {req.review_notes && <>. {req.review_notes}</>}
              </div>
            </div>
            {isOwner && reveal?.fields && (
              <Button size="sm" variant="ghost" onClick={onHide}>
                Hide values
              </Button>
            )}
          </div>

          {reveal?.fields ? (
            <div className="mt-3">
              <KeyValueList
                items={fields.map((k) => ({
                  key: k,
                  label: fieldLabel(k),
                  value: reveal.fields?.[k] || <span className="text-ink-muted">Not held by the bank</span>,
                }))}
              />
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 text-dense text-ink-secondary">
                <Lock className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                Approved fields: {fields.length ? fields.map(fieldLabel).join(', ') : 'none'}
              </span>
              {isOwner ? (
                <Button size="sm" variant="dark" onClick={onReveal} loading={reveal?.loading}>
                  Show disclosed values
                </Button>
              ) : (
                <span className="text-dense text-ink-muted">
                  Visible to <span className="font-mono">{req.requested_by}</span> only
                </span>
              )}
            </div>
          )}
          {isOwner && !reveal?.fields && (
            <p className="mt-2 text-meta text-ink-muted">Opening the values is recorded in the audit log.</p>
          )}
          {reveal?.error && (
            <div className="mt-3">
              <InlineMessage tone="danger">{reveal.error}</InlineMessage>
            </div>
          )}
        </div>
      )}
    </Card>
  );
};

// ------------------------------------------------------------------ review dialog

const ReviewDialog: React.FC<{
  request: IdentityRequest | null;
  onClose: () => void;
  onDecided: (req: IdentityRequest, status: 'APPROVED' | 'REJECTED') => void | Promise<void>;
}> = ({ request, onClose, onDecided }) => {
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [fields, setFields] = useState<DisclosableField[]>(DEFAULT_FIELDS);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstRef = useRef<HTMLInputElement>(null);

  // Fresh state for each request
  useEffect(() => {
    if (request) {
      setDecision('APPROVED');
      setFields(DEFAULT_FIELDS);
      setNotes('');
      setError(null);
    }
  }, [request]);

  const toggle = (f: DisclosableField) => setFields((p) => (p.includes(f) ? p.filter((x) => x !== f) : [...p, f]));

  async function submit() {
    if (!request) return;
    setError(null);
    if (decision === 'APPROVED' && fields.length === 0) {
      setError('Choose at least one field to release, or reject the request.');
      return;
    }
    if (!notes.trim()) {
      setError('Add decision notes, for example the order reference.');
      return;
    }
    setSaving(true);
    try {
      await api.reviewIdentityRequest(request.id, {
        status: decision,
        reviewed_by: REVIEWER,
        review_notes: notes.trim(),
        disclosed_fields: decision === 'APPROVED' ? fields : [],
      });
      await onDecided(request, decision);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={!!request}
      onClose={() => !saving && onClose()}
      dismissible={!saving}
      title="Review disclosure request"
      description={
        request ? (
          <>
            Account <span className="font-mono text-ink">{request.account_pseudo_id}</span>, requested by{' '}
            <span className="font-mono">{request.requested_by}</span>. Decisions are final and cannot be changed later.
          </>
        ) : undefined
      }
      size="md"
      initialFocusRef={firstRef as React.RefObject<HTMLElement>}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant={decision === 'APPROVED' ? 'primary' : 'danger'} onClick={submit} loading={saving}>
            {decision === 'APPROVED' ? 'Approve and release fields' : 'Reject request'}
          </Button>
        </>
      }
    >
      {request && (
        <div className="space-y-5">
          <div>
            <div className="text-meta text-ink-muted">Legal basis and purpose</div>
            <p className="mt-1 whitespace-pre-wrap rounded-control bg-raised p-3 text-body text-ink">{request.justification}</p>
          </div>

          <fieldset>
            <legend className="mb-2 text-body font-medium text-ink">Decision</legend>
            <div className="grid grid-cols-2 gap-2">
              {(['APPROVED', 'REJECTED'] as const).map((d, i) => (
                <label
                  key={d}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 rounded-control border px-3 py-2.5 text-body',
                    decision === d ? 'border-n-900 bg-raised font-medium' : 'border-control'
                  )}
                >
                  <input
                    ref={i === 0 ? firstRef : undefined}
                    type="radio"
                    name="review-decision"
                    value={d}
                    checked={decision === d}
                    onChange={() => setDecision(d)}
                    className="h-4 w-4 accent-[#171716]"
                  />
                  {d === 'APPROVED' ? 'Approve' : 'Reject'}
                </label>
              ))}
            </div>
          </fieldset>

          {decision === 'APPROVED' && (
            <fieldset>
              <legend className="text-body font-medium text-ink">Fields to release</legend>
              <p className="mb-2 text-dense text-ink-secondary">Release only what the stated purpose needs.</p>
              <div className="grid gap-x-4 rounded-control border border-line p-3 sm:grid-cols-2">
                {DISCLOSABLE_FIELDS.map((f) => (
                  <Checkbox key={f.id} label={f.label} checked={fields.includes(f.id)} onChange={() => toggle(f.id)} />
                ))}
              </div>
            </fieldset>
          )}

          <Field label="Decision notes and order reference" hint="For example: Authorised under compliance order 2026/MM/991.">
            {(p) => <Textarea {...p} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}
          </Field>

          {error && (
            <InlineMessage tone="danger" title="The decision was not saved">
              {error}
            </InlineMessage>
          )}
        </div>
      )}
    </Dialog>
  );
};

export default DisclosuresPage;
