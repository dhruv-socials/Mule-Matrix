/**
 * API types. Field names follow the backend Pydantic schemas (backend/app/schemas/*).
 *
 * Money: the backend serialises Decimal as a decimal string ("40000.00"). Every money field is typed
 * `Money` (string). Convert with Number() / toNumber() before arithmetic and format with inr() or
 * <Money>. A few legacy endpoints (screening, simulator status, reconciliation details, WS payloads)
 * still send floats; those are typed `number` or `MoneyLike`.
 */

/** Decimal string from the API, for example "40000.00". */
export type Money = string;
/** Money from an endpoint that may send either a float or a decimal string. */
export type MoneyLike = string | number;
/** ISO-8601 timestamp string. */
export type ISODate = string;
/** UUID string. */
export type UUID = string;

export type UserRole = 'investigator' | 'reviewer';

export interface Bank {
  id: UUID;
  code: string;
  name: string;
  is_participating: boolean;
  created_at: ISODate;
}

export type AccountType = 'SAVINGS' | 'CURRENT' | 'MERCHANT' | 'WALLET';

export interface Account {
  id: UUID;
  pseudo_id: string;
  bank_id: UUID;
  bank_code?: string | null;
  bank_name?: string | null;
  account_type: AccountType;
  opening_balance: Money;
  current_balance: Money;
  is_active: boolean;
  created_at: ISODate;
}

export type TransactionStatus = 'PENDING' | 'POSTED' | 'FAILED' | 'CANCELLED' | 'REVERSED';
export type PaymentChannel = 'UPI' | 'IMPS' | 'NEFT' | 'RTGS' | 'INTERNAL' | 'ATM' | 'MERCHANT_POS' | 'WALLET';

export interface Transaction {
  id: UUID;
  transaction_ref: string;
  sender_account_id: UUID;
  receiver_account_id: UUID;
  sender_pseudo_id?: string | null;
  receiver_pseudo_id?: string | null;
  sender_bank_code?: string | null;
  receiver_bank_code?: string | null;
  sender_bank_name?: string | null;
  receiver_bank_name?: string | null;
  amount: Money;
  currency: string;
  timestamp: ISODate;
  status: TransactionStatus;
  channel: PaymentChannel;
  /** RRN (UPI/IMPS), UTR (NEFT/RTGS) or ATM terminal id. */
  payment_reference?: string | null;
  description?: string | null;
  is_reversal: boolean;
  reversal_of_id?: UUID | null;
  ingested_at: ISODate;
}

export type CaseStatus = 'OPEN' | 'TRACING' | 'TRACED' | 'CLOSED' | 'RETRACTED';

export interface Origin {
  id: UUID;
  origin_ref: string;
  case_id: UUID;
  seed_transaction_id: UUID;
  origin_amount: Money;
  currency: string;
  status: string;
  created_at: ISODate;
  retracted_at?: ISODate | null;
  retraction_reason?: string | null;
}

export interface Case {
  id: UUID;
  case_ref: string;
  title: string;
  description?: string | null;
  status: CaseStatus;
  created_by: string;
  created_at: ISODate;
  updated_at: ISODate;
  origins: Origin[];
  trace_count: number;
  /** STR decision and deadline. Absent on older backends. */
  str_status?: StrStatus | null;
}

export interface CaseCreate {
  title: string;
  description?: string;
  seed_transaction_id?: UUID;
  seed_transaction_ref?: string;
  origin_amount?: Money;
  created_by?: string;
}

// ------------------------------------------------------------------ trace

/** FIFO and PROPORTIONAL are the original values; LIFO and LIBR were added in the rework. */
export type AllocationPolicy = 'FIFO' | 'LIFO' | 'PROPORTIONAL' | 'LIBR';
export const ALLOCATION_POLICIES: AllocationPolicy[] = ['FIFO', 'LIFO', 'PROPORTIONAL', 'LIBR'];
export type TraceDirection = 'FORWARD' | 'BACKWARD' | 'COMBINED';
export type TraceStatus = 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

