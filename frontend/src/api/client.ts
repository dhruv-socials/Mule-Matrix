/**
 * Typed client for the Mule Matrix API (Vite proxies /api to the backend on :8000).
 *
 * Errors: every non-2xx response throws ApiError with the HTTP status and the backend's `detail`
 * message, so pages can tell "no trace run yet" (404) or "run has no tree / predates hashing" (409)
 * from a real failure. Use errorMessage(err) to show a message.
 *
 * Money arrives as decimal strings. Never add them as strings: Number() first, or use <Money>.
 */
import type {
  Account,
  AuditEvent,
  AuditQuery,
  Bank,
  Case,
  CaseCreate,
  CaseReport,
  CfcfrmsExport,
  EndpointObservation,
  EvidenceVerifyResult,
  ExportFormat,
  MethodStatement,
  StrDecisionRequest,
  StrStatus,
  TracingSchedule,
  ExposureResponse,
  FundLot,
  GraphResponse,
  HoldRecommendation,
  IdentityDisclosure,
  IdentityRequest,
  Layer,
  AccountAssessment,
  DisclosableField,
  ReconciliationSummary,
  ScreeningResponse,
  SimulatorResetResponse,
  SimulatorStatus,
  SimulatorTransferRequest,
  SimulatorTransferResponse,
  TamperResponse,
  TraceCompareRequest,
  TraceCompareResponse,
  TraceRequest,
  TraceRunDetail,
  TraceRunResponse,
  TraceRunSummary,
  Transaction,
  TrailResponse,
  TreeResponse,
  VerifyRequest,
  VerifyResponse,
} from '../types';

const API_BASE = '/api';

export class ApiError extends Error {
  readonly status: number;
  readonly detail: unknown;
  constructor(message: string, status: number, detail?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

/** Human message for any thrown value. */
export function errorMessage(err: unknown, fallback = 'The request failed. Check that the backend is running and try again.'): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof TypeError) return 'Cannot reach the backend. Check that it is running on port 8000.';
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

/** True when the error is an HTTP 404 (for example "case has no completed trace run yet"). */
export const isNotFound = (err: unknown) => err instanceof ApiError && err.status === 404;
/** True when the error is an HTTP 409 (run failed, has no tree, or predates hash-linked blocks). */
export const isConflict = (err: unknown) => err instanceof ApiError && err.status === 409;

type Query = Record<string, string | number | boolean | null | undefined>;

/** Builds "?a=1&b=2" with every value URI-encoded; skips null, undefined and empty strings. */
export function qs(query?: Query): string {
  if (!query) return '';
  const parts: string[] = [];
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

const seg = (s: string) => encodeURIComponent(s);

async function request(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  if (options.body !== undefined && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    let detail: unknown;
    try {
      detail = (await res.json())?.detail;
    } catch {
      detail = undefined;
    }
    // FastAPI validation errors arrive as a list of { msg } objects
    const message = Array.isArray(detail)
      ? detail.map((d: { msg?: string }) => d?.msg ?? String(d)).join('; ')
      : typeof detail === 'string'
        ? detail
        : `Request failed with status ${res.status}`;
    throw new ApiError(message, res.status, detail);
  }
  return res;
}

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await request(url, options);
  return res.json() as Promise<T>;
}

const post = <T>(url: string, body?: unknown) =>
  fetchJson<T>(url, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const patch = <T>(url: string, body?: unknown) =>
  fetchJson<T>(url, { method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body) });
const put = <T>(url: string, body?: unknown) =>
  fetchJson<T>(url, { method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body) });

/** Filename from a Content-Disposition header, if any. */
function filenameFrom(res: Response, fallback: string): string {
  const cd = res.headers.get('Content-Disposition') || '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  if (star) return decodeURIComponent(star[1]);
  const plain = /filename="?([^";]+)"?/i.exec(cd);
  return plain ? plain[1] : fallback;
}

export interface Download {
  blob: Blob;
  filename: string;
}

