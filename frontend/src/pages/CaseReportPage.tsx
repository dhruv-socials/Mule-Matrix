/**
 * Report: the print-ready case dossier, built from the STR draft JSON for one trace run, with
 * downloads for the JSON draft, the goAML-shaped XML draft and the evidence pack ZIP.
 * Every export is a draft for review, never a filed report.
 */
import React, { useEffect, useState } from 'react';
import { FileArchive, FileCode2, FileJson, FileText, GitFork, Printer } from 'lucide-react';
import { api, errorMessage, isConflict, isNotFound, saveDownload } from '../api/client';
import type { PageProps } from '../app/routes';
import type { AuditEvent, CaseReport, TraceRunSummary } from '../types';
import { Button, EmptyState, InlineMessage, LoadingBlock, PageHeader, useToast } from '../components/ui';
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

const pickLatest = (runs: TraceRunSummary[]) => runs.find((r) => r.status === 'COMPLETED') ?? null;

export const CaseReportPage: React.FC<PageProps> = ({ caseId, runId, activeCase, role, onSelectRun, onNavigate, dataVersion }) => {
  // The report shows real identities only for accounts this user holds an approved disclosure for
  const requester = actorFor(role);
  const toast = useToast();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [audit, setAudit] = useState<AuditEvent[] | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'json' | 'xml' | 'zip'>(null);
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

  // The report itself (fetching it logs STR_DRAFT_GENERATED)
  useEffect(() => {
    if (!caseId || !runId) return;
    let alive = true;
    setState({ kind: 'loading' });
    api
      .getCaseReport(caseId, runId, requester)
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
  }, [caseId, runId, reloadKey, dataVersion, requester]);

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
      toast.success('Evidence pack saved', 'The ZIP holds the trail, transactions, report draft, manifest and a certificate template. The export was logged.');
    } catch (err) {
      toast.error('Could not export the evidence pack', errorMessage(err));
    } finally {
      setBusy(null);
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
              <Button size="sm" icon={FileArchive} onClick={downloadPack} loading={busy === 'zip'} disabled={!!busy && busy !== 'zip'}>
                Evidence pack (ZIP, draft for review)
              </Button>
            </div>
          </div>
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