/** Body of POST /api/cases/{id}/trace. */
export interface TraceRequest {
  allocation_policy?: AllocationPolicy;
  direction?: TraceDirection;
  max_hops?: number;
  window_start?: ISODate | null;
  window_end?: ISODate | null;
  /** Debits carrying less traced value than this are not followed; their taint stays retained. */
  min_amount?: Money;
}

/** Response of POST /api/cases/{id}/trace (TraceRunResponse). */
export interface TraceRunResponse {
  id: UUID;
  case_id: UUID;
  origin_id: UUID;
  allocation_policy: AllocationPolicy;
  direction: TraceDirection;
  max_hops: number;
  window_start?: ISODate | null;
  window_end?: ISODate | null;
  status: TraceStatus;
  total_attributed: Money;
  total_endpoints: number;
  total_accounts_discovered: number;
  cycles_detected: number;
  started_at: ISODate;
  completed_at?: ISODate | null;
  error_message?: string | null;
  min_amount?: Money | null;
  merkle_root?: string | null;
  hash_version?: number | null;
}

/** Row of GET /api/cases/{id}/trace-runs (newest first). */
export interface TraceRunSummary {
  id: UUID;
  started_at: ISODate;
  completed_at?: ISODate | null;
  status: TraceStatus;
  allocation_policy: AllocationPolicy;
  max_hops: number;
  window_start?: ISODate | null;
  window_end?: ISODate | null;
  min_amount: Money;
  total_attributed: Money;
  /** Null for runs that predate hash-linked blocks, and for failed runs. */
  merkle_root?: string | null;
  endpoints_count: number;
  accounts_count: number;
  cycles_detected: number;
  error_message?: string | null;
}

export interface RunOrigin {
  origin_ref: string;
  origin_amount: Money;
  seed_transaction_ref?: string | null;
}

/** GET /api/trace-runs/{run_id} */
export interface TraceRunDetail extends TraceRunSummary {
  origin: RunOrigin;
  reconciliation: ReconciliationSummary;
}

export type RiskBand = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface AccountRisk {
  /** 0 to 100 */
  score: number;
  band: RiskBand;
}

export interface BlockEndpoint {
  category: EndpointCategory;
  reason: string;
  freezable_amount: Money;
}

export type BlockKind = 'ROOT' | 'TRANSFER' | 'ENDPOINT';

/** One hash-linked fund-lot block. Trail responses carry blocks without children. */
export interface BlockBase {
  lot_id: UUID;
  lot_ref: string;
  parent_lot_id?: UUID | null;
  hop: number;
  kind: BlockKind;
  /** Transfer ref, or RETAINED / HOP_LIMIT / CYCLE / SEED for synthetic leaves. */
  transfer_ref?: string | null;
  channel?: PaymentChannel | string | null;
  from_pseudo_id?: string | null;
  from_bank_code?: string | null;
  account_pseudo_id?: string | null;
  account_bank_code?: string | null;
  account_risk?: AccountRisk | null;
  amount: Money;
  /** Percent of the origin amount, 2dp string such as "37.50". */
  pct_of_origin: string;
  timestamp?: ISODate | null;
  /** Receive-to-send gap in seconds. */
  dwell_seconds?: number | null;
  block_hash?: string | null;
  parent_hash?: string | null;
  endpoint?: BlockEndpoint | null;
  /** Why a leaf stopped. Null on non-leaf blocks. */
  stop_reason?: StopReason | null;
  /** 'documentary_chain_broken' after a cash withdrawal. Null on non-leaf blocks. */
  chain_status?: ChainStatus | null;
}

export type StopReason =
  | 'OFFRAMP_ATM'
  | 'OFFRAMP_MERCHANT'
  | 'OFFRAMP_CRYPTO'
  | 'EXTERNAL_BANK'
  | 'RESIDUAL_IN_ACCOUNT'
  | 'HOP_LIMIT'
  | 'CYCLE'
  | 'DE_MINIMIS';

export type ChainStatus = 'intact' | 'documentary_chain_broken';

export interface Block extends BlockBase {
  /** Sorted in Merkle leaf order: amount desc, then lot_ref asc. */
  children: Block[];
}

/** GET /api/trace-runs/{run_id}/tree */
export interface TreeResponse {
  run: TraceRunSummary;
  root: Block;
}

export interface ProofStep {
  hash: string;
  position: 'L' | 'R';
}

