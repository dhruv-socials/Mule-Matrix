"""Provenance API schemas: trace runs, lot block trees, trails, verification, exposure.

Amounts are Decimal (quantized to 0.01) and cross the API as decimal strings.
"""

from datetime import datetime
from decimal import Decimal
from typing import Dict, List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field

from app.models.trace_run import AllocationPolicy, TraceStatus
from app.schemas.trace import ReconciliationSummary


class TraceRunSummary(BaseModel):
    id: UUID
    started_at: datetime
    completed_at: Optional[datetime] = None
    status: TraceStatus
    allocation_policy: AllocationPolicy
    max_hops: int
    window_start: Optional[datetime] = None
    window_end: Optional[datetime] = None
    min_amount: Decimal
    total_attributed: Decimal
    merkle_root: Optional[str] = None
    endpoints_count: int
    accounts_count: int
    cycles_detected: int = 0
    error_message: Optional[str] = None


class RunOrigin(BaseModel):
    origin_ref: str
    origin_amount: Decimal
    seed_transaction_ref: Optional[str] = None


class TraceRunDetail(TraceRunSummary):
    origin: RunOrigin
    reconciliation: ReconciliationSummary


class AccountRisk(BaseModel):
    score: int = Field(ge=0, le=100)
    band: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]


class BlockEndpoint(BaseModel):
    category: str
    reason: str
    freezable_amount: Decimal


class BlockBase(BaseModel):
    lot_id: UUID
    lot_ref: str
    parent_lot_id: Optional[UUID] = None
    hop: int
    kind: Literal["ROOT", "TRANSFER", "ENDPOINT"]
    transfer_ref: Optional[str] = None
    channel: Optional[str] = None
    from_pseudo_id: Optional[str] = None
    from_bank_code: Optional[str] = None
    account_pseudo_id: Optional[str] = None
    account_bank_code: Optional[str] = None
    account_risk: Optional[AccountRisk] = None
    amount: Decimal
    pct_of_origin: str
    timestamp: Optional[datetime] = None
    dwell_seconds: Optional[int] = None
    block_hash: Optional[str] = None
    parent_hash: Optional[str] = None
    endpoint: Optional[BlockEndpoint] = None
    stop_reason: Optional[
        Literal[
            "OFFRAMP_ATM", "OFFRAMP_MERCHANT", "OFFRAMP_CRYPTO", "EXTERNAL_BANK",
            "RESIDUAL_IN_ACCOUNT", "HOP_LIMIT", "CYCLE", "DE_MINIMIS",
        ]
    ] = None
    chain_status: Optional[Literal["intact", "documentary_chain_broken"]] = None


class Block(BlockBase):
    children: List["Block"] = Field(default_factory=list)


Block.model_rebuild()


class TreeResponse(BaseModel):
    run: TraceRunSummary
    root: Block


class ProofStep(BaseModel):
    hash: str
    position: Literal["L", "R"]


class TrailResponse(BaseModel):
    run_id: UUID
    merkle_root: Optional[str] = None
    blocks: List[BlockBase]
    proof: List[ProofStep]
    leaf_index: int


class VerifyRequest(BaseModel):
    lot_id: Optional[UUID] = None
    actor: Optional[str] = None


class VerifyLink(BaseModel):
    lot_id: UUID
    lot_ref: str
    stored_hash: Optional[str] = None
    recomputed_hash: Optional[str] = None
    hash_ok: bool
    parent_ok: bool


class VerifyMerkle(BaseModel):
    stored_root: Optional[str] = None
    recomputed_root: Optional[str] = None
    included: Optional[bool] = None


class BrokenBlock(BaseModel):
    lot_id: UUID
    lot_ref: str
    reason: str


class VerifyCheck(BaseModel):
    name: str
    ok: bool
    message: str


class VerifyResponse(BaseModel):
    checks: List[VerifyCheck] = Field(default_factory=list)
    run_id: UUID
    scope: Literal["trail", "run"]
    verified: bool
    checked_blocks: int
    links: List[VerifyLink]
    merkle: VerifyMerkle
    first_broken: Optional[BrokenBlock] = None
    verified_at: datetime


class ExposureRow(BaseModel):
    category: str
    direct: Decimal
    indirect: Decimal
    total: Decimal
    pct: str


class ExposureResponse(BaseModel):
    run_id: UUID
    origin_amount: Decimal
    by_category: List[ExposureRow]


class LayerAccount(BaseModel):
    pseudo_id: str
    bank_code: Optional[str] = None
    received: Decimal
    forwarded: Decimal
    retained: Decimal


class Layer(BaseModel):
    layer: int
    accounts: List[LayerAccount]
    total_received: Decimal


class HoldRecommendation(BaseModel):
    pseudo_id: str
    bank_code: Optional[str] = None
    amount_to_hold: Decimal
    basis: Literal["RETAINED_BALANCE"] = "RETAINED_BALANCE"
    current_balance: Decimal
    layer: Optional[int] = None
    layer_label: Optional[str] = None
    traced_tainted_amount: Optional[Decimal] = None
    recommended_hold: Optional[Decimal] = None
    hold_cap_basis: Optional[Literal["traced_lots", "balance", "reported_amount"]] = None
    over_freeze: Optional[bool] = None
    release_amount: Optional[Decimal] = None
    rationale: Optional[str] = None


class TraceCompareRequest(BaseModel):
    policies: Optional[List[AllocationPolicy]] = None
    max_hops: int = Field(default=10, ge=0)
    window_start: Optional[datetime] = None
    window_end: Optional[datetime] = None
    min_amount: Decimal = Field(default=Decimal("0.00"), ge=0)


class CategoryAmount(BaseModel):
    category: str
    amount: Decimal


class CompareRun(BaseModel):
    policy: AllocationPolicy
    run_id: UUID
    merkle_root: Optional[str] = None
    by_category: List[CategoryAmount]
    total: Decimal


class CategoryComparison(BaseModel):
    category: str
    amounts: Dict[str, Decimal]
    min: Decimal
    max: Decimal
    spread: Decimal
    conservative_policy: str
    sensitivity: str


class TraceCompareResponse(BaseModel):
    runs: List[CompareRun]
    categories: List[str]
    rows: List[CategoryComparison] = Field(default_factory=list)
    floor: Optional[Decimal] = None
    ceiling: Optional[Decimal] = None


class TamperRequest(BaseModel):
    lot_id: UUID


class TamperResponse(BaseModel):
    lot_id: UUID
    lot_ref: str
    trace_run_id: Optional[UUID] = None
    previous_amount: Decimal
    tampered_amount: Decimal
    note: str
