"""Provenance API: trace runs, lot block trees, trails with Merkle proofs, verification,
exposure, layers, holds and policy comparison.

Mounted at /api. Every view of a run is assembled by services/provenance_view.RunView,
which loads the run's lots, transactions, accounts, endpoints and assessments in a fixed
number of queries and builds the tree in memory (no selectin cascades, no N+1).
"""

from decimal import Decimal
from typing import Dict, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, lazyload

from app.database import get_db
from app.models.case import Case
from app.models.endpoint import EndpointCategory, EndpointObservation
from app.models.origin import Origin
from app.models.trace_run import AllocationPolicy, TraceRun, TraceStatus
from app.models.transaction import Transaction
from app.schemas.provenance import (
    ExposureResponse,
    HoldRecommendation,
    Layer,
    TraceCompareRequest,
    TraceCompareResponse,
    TraceRunDetail,
    TraceRunSummary,
    TrailResponse,
    TreeResponse,
    VerifyRequest,
    VerifyResponse,
)
from app.schemas.trace import ReconciliationSummary
from app.services.audit_service import AuditService
from app.services.provenance_engine import InvariantViolationError, ProvenanceEngine, quantize_amount
from app.services.provenance_view import RunView, load_run
from app.services.trace_engine import TraceEngine

router = APIRouter()

ZERO = Decimal("0.00")


# ---------------------------------------------------------------- helpers

def run_summary(run: TraceRun) -> Dict:
    return {
        "id": run.id,
        "started_at": run.started_at,
        "completed_at": run.completed_at,
        "status": run.status,
        "allocation_policy": run.allocation_policy,
        "max_hops": run.max_hops,
        "window_start": run.window_start,
        "window_end": run.window_end,
        "min_amount": quantize_amount(run.min_amount if run.min_amount is not None else ZERO),
        "total_attributed": quantize_amount(run.total_attributed or ZERO),
        "merkle_root": run.merkle_root,
        "endpoints_count": run.total_endpoints or 0,
        "accounts_count": run.total_accounts_discovered or 0,
        "cycles_detected": run.cycles_detected or 0,
        "error_message": run.error_message,
    }


def reconciliation_summary(db: Session, origin: Origin, run: Optional[TraceRun]) -> ReconciliationSummary:
    """ReconciliationSummary for one run of an origin (or the untraced root with no run)."""
    recon = ProvenanceEngine.reconcile_origin(db, origin, trace_run_id=run.id if run else None)
    extra: Dict = {}
    if run is not None:
        view = RunView(db, run)
        if view.root is not None:
            extra = view.buckets()
    return ReconciliationSummary(
        **extra,
        origin_amount=recon["origin_amount"],
        total_allocated=recon["total_accounted"],
        total_retained=recon["retained_balance"],
        total_endpoints=recon["total_endpoints"],
        total_reversed=recon["total_reversed"],
        total_residual=recon["unresolved_active"],
        is_balanced=recon["is_balanced"],
        discrepancy=recon["discrepancy"],
        policy_used=run.allocation_policy if run else AllocationPolicy.FIFO,
        details=recon["details"],
    )