/** GET /api/trace-runs/{run_id}/trail/{lot_id}. lot_id must be a leaf (400 otherwise). */
export interface TrailResponse {
  run_id: UUID;
  merkle_root?: string | null;
  /** Root first, leaf last. */
  blocks: BlockBase[];
  proof: ProofStep[];
  leaf_index: number;
}

export interface VerifyRequest {
  /** A leaf lot id to verify one trail; omit to verify the whole run. */
  lot_id?: UUID;
  actor?: string;
}

export interface VerifyLink {
  lot_id: UUID;
  lot_ref: string;
  stored_hash?: string | null;
  recomputed_hash?: string | null;
  hash_ok: boolean;
  parent_ok: boolean;
}

export interface VerifyMerkle {
  stored_root?: string | null;
  recomputed_root?: string | null;
  /** Null when the scope is the whole run. */
  included?: boolean | null;
}

export interface BrokenBlock {
  lot_id: UUID;
  lot_ref: string;
  reason: string;
}

/** POST /api/trace-runs/{run_id}/verify */
export interface VerifyResponse {
  run_id: UUID;
  scope: 'trail' | 'run';
  verified: boolean;
  checked_blocks: number;
  links: VerifyLink[];
  merkle: VerifyMerkle;
  first_broken?: BrokenBlock | null;
  verified_at: ISODate;
  /** Named checks: always 'merkle_root'; run scope also 'tree_integrity'. */
  checks?: VerifyCheck[];
}

export interface VerifyCheck {
  name: 'merkle_root' | 'tree_integrity' | string;
  ok: boolean;
  message: string;
}

export interface ExposureRow {
  category: EndpointCategory;
  /** Endpoints at hop 1 */
  direct: Money;
  /** Endpoints at hop 2 or more */
  indirect: Money;
  total: Money;
  /** Percent of origin, 2dp string */
  pct: string;
}

/** GET /api/trace-runs/{run_id}/exposure */
export interface ExposureResponse {
  run_id: UUID;
  origin_amount: Money;
  by_category: ExposureRow[];
}

export interface LayerAccount {
  pseudo_id: string;
  bank_code?: string | null;
  received: Money;
  forwarded: Money;
  retained: Money;
}

/** Item of GET /api/trace-runs/{run_id}/layers. Layer 1 is the seed receiver. */
export interface Layer {
  layer: number;
  accounts: LayerAccount[];
  total_received: Money;
}

/** Item of GET /api/trace-runs/{run_id}/holds */
export interface HoldRecommendation {
  pseudo_id: string;
  bank_code?: string | null;
  amount_to_hold: Money;
  basis: 'RETAINED_BALANCE' | string;
  current_balance: Money;
  /** 1 = received directly from the victim */
  layer?: number;
  /** 'L1', 'L2' and so on */
  layer_label?: string;
  traced_tainted_amount?: Money;
  /** min(traced, balance, reported amount) */
  recommended_hold?: Money;
  hold_cap_basis?: 'traced_lots' | 'balance' | 'reported_amount' | string;
  /** True when the balance is larger than the recommended hold */
  over_freeze?: boolean;
  /** Part of the balance to leave unfrozen; 0.00 unless over_freeze */
  release_amount?: Money;
  rationale?: string;
}

/** Body of POST /api/cases/{case_id}/trace-compare. Omit policies to run all four. */
export interface TraceCompareRequest {
  policies?: AllocationPolicy[];
  max_hops?: number;
  window_start?: ISODate | null;
  window_end?: ISODate | null;
  min_amount?: Money;
}

export interface CategoryAmount {
  category: EndpointCategory;
  amount: Money;
}

export interface CompareRun {
  policy: AllocationPolicy;
  run_id: UUID;
  merkle_root?: string | null;
  by_category: CategoryAmount[];
  total: Money;
}

export interface CompareRow {
  category: EndpointCategory;
  /** Amount per policy, keyed by policy name */
  amounts: Partial<Record<AllocationPolicy | string, Money>>;
  min: Money;
  max: Money;
  spread: Money;
  /** Policy that gives the lowest amount; first policy wins ties */
  conservative_policy: AllocationPolicy | string;
  /** spread / max as '0.0000' to '1.0000' */
  sensitivity: string;
}

