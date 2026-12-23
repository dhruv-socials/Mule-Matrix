/**
 * Report: the print-ready case dossier, built from the STR draft JSON for one trace run, with
 * downloads for the JSON draft, the goAML-shaped XML draft and the evidence pack ZIP.
 * Every export is a draft for review, never a filed report.
 */
import React, { useEffect, useRef, useState } from 'react';
import { FileArchive, FileCode2, FileJson, FileSpreadsheet, FileText, GitFork, Printer, ShieldCheck } from 'lucide-react';
import { api, errorMessage, isConflict, isNotFound, saveDownload } from '../api/client';
import type { PageProps } from '../app/routes';
import type { AuditEvent, CaseReport, EvidenceVerifyResult, StrDecision, StrStatus, TraceRunSummary } from '../types';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Hash,
  InlineMessage,
  Input,
  LoadingBlock,
  PageHeader,
  SegmentedControl,
  Textarea,
  formatDate,
  useToast,
} from '../components/ui';
import { ReportDocument } from '../components/governance/ReportDocument';
import { eventInCase } from '../components/governance/auditMeta';
import { loadCaseScope } from '../components/governance/caseScope';
import { actorFor } from '../components/governance/actors';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; report: CaseReport }
  | { kind: 'no-run' }
  | { kind: 'conflict'; message: string }
  | { kind: 'error'; message: string };

const AUDIT_EXCERPT = 20;

/** ISO to the value a datetime-local input expects, in the browser's zone. */
function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(/[zZ]$|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const fromLocalInput = (v: string) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
};

const DECISION_OPTIONS: { value: StrDecision; label: string }[] = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'FILE', label: 'File' },
  { value: 'NOT_FILE', label: 'Do not file' },
];

const DUE_LABEL = { on_track: 'On track', due_soon: 'Due soon', overdue: 'Overdue', filed: 'Filed' } as const;
const DUE_TONE = { on_track: 'neutral', due_soon: 'warning', overdue: 'danger', filed: 'outline' } as const;

const PACK_CONTENTS = [
  'Manifest with file hashes',
  'Trail',
  'Transactions',
  'Report draft',
  'Tracing schedule',
  'Section 63 certificate, parts A and B (templates)',
  'Hash report',
];

const pickLatest = (runs: TraceRunSummary[]) => runs.find((r) => r.status === 'COMPLETED') ?? null;