/** Saves a Blob through a temporary object URL. */
export function saveDownload({ blob, filename }: Download) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const api = {
  // ---------------------------------------------------------------- banks and accounts
  getBanks: () => fetchJson<Bank[]>(`${API_BASE}/banks`),
  getAccounts: (bankId?: string, opts?: { account_type?: string; limit?: number; offset?: number }) =>
    fetchJson<Account[]>(`${API_BASE}/accounts${qs({ bank_id: bankId, ...opts })}`),
  /** UUID or pseudo_id */
  getAccount: (idOrPseudo: string) => fetchJson<Account>(`${API_BASE}/accounts/${seg(idOrPseudo)}`),

  // ---------------------------------------------------------------- transactions
  getTransactions: (accountPseudoId?: string, opts?: { status?: string; limit?: number; offset?: number }) =>
    fetchJson<Transaction[]>(`${API_BASE}/transactions${qs({ account_pseudo_id: accountPseudoId, ...opts })}`),
  /** UUID or transaction_ref */
  getTransaction: (idOrRef: string) => fetchJson<Transaction>(`${API_BASE}/transactions/${seg(idOrRef)}`),

  // ---------------------------------------------------------------- cases
  getCases: () => fetchJson<Case[]>(`${API_BASE}/cases`),
  /** UUID or case_ref */
  getCase: (idOrRef: string) => fetchJson<Case>(`${API_BASE}/cases/${seg(idOrRef)}`),
  createCase: (data: CaseCreate) => post<Case>(`${API_BASE}/cases`, data),
  /** Records the STR file / not-file decision. NOT_FILE needs a reason (422 otherwise). Audited. */
  updateStrDecision: (caseId: string, body: StrDecisionRequest) =>
    patch<StrStatus>(`${API_BASE}/cases/${seg(caseId)}/str-decision`, body),

  // ---------------------------------------------------------------- trace (case scoped)
  /** Runs a trace. Policies FIFO, LIFO, PROPORTIONAL, LIBR; min_amount is a decimal string. */
  runTrace: (caseId: string, params: TraceRequest) =>
    post<TraceRunResponse>(`${API_BASE}/cases/${seg(caseId)}/trace`, params),
  /** Read only. 404 when the case has no completed run. runId defaults to the latest run. */
  getCaseGraph: (caseId: string, runId?: string | null) =>
    fetchJson<GraphResponse>(`${API_BASE}/cases/${seg(caseId)}/graph${qs({ run_id: runId })}`),
  getCaseLots: (caseId: string, runId?: string | null) =>
    fetchJson<FundLot[]>(`${API_BASE}/cases/${seg(caseId)}/lots${qs({ run_id: runId })}`),
  getCaseEndpoints: (caseId: string, runId?: string | null) =>
    fetchJson<EndpointObservation[]>(`${API_BASE}/cases/${seg(caseId)}/endpoints${qs({ run_id: runId })}`),
  getCaseAssessments: (caseId: string, runId?: string | null) =>
    fetchJson<AccountAssessment[]>(`${API_BASE}/cases/${seg(caseId)}/assessments${qs({ run_id: runId })}`),
  getCaseReconciliation: (caseId: string, runId?: string | null) =>
    fetchJson<ReconciliationSummary>(`${API_BASE}/cases/${seg(caseId)}/reconciliation${qs({ run_id: runId })}`),

  // ---------------------------------------------------------------- trace runs (provenance API, spec B3)
  /** Newest first. */
  listTraceRuns: (caseId: string) =>
    fetchJson<TraceRunSummary[]>(`${API_BASE}/cases/${seg(caseId)}/trace-runs`),
  getTraceRun: (runId: string) => fetchJson<TraceRunDetail>(`${API_BASE}/trace-runs/${seg(runId)}`),
  /** 409 when the run failed and has no lots. */
  getTraceTree: (runId: string) => fetchJson<TreeResponse>(`${API_BASE}/trace-runs/${seg(runId)}/tree`),
  /** lotId must be a leaf (400 otherwise). 409 when the run predates hash-linked blocks. */
  getTrail: (runId: string, lotId: string) =>
    fetchJson<TrailResponse>(`${API_BASE}/trace-runs/${seg(runId)}/trail/${seg(lotId)}`),
  /** Pass lot_id (a leaf) to verify one trail, or nothing to verify the whole run. Audited. */
  verifyTraceRun: (runId: string, body: VerifyRequest = {}) =>
    post<VerifyResponse>(`${API_BASE}/trace-runs/${seg(runId)}/verify`, body),
  getExposure: (runId: string) => fetchJson<ExposureResponse>(`${API_BASE}/trace-runs/${seg(runId)}/exposure`),
  getLayers: (runId: string) => fetchJson<Layer[]>(`${API_BASE}/trace-runs/${seg(runId)}/layers`),
  getHolds: (runId: string) => fetchJson<HoldRecommendation[]>(`${API_BASE}/trace-runs/${seg(runId)}/holds`),
  /** Runs one new trace per policy (default all four). Each creates a run in the case history. */
  compareTracePolicies: (caseId: string, body: TraceCompareRequest = {}) =>
    post<TraceCompareResponse>(`${API_BASE}/cases/${seg(caseId)}/trace-compare`, body),

  /** Tracing schedule as JSON. 409 for a failed run or one without block hashes. */
  getTraceSchedule: (runId: string) =>
    fetchJson<TracingSchedule>(`${API_BASE}/trace-runs/${seg(runId)}/schedule${qs({ format: 'json' })}`),
  downloadTraceSchedule: async (runId: string, format: ExportFormat = 'csv'): Promise<Download> => {
    const res = await request(`${API_BASE}/trace-runs/${seg(runId)}/schedule${qs({ format })}`);
    return { blob: await res.blob(), filename: filenameFrom(res, `tracing-schedule-${runId}.${format}`) };
  },
  /** CFCFRMS action draft as JSON. A draft for review, not a filed notice. */
  getCfcfrmsExport: (runId: string) =>
    fetchJson<CfcfrmsExport>(`${API_BASE}/trace-runs/${seg(runId)}/cfcfrms-export${qs({ format: 'json' })}`),
  downloadCfcfrmsExport: async (runId: string, format: 'csv' = 'csv'): Promise<Download> => {
    const res = await request(`${API_BASE}/trace-runs/${seg(runId)}/cfcfrms-export${qs({ format })}`);
    return { blob: await res.blob(), filename: filenameFrom(res, `cfcfrms-actions-${runId}.${format}`) };
  },
  /** 404 for an unknown run, 409 when the run has no lot tree. */
  getMethodStatement: (runId: string) =>
    fetchJson<MethodStatement>(`${API_BASE}/trace-runs/${seg(runId)}/method-statement`),

  // ---------------------------------------------------------------- reports (spec B4)
  /**
   * STR draft as JSON. Draft for review, not a filed report. `requester` is the acting user: the
   * backend shows real identities only for accounts that user holds an approved disclosure for.
   */
  getCaseReport: (caseId: string, runId?: string | null, requester?: string) =>
    fetchJson<CaseReport>(`${API_BASE}/cases/${seg(caseId)}/report${qs({ format: 'json', run_id: runId, requester })}`),
  /** goAML-shaped XML draft as text. */
  getCaseReportXml: async (caseId: string, runId?: string | null, requester?: string): Promise<string> => {
    const res = await request(`${API_BASE}/cases/${seg(caseId)}/report${qs({ format: 'goaml_xml', run_id: runId, requester })}`);
    return res.text();
  },
  /** goAML-shaped XML draft as a downloadable file. */
  downloadCaseReportXml: async (caseId: string, runId?: string | null, requester?: string): Promise<Download> => {
    const res = await request(`${API_BASE}/cases/${seg(caseId)}/report${qs({ format: 'goaml_xml', run_id: runId, requester })}`);
    return { blob: await res.blob(), filename: filenameFrom(res, `str-draft-${caseId}.xml`) };
  },
  /** Evidence pack zip (manifest, trail, transactions, report, schedule, certificates, hash report). Audited. */
  downloadEvidencePack: async (caseId: string, runId?: string | null, requester?: string): Promise<Download> => {
    const res = await request(`${API_BASE}/cases/${seg(caseId)}/evidence-pack${qs({ run_id: runId, requester })}`);
    return { blob: await res.blob(), filename: filenameFrom(res, `evidence-pack-${caseId}.zip`) };
  },

  /** Checks an evidence pack zip against its manifest. Sends the raw bytes (max 50 MB). Audited. */
  verifyEvidencePack: (file: Blob) =>
    fetchJson<EvidenceVerifyResult>(`${API_BASE}/reports/evidence-pack/verify`, {
      method: 'POST',
      body: file,
      headers: { 'Content-Type': 'application/zip' },
    }),

  // ---------------------------------------------------------------- screening (alerts)
  getScreeningCandidates: () => fetchJson<ScreeningResponse>(`${API_BASE}/screening/candidates`),

  // ---------------------------------------------------------------- identity disclosures
  getIdentityRequests: (caseId?: string) =>
    fetchJson<IdentityRequest[]>(`${API_BASE}/identity/requests${qs({ case_id: caseId })}`),
  getIdentityRequest: (requestId: string) =>
    fetchJson<IdentityRequest>(`${API_BASE}/identity/requests/${seg(requestId)}`),
  submitIdentityRequest: (data: {
    case_id: string;
    account_pseudo_id?: string;
    account_id?: string;
    requested_by: string;
    justification: string;
  }) => post<IdentityRequest>(`${API_BASE}/identity/requests`, data),
  getIdentityDisclosure: (requestId: string, viewer: string) =>
    fetchJson<IdentityDisclosure>(`${API_BASE}/identity/requests/${seg(requestId)}/disclosure${qs({ viewer })}`),
  reviewIdentityRequest: (
    requestId: string,
    data: {
      status: 'APPROVED' | 'REJECTED';
      reviewed_by: string;
      review_notes?: string;
      /** Required (non-empty) for an approval. */
      disclosed_fields?: DisclosableField[] | string[];
    }
  ) => put<IdentityRequest>(`${API_BASE}/identity/requests/${seg(requestId)}/review`, data),

  // ---------------------------------------------------------------- audit
  getAuditEvents: (query: AuditQuery = {}) =>
    fetchJson<AuditEvent[]>(`${API_BASE}/audit${qs({ limit: 100, ...query })}`),

  // ---------------------------------------------------------------- simulator (sandbox)
  getSimulatorStatus: () => fetchJson<SimulatorStatus>(`${API_BASE}/simulator/status`),
  triggerSeed: () => post<Record<string, unknown>>(`${API_BASE}/simulator/seed`),
  /** Drops and re-seeds every table. Confirm with ConfirmDialog first. */
  resetSimulator: () => post<SimulatorResetResponse>(`${API_BASE}/simulator/reset`),
  executeTransfer: (data: SimulatorTransferRequest | (Omit<SimulatorTransferRequest, 'amount'> & { amount: number })) =>
    post<SimulatorTransferResponse>(`${API_BASE}/simulator/transfer`, data),
  /** Demo tool only: adds 1.00 to a stored lot amount without re-hashing, so verify fails there. */
  tamperLot: (lotId: string) => post<TamperResponse>(`${API_BASE}/simulator/tamper`, { lot_id: lotId }),
};

export type Api = typeof api;