def _get_run(db: Session, run_id: UUID) -> TraceRun:
    run = load_run(db, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Trace run not found.")
    return run


def _view(db: Session, run_id: UUID) -> RunView:
    """RunView of a run that has a lot tree (completed runs; failed runs keep no lots)."""
    run = _get_run(db, run_id)
    view = RunView(db, run)
    if view.root is None:
        raise HTTPException(
            status_code=409,
            detail=f"Trace run is {run.status.value} and has no lot tree.",
        )
    return view


def _hashed_view(db: Session, run_id: UUID) -> RunView:
    view = _view(db, run_id)
    if not view.is_hashed():
        raise HTTPException(
            status_code=409,
            detail="Trace run predates hash-linked blocks; it has no block hashes or Merkle root to check.",
        )
    return view


def _get_case(db: Session, case_id: UUID) -> Case:
    case = db.query(Case).options(lazyload("*")).filter(Case.id == case_id).first()
    if case is None:
        raise HTTPException(status_code=404, detail="Case not found.")
    return case


# ---------------------------------------------------------------- runs

@router.get("/cases/{case_id}/trace-runs", response_model=List[TraceRunSummary])
def list_trace_runs(case_id: UUID, db: Session = Depends(get_db)):
    """Trace runs of a case, newest first."""
    _get_case(db, case_id)
    runs = (
        db.query(TraceRun)
        .options(lazyload("*"))
        .filter(TraceRun.case_id == case_id)
        .order_by(TraceRun.started_at.desc())
        .all()
    )
    return [run_summary(r) for r in runs]


@router.get("/trace-runs/{run_id}", response_model=TraceRunDetail)
def get_trace_run(run_id: UUID, db: Session = Depends(get_db)):
    """One run: summary, origin and reconciliation."""
    run = _get_run(db, run_id)
    origin = db.query(Origin).options(lazyload("*")).filter(Origin.id == run.origin_id).one()
    seed_ref = (
        db.query(Transaction.transaction_ref)
        .filter(Transaction.id == origin.seed_transaction_id)
        .scalar()
    )
    out = run_summary(run)
    out["origin"] = {
        "origin_ref": origin.origin_ref,
        "origin_amount": quantize_amount(origin.origin_amount),
        "seed_transaction_ref": seed_ref,
    }
    out["reconciliation"] = reconciliation_summary(db, origin, run)
    return out


@router.get("/trace-runs/{run_id}/tree", response_model=TreeResponse)
def get_trace_tree(run_id: UUID, db: Session = Depends(get_db)):
    """The run's lot blocks as a nested tree, children in Merkle leaf order."""
    view = _view(db, run_id)
    return {"run": run_summary(view.run), "root": view.tree()}


@router.get("/trace-runs/{run_id}/trail/{lot_id}", response_model=TrailResponse)
def get_trace_trail(run_id: UUID, lot_id: UUID, db: Session = Depends(get_db)):
    """Blocks from the root to one leaf, with the leaf's Merkle inclusion proof."""
    view = _hashed_view(db, run_id)
    leaf = view.by_id.get(lot_id)
    if leaf is None:
        raise HTTPException(status_code=404, detail="Lot not found in this trace run.")
    if not view.is_leaf(leaf):
        raise HTTPException(
            status_code=400,
            detail=f"Lot {leaf.lot_ref} is not a leaf block; a trail ends at an endpoint leaf.",
        )
    proof, index = view.proof_for(leaf)
    return {
        "run_id": view.run.id,
        "merkle_root": view.run.merkle_root,
        "blocks": [view.block(lot, with_children=False) for lot in view.path_to(leaf)],
        "proof": proof,
        "leaf_index": index,
    }


@router.post("/trace-runs/{run_id}/verify", response_model=VerifyResponse)
def verify_trace_run(
    run_id: UUID,
    payload: Optional[VerifyRequest] = None,
    db: Session = Depends(get_db),
):
    """Recompute block hashes and the Merkle root from stored rows (one trail or the whole run)."""
    payload = payload or VerifyRequest()
    view = _hashed_view(db, run_id)
    leaf = None
    if payload.lot_id is not None:
        leaf = view.by_id.get(payload.lot_id)
        if leaf is None:
            raise HTTPException(status_code=404, detail="Lot not found in this trace run.")
        if not view.is_leaf(leaf):
            raise HTTPException(
                status_code=400,
                detail=f"Lot {leaf.lot_ref} is not a leaf block; a trail ends at an endpoint leaf.",
            )
    result = view.verify(leaf)
    broken = result["first_broken"]
    AuditService.log(
        db=db,
        actor=payload.actor or "investigator",
        action="TRACE_VERIFIED",
        target_type="trace_run",
        target_id=str(view.run.id),
        details={
            "scope": result["scope"],
            "lot_id": str(leaf.id) if leaf is not None else None,
            "lot_ref": leaf.lot_ref if leaf is not None else None,
            "checked_blocks": result["checked_blocks"],
            "merkle_root": result["merkle"]["stored_root"],
            "recomputed_root": result["merkle"]["recomputed_root"],
            "first_broken": broken["lot_ref"] if broken else None,
        },
        result="SUCCESS" if result["verified"] else "FAILED",
        reason=broken["reason"] if broken else None,
    )
    return result


# ---------------------------------------------------------------- aggregates

@router.get("/trace-runs/{run_id}/exposure", response_model=ExposureResponse)
def get_trace_exposure(run_id: UUID, db: Session = Depends(get_db)):
    """Endpoint amounts by category, split into direct (hop <= 1) and indirect (hop >= 2)."""
    view = _view(db, run_id)
    return {"run_id": view.run.id, "origin_amount": view.origin_amount, "by_category": view.exposure()}


@router.get("/trace-runs/{run_id}/layers", response_model=List[Layer])
def get_trace_layers(run_id: UUID, db: Session = Depends(get_db)):
    """Accounts by layer (1 = seed receiver) with received, forwarded and retained amounts."""
    return _view(db, run_id).layers()


@router.get("/trace-runs/{run_id}/holds", response_model=List[HoldRecommendation])
def get_trace_holds(run_id: UUID, db: Session = Depends(get_db)):
    """Freezable recommendations: retained traced money, capped by the current balance."""
    return _view(db, run_id).holds()


# ---------------------------------------------------------------- policy comparison

@router.post("/cases/{case_id}/trace-compare", response_model=TraceCompareResponse)
def compare_trace_policies(
    case_id: UUID,
    payload: Optional[TraceCompareRequest] = None,
    db: Session = Depends(get_db),
):
    """Run one trace per allocation policy (default: all four) and compare where the money ends up."""
    payload = payload or TraceCompareRequest()
    case = _get_case(db, case_id)
    origin = db.query(Origin).options(lazyload("*")).filter(Origin.case_id == case.id).first()
    if origin is None:
        raise HTTPException(status_code=400, detail="Case does not have an active origin configured.")

    policies: List[AllocationPolicy] = []
    for p in payload.policies or list(AllocationPolicy):
        if p not in policies:
            policies.append(AllocationPolicy(p))

    run_ids: List[UUID] = []
    for policy in policies:
        try:
            run = TraceEngine.execute_trace(
                db=db,
                case=case,
                origin=origin,
                policy=policy,
                max_hops=payload.max_hops,
                window_start=payload.window_start,
                window_end=payload.window_end,
                min_amount=payload.min_amount,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"{policy.value} trace failed: {exc}")
        except InvariantViolationError as exc:
            raise HTTPException(status_code=500, detail=f"{policy.value} trace failed: {exc}")
        run_ids.append(run.id)

    rows = (
        db.query(EndpointObservation.trace_run_id, EndpointObservation.category, EndpointObservation.attributed_amount)
        .filter(EndpointObservation.trace_run_id.in_(run_ids))
        .all()
    )
    amounts: Dict[UUID, Dict[EndpointCategory, Decimal]] = {rid: {} for rid in run_ids}
    for rid, category, amount in rows:
        amounts[rid][category] = amounts[rid].get(category, ZERO) + Decimal(amount)
    present = {cat for per_run in amounts.values() for cat in per_run}
    categories = [cat for cat in EndpointCategory if cat in present]

    runs_by_id = {
        r.id: r
        for r in db.query(TraceRun).options(lazyload("*")).filter(TraceRun.id.in_(run_ids)).all()
    }
    out_runs = []
    rows_out = []
    floor = ceiling = ZERO
    for cat in categories:
        amts = {p.value: quantize_amount(amounts[rid].get(cat, ZERO)) for p, rid in zip(policies, run_ids)}
        lo = min(amts.values())
        hi = max(amts.values())
        rows_out.append({
            "category": cat.value,
            "amounts": amts,
            "min": lo,
            "max": hi,
            "spread": quantize_amount(hi - lo),
            "conservative_policy": next(p for p, v in amts.items() if v == lo),
            "sensitivity": str(((hi - lo) / hi).quantize(Decimal("0.0001"))) if hi > 0 else "0.0000",
        })
        floor += lo
        ceiling += hi
    for policy, rid in zip(policies, run_ids):
        per_run = amounts[rid]
        out_runs.append({
            "policy": policy,
            "run_id": rid,
            "merkle_root": runs_by_id[rid].merkle_root,
            "by_category": [
                {"category": cat.value, "amount": quantize_amount(per_run.get(cat, ZERO))}
                for cat in categories
            ],
            "total": quantize_amount(sum(per_run.values(), ZERO)),
        })

    AuditService.log(
        db=db,
        actor="investigator",
        action="TRACE_POLICIES_COMPARED",
        target_type="case",
        target_id=str(case_id),
        details={"runs": {r["policy"].value: str(r["run_id"]) for r in out_runs}},
    )
    return {
        "runs": out_runs,
        "categories": [cat.value for cat in categories],
        "rows": rows_out,
        "floor": quantize_amount(floor),
        "ceiling": quantize_amount(ceiling),
    }