export interface TraceCompareResponse {
  runs: CompareRun[];
  categories: EndpointCategory[];
  rows?: CompareRow[];
  /** Sum of row minimums */
  floor?: Money;
  /** Sum of row maximums */
  ceiling?: Money;
}

// ------------------------------------------------------------------ exports, schedule, method statement

export type CfcfrmsActionType =
  | 'HOLD'
  | 'TRAIL_UPDATE_ONLY'
  | 'VASP_HOLD_REQUEST'
  | 'CASH_WITHDRAWN'
  | 'MERCHANT_SETTLEMENT';

/** One row of the CFCFRMS action draft. Draft, not a filed notice. */
export interface CfcfrmsAction {
  layer: number;
  layer_label: string;
  bank_code?: string | null;
  account_pseudonym: string;
  action_type: CfcfrmsActionType;
  /** 2dp string; 0.00 unless action_type is HOLD */
  amount_to_hold: Money;
  payment_refs: string[];
  first_credit_at?: ISODate | null;
  policy: AllocationPolicy | string;
  rationale: string;
  /** Starts with 'DRAFT notice under s.94/s.106 BNSS' */
  notice_text: string;
  draft: boolean;
}

export interface CfcfrmsExport {
  run_id: UUID;
  label: 'DRAFT' | string;
  actions: CfcfrmsAction[];
}

export type ExportFormat = 'csv' | 'json';

export interface ScheduleRow {
  seq: number;
  timestamp_ist: string;
  hop: number;
  from_pseudo?: string | null;
  to_pseudo?: string | null;
  channel?: string | null;
  payment_ref?: string | null;
  /** 2dp string */
  amount: Money;
  parent_lot_ref?: string | null;
  lot_ref: string;
  lot_kind?: string | null;
  policy?: AllocationPolicy | string;
  parent_hash?: string | null;
  block_hash?: string | null;
}

export interface TracingSchedule {
  run_id: UUID;
  merkle_root?: string | null;
  rows: ScheduleRow[];
}

export type MethodCaveatCode =
  | 'TIMESTAMP_TIES'
  | 'CASH_EXIT'
  | 'RESIDUAL'
  | 'HOP_LIMIT'
  | 'DE_MINIMIS'
  | 'NOT_PROOF'
  | 'NOT_LEGAL_ADVICE';

export interface MethodCaveat {
  code: MethodCaveatCode | string;
  text: string;
  lot_refs?: string[];
}

export interface MethodAlternative {
  policy: AllocationPolicy | string;
  note: string;
}

/** GET /api/trace-runs/{run_id}/method-statement */
export interface MethodStatement {
  policy: AllocationPolicy | string;
  legal_basis: string;
  when_appropriate: string;
  alternatives: MethodAlternative[];
  caveats: MethodCaveat[];
}

// ------------------------------------------------------------------ STR decision

export type StrDecision = 'FILE' | 'NOT_FILE' | 'PENDING';
export type StrDueStatus = 'on_track' | 'due_soon' | 'overdue' | 'filed';

export interface StrStatus {
  decision: StrDecision;
  reason?: string | null;
  suspicion_formed_at?: ISODate | null;
  /** 7 working days after suspicion_formed_at; null until that is set */
  str_due_at?: ISODate | null;
  due_status?: StrDueStatus | null;
  principal_officer?: string | null;
  filed_at?: ISODate | null;
  fiu_ack_ref?: string | null;
}

/** Body of PATCH /api/cases/{id}/str-decision. NOT_FILE needs a reason. Omitted fields stay unchanged. */
export interface StrDecisionRequest {
  actor: string;
  decision: StrDecision;
  reason?: string;
  suspicion_formed_at?: ISODate;
  principal_officer?: string;
  filed_at?: ISODate;
  fiu_ack_ref?: string;
}

/** The report JSON carries the same block without due_status. */
export type ReportStrDecision = Omit<StrStatus, 'due_status'>;