export const CaseReportPage: React.FC<PageProps> = ({ caseId, runId, activeCase, role, onSelectRun, onNavigate, dataVersion }) => {
  // The report shows real identities only for accounts this user holds an approved disclosure for
  const requester = actorFor(role);
  const toast = useToast();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [audit, setAudit] = useState<AuditEvent[] | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'json' | 'xml' | 'zip' | 'csv'>(null);
  const [packSaved, setPackSaved] = useState(false);
  const reportCache = useRef(new Map<string, Promise<CaseReport>>());
  const [strStatus, setStrStatus] = useState<StrStatus | null>(null);
  const [decision, setDecision] = useState<StrDecision>('PENDING');
  const [reason, setReason] = useState('');
  const [suspicionAt, setSuspicionAt] = useState('');
  const [officer, setOfficer] = useState('');
  const [filedAt, setFiledAt] = useState('');
  const [ackRef, setAckRef] = useState('');
  const [strTouched, setStrTouched] = useState(false);
  const [strSaving, setStrSaving] = useState(false);
  const [strError, setStrError] = useState<string | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyName, setVerifyName] = useState('');
  const [verifyResult, setVerifyResult] = useState<EvidenceVerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Resolve "latest" into the URL so the other case views agree on the run
  useEffect(() => {
    if (!caseId || runId) return;
    let alive = true;
    api
      .listTraceRuns(caseId)
      .then((runs) => {
        if (!alive) return;
        const latest = pickLatest(runs);
        if (latest) onSelectRun(latest.id);
        else setState({ kind: 'no-run' });
      })
      .catch((err) => alive && setState({ kind: 'error', message: errorMessage(err) }));
    return () => {
      alive = false;
    };
    // onSelectRun is recreated by the shell on every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseId, runId, dataVersion]);

  // The report itself. Fetching it logs STR_DRAFT_GENERATED, so fetch once per case, run and
  // requester per mount; only "Try again" forces a new fetch.
  useEffect(() => {
    if (!caseId || !runId) return;
    let alive = true;
    const key = `${caseId}:${runId}:${requester}`;
    if (reloadKey > 0 && !reportCache.current.has(`${key}:${reloadKey}`)) reportCache.current.delete(key);
    let promise = reportCache.current.get(key);
    if (!promise) {
      promise = api.getCaseReport(caseId, runId, requester);
      reportCache.current.set(key, promise);
      reportCache.current.set(`${key}:${reloadKey}`, promise);
      promise.catch(() => reportCache.current.delete(key));
    }
    setState({ kind: 'loading' });
    promise
      .then((report) => alive && setState({ kind: 'ready', report }))
      .catch((err) => {
        if (!alive) return;
        if (isNotFound(err)) setState({ kind: 'no-run' });
        else if (isConflict(err)) setState({ kind: 'conflict', message: errorMessage(err) });
        else setState({ kind: 'error', message: errorMessage(err) });
      });
    return () => {
      alive = false;
    };
  }, [caseId, runId, reloadKey, requester]);

  // Audit excerpt for the case
  const caseRef = activeCase?.case_ref ?? (state.kind === 'ready' ? state.report.case.case_ref : null);
  useEffect(() => {
    if (!caseId || !caseRef || state.kind !== 'ready') return;
    let alive = true;
    setAuditError(null);
    Promise.all([loadCaseScope(caseId, caseRef), api.getAuditEvents({ limit: 300 })])
      .then(([scope, events]) => {
        if (!alive) return;
        setAudit(events.filter((e) => eventInCase(e, scope)).slice(0, AUDIT_EXCERPT));
      })
      .catch((err) => alive && setAuditError(errorMessage(err)));
    return () => {
      alive = false;
    };
  }, [caseId, caseRef, state.kind]);

  const report = state.kind === 'ready' ? state.report : null;
  const stem = report ? `str-draft-${report.case.case_ref}-${report.trace.run_id.slice(0, 8)}` : 'str-draft';

  async function downloadJson() {
    if (!report) return;
    setBusy('json');
    try {
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
      saveDownload({ blob, filename: `${stem}.json` });
      toast.success('STR draft saved as JSON', 'Draft for review, not a filed report.');
    } finally {
      setBusy(null);
    }
  }

  async function downloadXml() {
    if (!caseId) return;
    setBusy('xml');
    try {
      saveDownload(await api.downloadCaseReportXml(caseId, runId, requester));
      toast.success('STR draft saved as goAML XML', 'Draft for review, not a filed report. The export was logged.');
    } catch (err) {
      toast.error('Could not export the XML draft', errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function downloadPack() {
    if (!caseId) return;
    setBusy('zip');
    try {
      saveDownload(await api.downloadEvidencePack(caseId, runId, requester));
      setPackSaved(true);
      toast.success('Evidence pack saved', 'The export was logged. The contents are listed below.');
    } catch (err) {
      toast.error('Could not export the evidence pack', errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  // Seed the STR form from the saved decision (case status first, report block as a fallback)
  const sourceStr: StrStatus | null = activeCase?.str_status ?? (report?.str_decision as StrStatus | null | undefined) ?? null;
  const caseKey = report?.case.case_ref ?? null;
  useEffect(() => {
    if (!caseKey) return;
    const src = sourceStr;
    setStrStatus(src);
    setDecision(src?.decision ?? 'PENDING');
    setReason(src?.reason ?? '');
    setSuspicionAt(toLocalInput(src?.suspicion_formed_at));
    setOfficer(src?.principal_officer ?? '');
    setFiledAt(toLocalInput(src?.filed_at));
    setAckRef(src?.fiu_ack_ref ?? '');
    setStrTouched(false);
    setStrError(null);
    // seed once per loaded case, not on every status change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseKey]);

  const reasonError = decision === 'NOT_FILE' && !reason.trim() ? 'Give a reason for not filing.' : null;

  async function saveStr() {
    if (!caseId) return;
    setStrTouched(true);
    if (reasonError) return;
    setStrSaving(true);
    setStrError(null);
    try {
      const saved = await api.updateStrDecision(caseId, {
        actor: requester,
        decision,
        reason: reason.trim() || undefined,
        suspicion_formed_at: fromLocalInput(suspicionAt),
        principal_officer: officer.trim() || undefined,
        filed_at: decision === 'FILE' ? fromLocalInput(filedAt) : undefined,
        fiu_ack_ref: decision === 'FILE' ? ackRef.trim() || undefined : undefined,
      });
      setStrStatus(saved);
      toast.success('STR decision saved', 'The change was logged.');
    } catch (err) {
      setStrError(errorMessage(err));
    } finally {
      setStrSaving(false);
    }
  }

  async function downloadSchedule() {
    if (!runId) return;
    setBusy('csv');
    try {
      saveDownload(await api.downloadTraceSchedule(runId, 'csv'));
      toast.success('Tracing schedule saved as CSV', 'One row per traced transaction.');
    } catch (err) {
      toast.error('Could not export the tracing schedule', errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function verifyPack(file: File | undefined) {
    if (!file) return;
    setVerifyBusy(true);
    setVerifyName(file.name);
    setVerifyResult(null);
    setVerifyError(null);
    try {
      setVerifyResult(await api.verifyEvidencePack(file));
    } catch (err) {
      setVerifyError(errorMessage(err));
    } finally {
      setVerifyBusy(false);
    }
  }

  const ready = state.kind === 'ready';

  return (
    <div className="space-y-6">
      <PageHeader
        compact
        title="Report"
        subtitle="Print-ready dossier with reconciliation, verified trails and account findings, plus the suspicious transaction report draft."
        actions={
          <div className="no-print flex flex-wrap items-center gap-2">
            <Button icon={Printer} variant="primary" size="sm" onClick={() => window.print()} disabled={!ready}>
              Print or save as PDF
            </Button>
          </div>
        }
      />

      {ready && (
        <section aria-labelledby="exports-heading" className="no-print rounded-card border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <h2 id="exports-heading" className="text-title font-medium text-ink">
                Exports, draft for review
              </h2>
              <p className="text-dense text-ink-secondary">
                None of these is a filed report. The principal officer reviews and files through FINnet. XML and evidence pack exports are written to the audit log.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={FileJson} onClick={downloadJson} loading={busy === 'json'} disabled={!!busy && busy !== 'json'}>
                STR draft (JSON, draft for review)
              </Button>
              <Button size="sm" icon={FileCode2} onClick={downloadXml} loading={busy === 'xml'} disabled={!!busy && busy !== 'xml'}>
                STR draft (goAML XML, draft for review)
              </Button>
              <Button size="sm" icon={FileSpreadsheet} onClick={downloadSchedule} loading={busy === 'csv'} disabled={!!busy && busy !== 'csv'}>
                Tracing schedule (CSV)
              </Button>
              <Button size="sm" icon={FileArchive} onClick={downloadPack} loading={busy === 'zip'} disabled={!!busy && busy !== 'zip'}>
                Evidence pack (ZIP, draft for review)
              </Button>
            </div>
          </div>
          <p className="mt-2 text-meta text-ink-muted">goAML-style draft; not validated against the FIU-IND FINnet 2.0 schema.</p>
          {packSaved && (
            <div className="mt-3 text-dense text-ink-secondary">
              <p className="font-medium text-ink">The evidence pack contains</p>
              <ul className="mt-1 list-disc pl-5">
                {PACK_CONTENTS.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {ready && (
        <section aria-labelledby="str-heading" className="no-print rounded-card border border-line bg-surface p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="str-heading" className="text-title font-medium text-ink">
                STR decision
              </h2>
              <p className="text-dense text-ink-secondary">
                Record when suspicion formed and whether to file. The report is due 7 working days after that (PML Rules, rule 8).
              </p>
            </div>
            {strStatus?.due_status && (
              <Badge tone={DUE_TONE[strStatus.due_status]}>
                {DUE_LABEL[strStatus.due_status]}
                {strStatus.str_due_at ? `, due ${formatDate(strStatus.str_due_at)}` : ''}
              </Badge>
            )}
          </div>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <Field label="Suspicion formed at" optional>
              {(p) => <Input {...p} type="datetime-local" value={suspicionAt} onChange={(e) => setSuspicionAt(e.target.value)} />}
            </Field>
            <Field label="Principal officer" optional>
              {(p) => <Input {...p} value={officer} onChange={(e) => setOfficer(e.target.value)} />}
            </Field>
            <div className="md:col-span-2">
              <div className="mb-1.5 text-body font-medium text-ink">Decision</div>
              <SegmentedControl label="STR decision" options={DECISION_OPTIONS} value={decision} onChange={(v) => setDecision(v as StrDecision)} />
            </div>
            {decision === 'NOT_FILE' && (
              <Field label="Reason for not filing" error={strTouched ? reasonError : null} className="md:col-span-2">
                {(p) => <Textarea {...p} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}
              </Field>
            )}
            {decision === 'FILE' && (
              <>
                <Field label="Filed at" optional>
                  {(p) => <Input {...p} type="datetime-local" value={filedAt} onChange={(e) => setFiledAt(e.target.value)} />}
                </Field>
                <Field label="FIU acknowledgement reference" optional>
                  {(p) => <Input {...p} className="font-mono" value={ackRef} onChange={(e) => setAckRef(e.target.value)} />}
                </Field>
              </>
            )}
          </div>
          {strError && (
            <InlineMessage tone="danger" title="Could not save the decision" className="mt-3">
              {strError}
            </InlineMessage>
          )}
          <div className="mt-4">
            <Button size="sm" variant="primary" onClick={saveStr} loading={strSaving}>
              Save decision
            </Button>
          </div>
        </section>
      )}

      {ready && (
        <section aria-labelledby="verify-heading" className="no-print rounded-card border border-line bg-surface p-4">
          <h2 id="verify-heading" className="text-title font-medium text-ink">
            Verify an evidence pack
          </h2>
          <p className="text-dense text-ink-secondary">Choose a pack ZIP to check each file against the hashes in its manifest.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-control border border-control bg-surface px-3 py-1.5 text-body text-ink hover:bg-raised">
              <ShieldCheck className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              {verifyBusy ? 'Checking' : 'Choose a .zip file'}
              <input
                type="file"
                accept=".zip,application/zip"
                className="sr-only"
                disabled={verifyBusy}
                onChange={(e) => {
                  void verifyPack(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
            {verifyName && <span className="font-mono text-dense text-ink-secondary">{verifyName}</span>}
          </div>
          {verifyError && (
            <InlineMessage tone="danger" title="Could not verify the pack" className="mt-3">
              {verifyError}
            </InlineMessage>
          )}
          {verifyResult && (
            <div className="mt-3 space-y-3" role="status">
              <Badge tone={verifyResult.ok ? 'outline' : 'danger'}>
                {verifyResult.ok ? 'Pass: every file matches its manifest hash' : 'Fail: the pack does not match its manifest'}
              </Badge>
              <ul className="divide-y divide-line rounded-control border border-line text-dense">
                {verifyResult.files.map((f) => (
                  <li key={f.name} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                    <span className="min-w-0 flex-1 font-mono text-ink">{f.name}</span>
                    <Badge size="sm" tone={f.ok ? 'neutral' : 'danger'}>
                      {f.ok ? 'Match' : 'Mismatch'}
                    </Badge>
                    <span className="flex items-center gap-1 text-ink-secondary">
                      Expected <Hash value={f.expected} label={`expected hash of ${f.name}`} head={6} tail={6} />
                    </span>
                    <span className="flex items-center gap-1 text-ink-secondary">
                      Actual <Hash value={f.actual} label={`actual hash of ${f.name}`} head={6} tail={6} tone={f.ok ? 'default' : 'danger'} />
                    </span>
                  </li>
                ))}
              </ul>
              {verifyResult.missing.length > 0 && (
                <p className="text-dense text-danger">Listed in the manifest but missing from the ZIP: {verifyResult.missing.join(', ')}</p>
              )}
              {verifyResult.extra.length > 0 && (
                <p className="text-dense text-ink-secondary">In the ZIP but not in the manifest (certificate files are expected here): {verifyResult.extra.join(', ')}</p>
              )}
            </div>
          )}
        </section>
      )}

      {state.kind === 'loading' && <LoadingBlock label="Building the report draft" rows={6} />}

      {state.kind === 'no-run' && (
        <EmptyState
          icon={FileText}
          title="No completed trace run yet"
          description="The report is built from a trace run. Run a trace from the case summary, then come back."
          action={
            <Button variant="primary" onClick={() => onNavigate({ view: 'summary' })}>
              Go to summary
            </Button>
          }
        />
      )}

      {state.kind === 'conflict' && (
        <InlineMessage
          tone="warning"
          title="This run cannot be reported"
          action={
            <Button size="sm" icon={GitFork} onClick={() => onNavigate({ view: 'summary' })}>
              Choose another run
            </Button>
          }
        >
          {state.message}
        </InlineMessage>
      )}

      {state.kind === 'error' && (
        <InlineMessage
          tone="danger"
          title="Could not build the report"
          action={
            <Button size="sm" onClick={() => setReloadKey((k) => k + 1)}>
              Try again
            </Button>
          }
        >
          {state.message}
        </InlineMessage>
      )}

      {report && <ReportDocument report={report} audit={audit} auditError={auditError} />}
    </div>
  );
};

export default CaseReportPage;