/** POST /api/reports/evidence-pack/verify */
export interface EvidenceFileCheck {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

export interface EvidenceVerifyResult {
  ok: boolean;
  files: EvidenceFileCheck[];
  /** Listed in manifest.json but absent from the zip */
  missing: string[];
  /** In the zip but not in the manifest (for example the certificate files) */
  extra: string[];
}

/** POST /api/simulator/tamper. Demo tool only. */
export interface TamperResponse {
  lot_id: UUID;
  lot_ref: string;
  trace_run_id?: UUID | null;
  previous_amount: Money;
  tampered_amount: Money;
  note: string;
}

// ------------------------------------------------------------------ lots, endpoints, assessments

export type LotStatus = 'ACTIVE' | 'SPLIT' | 'CONSUMED' | 'REVERSED' | 'RETRACTED';

export interface FundLot {
  id: UUID;
  lot_ref: string;
  origin_id: UUID;
  trace_run_id?: UUID | null;
  parent_lot_id?: UUID | null;
  current_account_id: UUID;
  current_account_pseudo_id?: string | null;
  current_account_bank?: string | null;
  attributed_amount: Money;
  remaining_amount: Money;
  status: LotStatus;
  source_transaction_id?: UUID | null;
  hop_count: number;
  created_at: ISODate;
  /** TRANSFER, RETAINED, HOP_LIMIT, CYCLE or SEED */
  lot_kind?: string | null;
  block_hash?: string | null;
  parent_hash?: string | null;
}

export type AssessmentCategory =
  | 'LIKELY_MULE'
  | 'LEGITIMATE_COUNTERPARTY'
  | 'UNRESOLVED'
  | 'MERCHANT'
  | 'SEED_ACCOUNT';

/** Explainable red-flag indicator (spec B4). */
export type IndicatorCode =
  | 'MM-PASS'
  | 'MM-FANIN'
  | 'MM-FANOUT'
  | 'MM-LAYER'
  | 'MM-CYCLE'
  | 'MM-DWELL'
  | 'MM-NEWACC'
  | 'MM-STRUCT'
  | 'MM-ROUND';

export interface RedFlagIndicator {
  code: IndicatorCode | string;
  label: string;
  source: string;
  evidence: string[];
  points?: number;
  family?: RiskFamily;
  observed?: string | number | null;
  threshold?: string | number | null;
  evidence_refs?: string[];
}

export type RiskFamily = 'flow' | 'behaviour' | 'linkage' | 'profile';
export type RiskPointsBand = 'Low' | 'Medium' | 'High' | 'Critical';

/** One scored rule hit behind risk_points. */
export interface RiskBreakdownItem {
  code: IndicatorCode | string;
  label: string;
  points: number;
  family: RiskFamily;
  observed?: string | number | null;
  threshold?: string | number | null;
  /** Transaction refs that support the hit */
  evidence_refs: string[];
}

export interface AccountAssessment {
  id: UUID;
  trace_run_id: UUID;
  account_id: UUID;
  account_pseudo_id?: string | null;
  bank_code?: string | null;
  bank_name?: string | null;
  account_type?: string | null;
  category: AssessmentCategory;
  /** 0 to 1 */
  confidence_score: number;
  behavioral_score: number;
  temporal_score: number;
  graph_score: number;
  fund_score: number;
  relationship_score: number;
  evidence?: Record<string, unknown> | null;
  attributed_amount: Money;
  /** 0 to 1 */
  attributed_fraction: number;
  /**
   * Plain codes today; indicator objects once spec B4 lands. Use indicatorList() from
   * components/ui to normalise both shapes.
   */
  patterns_detected?: Array<string | RedFlagIndicator> | null;
  /** Full indicator objects (code, label, source, evidence lines) for patterns_detected. */
  indicators?: RedFlagIndicator[] | null;
  /** Scored rule hits. Empty for merchant and seed accounts. */
  breakdown?: RiskBreakdownItem[];
  /** 0 to 100: sum of points, capped. */
  risk_points?: number;
  /** Critical needs at least two families. Low <25, Medium 25-49, High 50-74, Critical 75+. */
  band?: RiskPointsBand;
  rules_version?: string;
  created_at: ISODate;
}

export type EndpointCategory =
  | 'ATM_WITHDRAWAL'
  | 'MERCHANT_PAYMENT'
  | 'WALLET_TRANSFER'
  | 'EXTERNAL_BANK'
  | 'CROSS_BORDER'
  | 'RETAINED_BALANCE'
  | 'NO_FURTHER_RECORD';

export interface EndpointObservation {
  id: UUID;
  trace_run_id: UUID;
  lot_id: UUID;
  account_id: UUID;
  account_pseudo_id?: string | null;
  bank_name?: string | null;
  category: EndpointCategory;
  attributed_amount: Money;
  last_transaction_id?: UUID | null;
  last_transaction_ref?: string | null;
  reason: string;
  created_at: ISODate;
}

// ------------------------------------------------------------------ graph

export interface GraphNodeData {
  id: string;
  label: string;
  pseudo_id: string;
  account_id: UUID;
  bank_code: string;
  bank_name: string;
  account_type: string;
  current_balance: Money;
  assessment_category: AssessmentCategory;
  confidence_score: number;
  attributed_amount: Money;
  is_seed: boolean;
  is_endpoint: boolean;
  endpoint_type?: string | null;
}

export interface GraphEdgeData {
  id: string;
  source: string;
  target: string;
  transaction_id: UUID;
  transaction_ref: string;
  amount: Money;
  currency: string;
  timestamp: ISODate;
  status: string;
  channel: string;
  attributed_amount: Money;
  is_reversal: boolean;
}

/**
 * Raw reconciliation dict as embedded in GraphResponse.summary (reconcile_origin output). It has
 * terminal_offramps / retained_balance, which the ReconciliationSummary schema does not.
 */
export interface RawReconciliation {
  origin_ref?: string;
  origin_amount: MoneyLike;
  terminal_offramps: MoneyLike;
  retained_balance: MoneyLike;
  total_endpoints: MoneyLike;
  total_reversed: MoneyLike;
  unresolved_active: MoneyLike;
  total_accounted: MoneyLike;
  discrepancy: MoneyLike;
  is_balanced: boolean;
  details: ReconciliationDetail[];
}

export interface GraphResponse {
  nodes: GraphNodeData[];
  edges: GraphEdgeData[];
  summary: {
    trace_run_id: UUID;
    origin_ref: string;
    status: string;
    allocation_policy: AllocationPolicy;
    total_attributed: MoneyLike;
    discovered_accounts: number;
    endpoints_count: number;
    cycles_detected: number;
    merkle_root?: string | null;
    reconciliation: RawReconciliation;
    [key: string]: unknown;
  };
}

export interface ReconciliationDetail {
  category: EndpointCategory;
  /** Float in this payload */
  amount: MoneyLike;
  /** Raw account UUID, not a pseudonym. Do not display it. */
  account_id: UUID;
  reason: string;
}

/**
 * GET /api/cases/{id}/reconciliation and TraceRunDetail.reconciliation.
 * There is no terminal_offramps field here: off-ramps = total_endpoints - total_retained.
 * Use is_balanced (tolerates 0.01), never discrepancy === 0.
 */
export interface ReconciliationSummary {
  origin_amount: Money;
  total_allocated: Money;
  total_retained: Money;
  total_endpoints: Money;
  total_reversed: Money;
  total_residual: Money;
  is_balanced: boolean;
  discrepancy: Money;
  policy_used: AllocationPolicy;
  details: ReconciliationDetail[];
  /** Null on runs with no lot tree */
  buckets?: ReconciliationBuckets | null;
  /** True when the bucket sum equals the seed amount exactly */
  check_ok?: boolean | null;
  /** Seed amount minus bucket sum */
  difference?: Money | null;
}

export interface ReconciliationBuckets {
  residual: Money;
  cashed_out: Money;
  merchant: Money;
  crypto: Money;
  external_bank: Money;
  /** De minimis, hop limit and cycle leaves */
  dissipated: Money;
  /** Leaves with no stop reason */
  unattributed: Money;
}

// ------------------------------------------------------------------ identity and disclosures

export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export type DisclosableField =
  | 'real_name'
  | 'real_account_number'
  | 'bank_branch'
  | 'phone'
  | 'email'
  | 'address'
  | 'id_type'
  | 'id_number';

export interface IdentityRequest {
  id: UUID;
  case_id: UUID;
  account_id: UUID;
  account_pseudo_id?: string | null;
  requested_by: string;
  justification: string;
  status: RequestStatus;
  reviewed_by?: string | null;
  review_notes?: string | null;
  disclosed_fields?: DisclosableField[] | string[] | null;
  requested_at: ISODate;
  reviewed_at?: ISODate | null;
}

/** Approved identity fields, released only to the requesting investigator (audited). */
export interface IdentityDisclosure {
  request_id: UUID;
  account_pseudo_id?: string | null;
  viewer: string;
  fields: Record<string, string | null>;
}

// ------------------------------------------------------------------ screening (alerts)

/** One typology result from PatternDetector (pattern_details item). */
export interface ScreeningPatternDetail {
  pattern_id?: string;
  /** MM-PASS, MM-FANIN and so on */
  code?: IndicatorCode | string;
  name?: string;
  detected?: boolean;
  /** 0 to 1 */
  score?: number;
  /** Raw match rows (floats for money) */
  evidence?: Record<string, unknown>[];
  indicator?: RedFlagIndicator | null;
  /** True when the account type makes an innocent look-alike likely (merchant, current). */
  lookalike_risk?: boolean;
  description?: string;
  [key: string]: unknown;
}

/** GET /api/screening/candidates item. This endpoint sends floats for money. */
export interface ScreeningCandidate {
  account_id: UUID;
  pseudo_id: string;
  bank_code: string;
  bank_name: string;
  account_type: string;
  current_balance: number;
  behavioral_score: number;
  detected_patterns: string[];
  /** Indicator objects (code, label, source, evidence lines) of the detected typologies */
  indicators?: RedFlagIndicator[] | null;
  pattern_details: ScreeningPatternDetail[];
  potential_seeds: {
    id: UUID;
    transaction_ref: string;
    amount: number;
    timestamp: ISODate;
    sender_pseudo_id: string;
    receiver_pseudo_id: string;
    channel: string;
  }[];
}

export interface ScreeningResponse {
  total_screened_accounts: number;
  total_flagged_candidates: number;
  pattern_breakdown: Record<string, number>;
  /** Count per indicator code (MM-PASS and so on) */
  indicator_breakdown?: Record<string, number>;
  candidates: ScreeningCandidate[];
}

// ------------------------------------------------------------------ audit

export interface AuditEvent {
  id: UUID;
  actor: string;
  action: string;
  target_type?: string | null;
  target_id?: string | null;
  details?: Record<string, unknown> | null;
  /** SUCCESS or FAILED */
  result: string;
  reason?: string | null;
  timestamp: ISODate;
  ip_address?: string | null;
}

export interface AuditQuery {
  action?: string;
  actor?: string;
  limit?: number;
  offset?: number;
}

// ------------------------------------------------------------------ simulator

export interface SimulatorStatus {
  is_active: boolean;
  banks_count: number;
  accounts_count: number;
  transactions_count: number;
  /** Float */
  total_simulated_liquidity: number;
  status: string;
}

export interface SimulatorTransferRequest {
  sender_pseudo_id: string;
  receiver_pseudo_id: string;
  /** Sent as a decimal string to keep paise exact. */
  amount: Money;
  channel?: PaymentChannel | string;
  description?: string;
}

export interface SimulatorTransferResponse {
  status: string;
  transaction_ref: string;
  /** Floats */
  sender_balance_after: number;
  receiver_balance_after: number;
}

export interface SimulatorResetResponse {
  message: string;
  details: Record<string, unknown>;
}

// ------------------------------------------------------------------ reports (spec B4)

/** Account reference inside the report: pseudonym and bank. */
export interface ReportAccountRef {
  pseudo_id: string;
  bank_code?: string | null;
  bank_name?: string | null;
}

/** subject_accounts[].kyc: pseudonymous unless an approved request's requester asked for the report. */
export interface ReportKyc {
  status: 'PSEUDONYMOUS' | 'DISCLOSED' | string;
  fields?: Record<string, string | null> | null;
  request_ids?: UUID[];
  note?: string;
}

export interface ReportSubject {
  account_id?: UUID;
  pseudo_id: string;
  bank_code?: string | null;
  bank_name?: string | null;
  bank_participating?: boolean | null;
  account_type?: string | null;
  opened_on?: string | null;
  layer?: number | null;
  /** Assessment category: LIKELY_MULE, UNRESOLVED and so on */
  assessment: AssessmentCategory | string;
  risk?: AccountRisk | null;
  traced_received: Money;
  traced_forwarded: Money;
  traced_retained: Money;
  /** Indicator codes such as MM-PASS */
  indicators: string[];
  kyc: ReportKyc;
}

export interface ReportTransaction {
  transaction_ref: string;
  payment_reference?: string | null;
  timestamp?: ISODate | null;
  channel?: string | null;
  status?: string | null;
  from?: ReportAccountRef | null;
  to?: ReportAccountRef | null;
  from_pseudo_id?: string | null;
  to_pseudo_id?: string | null;
  cash_withdrawal?: boolean;
  currency?: string;
  amount: Money;
  traced_amount: Money;
  layer?: number | null;
  is_seed?: boolean;
}

export interface ReportRedFlag {
  code: IndicatorCode | string;
  label: string;
  source: string;
  accounts: string[];
  evidence: string[];
}

export interface ReportIntegrity {
  algorithm: string;
  hash_version?: number | string | null;
  merkle_root?: string | null;
  verified: boolean;
  checked_blocks: number;
  first_broken?: { lot_id?: UUID; lot_ref?: string; reason?: string } | null;
  verified_at?: ISODate | null;
}

/**
 * GET /api/cases/{id}/report?format=json (backend/app/services/str_report.py build_report).
 * Draft for review, not a filed report. Money values are decimal strings.
 */
export interface CaseReport {
  report_type: 'STR' | string;
  status: 'DRAFT' | string;
  /** "Draft for review, not a filed report" */
  label: string;
  format_basis?: string;
  generated_at?: ISODate;
  requested_by?: string | null;
  reporting_entity?: {
    name?: string;
    rentity_id?: string;
    fiu_registration?: string;
    entity_type?: string;
    principal_officer?: { name?: string; designation?: string };
    note?: string;
  };
  case: {
    case_ref: string;
    title: string;
    description?: string | null;
    status: CaseStatus | string;
    created_by: string;
    opened_at?: ISODate | null;
  };
  origin: {
    origin_ref: string;
    origin_amount: Money;
    currency?: string;
    seed_transaction?: {
      transaction_ref: string;
      payment_reference?: string | null;
      channel?: string | null;
      timestamp?: ISODate | null;
      from?: ReportAccountRef | null;
      to?: ReportAccountRef | null;
    } | null;
    complainant_account?: ReportAccountRef | null;
  };
  merkle_root?: string | null;
  trace: {
    run_id: UUID;
    allocation_policy: AllocationPolicy | string;
    max_hops?: number | null;
    window_start?: ISODate | null;
    window_end?: ISODate | null;
    min_amount?: Money;
    completed_at?: ISODate | null;
    total_attributed: Money;
    accounts_discovered?: number | null;
    endpoints?: number | null;
    cycles_detected?: number | null;
    reconciliation: {
      is_balanced: boolean;
      origin_amount: Money;
      total_accounted: Money;
      discrepancy: Money;
    };
    integrity?: ReportIntegrity | null;
  };
  subject_accounts: ReportSubject[];
  transactions: ReportTransaction[];
  transaction_summary?: { channel: string; count: number; total_amount: Money; traced_amount: Money }[];
  fund_flow?: unknown[];
  endpoints: { category: EndpointCategory | string; direct: Money; indirect: Money; total: Money; pct: string }[];
  red_flag_indicators: ReportRedFlag[];
  holds: HoldRecommendation[];
  grounds_of_suspicion: {
    suspicion_due_to: string[];
    narrative: string;
    caveat?: string;
  };
  method_statement?: MethodStatement | null;
  str_decision?: ReportStrDecision | null;
  identity_disclosure?: {
    mode: 'PSEUDONYMOUS' | 'PARTIAL_DISCLOSURE' | string;
    accounts_disclosed: string[];
    note?: string;
  };
}

export type ReportFormat = 'json' | 'goaml_xml';
