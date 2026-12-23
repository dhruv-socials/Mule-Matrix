"""Cases API router — central investigation case management & tracing endpoints."""

import asyncio
import logging
from typing import Annotated, Any, Dict, List, Optional
from uuid import UUID, uuid4
from fastapi import APIRouter, Depends, HTTPException, Query, status
from datetime import datetime, timezone

from sqlalchemy.orm import Session, lazyload

from app.database import get_db
from app.models.account import Account
from app.models.assessment import AccountAssessment
from app.models.bank import Bank
from app.models.case import Case, CaseStatus
from app.models.endpoint import EndpointObservation
from app.models.fund_lot import FundLot
from app.models.lineage_event import LineageEvent
from app.models.origin import Origin
from app.models.trace_run import AllocationPolicy, TraceRun, TraceStatus
from app.models.transaction import Transaction
from app.schemas.assessment import AccountAssessmentResponse
from app.schemas.case import CaseCreate, CaseResponse, CaseUpdate, StrDecisionUpdate, StrStatus
from app.schemas.endpoint import EndpointObservationResponse
from app.schemas.fund_lot import FundLotResponse, LineageEventResponse
from app.schemas.origin import OriginResponse
from app.schemas.trace import GraphResponse, ReconciliationSummary, TraceRequest, TraceRunResponse
from app.services.audit_service import AuditService
from app.services.pattern_detector import indicator_codes, indicator_objects
from app.services.provenance_engine import ProvenanceEngine, quantize_amount
from app.services.trace_engine import TraceEngine
from app.services.timeutil import add_working_days, as_utc, str_due_status
from app.ws.connection_manager import manager as ws_manager

router = APIRouter()


def _resolve_run(db: Session, case_id: UUID, run_id: Optional[UUID] = None) -> Optional[TraceRun]:
    """The run a case read is about: ?run_id= when given (must belong to the case), else
    the latest COMPLETED run. Failed runs keep no lots, so they never become "latest"."""
    if run_id is not None:
        run = (
            db.query(TraceRun)
            .options(lazyload("*"))
            .filter(TraceRun.id == run_id, TraceRun.case_id == case_id)
            .first()
        )
        if run is None:
            raise HTTPException(status_code=404, detail="Trace run not found for this case.")
        return run
    return (
        db.query(TraceRun)
        .options(lazyload("*"))
        .filter(TraceRun.case_id == case_id, TraceRun.status == TraceStatus.COMPLETED)
        .order_by(TraceRun.started_at.desc())
        .first()
    )


class _AccInfo:
    __slots__ = ("pseudo_id", "bank_code", "bank_name", "account_type")

    def __init__(self, pseudo_id, bank_code, bank_name, account_type):
        self.pseudo_id, self.bank_code, self.bank_name = pseudo_id, bank_code, bank_name
        self.account_type = account_type


def _account_info(db: Session, account_ids) -> Dict[UUID, _AccInfo]:
    """Pseudo id, bank and type per account in one column query (no relationship cascades)."""
    ids = {i for i in account_ids if i is not None}
    if not ids:
        return {}
    rows = (
        db.query(Account.id, Account.pseudo_id, Bank.code, Bank.name, Account.account_type)
        .outerjoin(Bank, Bank.id == Account.bank_id)
        .filter(Account.id.in_(ids))
        .all()
    )
    return {r[0]: _AccInfo(r[1], r[2], r[3], r[4]) for r in rows}


def _str_block(case: Case) -> StrStatus:
    formed = as_utc(case.suspicion_formed_at)
    due = add_working_days(formed, 7) if formed else None
    filed = as_utc(case.str_filed_at)
    return StrStatus(
        decision=case.str_decision or "PENDING",
        reason=case.str_decision_reason,
        suspicion_formed_at=formed,
        str_due_at=due,
        due_status=str_due_status(due, datetime.now(timezone.utc), filed),
        principal_officer=case.principal_officer,
        filed_at=filed,
        fiu_ack_ref=case.fiu_ack_ref,
    )


def _to_case_response(case: Case) -> CaseResponse:
    return CaseResponse(
        str_status=_str_block(case),
        id=case.id,
        case_ref=case.case_ref,
        title=case.title,
        description=case.description,
        status=case.status,
        created_by=case.created_by,
        created_at=case.created_at,
        updated_at=case.updated_at,
        origins=[
            OriginResponse(
                id=o.id,
                origin_ref=o.origin_ref,
                case_id=o.case_id,
                seed_transaction_id=o.seed_transaction_id,
                origin_amount=o.origin_amount,
                currency=o.currency,
                status=o.status,
                created_at=o.created_at,
                retracted_at=o.retracted_at,
                retraction_reason=o.retraction_reason,
            )
            for o in case.origins
        ],
        trace_count=len(case.trace_runs),
    )


@router.get("", response_model=List[CaseResponse])
def list_cases(
    status: Optional[CaseStatus] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
    db: Session = Depends(get_db),
):
    """List investigation cases."""
    query = db.query(Case)
    if status:
        query = query.filter(Case.status == status)
    cases = query.order_by(Case.created_at.desc()).offset(offset).limit(limit).all()
    return [_to_case_response(c) for c in cases]


@router.post("", response_model=CaseResponse, status_code=status.HTTP_201_CREATED)
def create_case(payload: CaseCreate, db: Session = Depends(get_db)):
    """Create a new case, optionally initializing origin from a seed transaction."""
    case_ref = f"CASE-{uuid4().hex[:8].upper()}"
    case = Case(
        case_ref=case_ref,
        title=payload.title,
        description=payload.description,
        status=CaseStatus.OPEN,
        created_by=payload.created_by,
    )
    db.add(case)
    db.flush()

    # Find seed transaction if specified
    seed_tx = None
    if payload.seed_transaction_id:
        seed_tx = db.query(Transaction).filter(Transaction.id == payload.seed_transaction_id).first()
    elif payload.seed_transaction_ref:
        seed_tx = db.query(Transaction).filter(Transaction.transaction_ref == payload.seed_transaction_ref).first()

    if seed_tx:
        origin = ProvenanceEngine.create_origin(
            db=db,
            case_id=case.id,
            seed_tx=seed_tx,
            origin_amount=payload.origin_amount or seed_tx.amount,
        )
        ProvenanceEngine.create_initial_lot(db, origin, seed_tx.receiver_account_id)

    db.commit()
    db.refresh(case)

    AuditService.log(
        db=db,
        actor=payload.created_by,
        action="CASE_CREATED",
        target_type="case",
        target_id=str(case.id),
        details={"case_ref": case.case_ref, "title": case.title},
    )
    return _to_case_response(case)


@router.get("/{identifier}", response_model=CaseResponse)
def get_case(identifier: str, db: Session = Depends(get_db)):
    """Get case details by ID or case_ref."""
    case = None
    try:
        case_uuid = UUID(identifier)
        case = db.query(Case).filter(Case.id == case_uuid).first()
    except ValueError:
        pass

    if not case:
        case = db.query(Case).filter(Case.case_ref == identifier).first()

    if not case:
        raise HTTPException(status_code=404, detail="Case not found.")

    return _to_case_response(case)


@router.patch("/{case_id}/str-decision", response_model=StrStatus)
def update_str_decision(case_id: UUID, payload: StrDecisionUpdate, db: Session = Depends(get_db)):
    """Record the STR file / do-not-file decision (PML Rules r.8) with an audit entry."""
    actor = payload.actor.strip()
    if not actor:
        raise HTTPException(status_code=422, detail="actor is required.")
    reason = (payload.reason or "").strip()
    if payload.decision == "NOT_FILE" and not reason:
        raise HTTPException(status_code=422, detail="A reason is required when deciding not to file.")
    case = db.query(Case).options(lazyload("*")).filter(Case.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found.")

    before = case.str_decision or "PENDING"
    case.str_decision = payload.decision
    case.str_decision_reason = reason or None
    if payload.suspicion_formed_at is not None:
        case.suspicion_formed_at = payload.suspicion_formed_at
    if payload.principal_officer is not None:
        case.principal_officer = payload.principal_officer
    if payload.filed_at is not None:
        case.str_filed_at = payload.filed_at
    if payload.fiu_ack_ref is not None:
        case.fiu_ack_ref = payload.fiu_ack_ref
    db.commit()
    db.refresh(case)

    AuditService.log(
        db=db,
        actor=actor,
        action="STR_DECISION_RECORDED",
        target_type="case",
        target_id=str(case.id),
        details={"from": before, "to": payload.decision, "case_ref": case.case_ref},
        reason=reason or None,
    )
    return _str_block(case)


@router.post("/{case_id}/trace", response_model=TraceRunResponse)
def run_case_trace(
    case_id: UUID,
    payload: TraceRequest,
    db: Session = Depends(get_db),
):
    """Execute a temporal trace on the case origin, broadcasting WS progress events."""
    case = db.query(Case).options(lazyload("*")).filter(Case.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found.")

    origin = db.query(Origin).options(lazyload("*")).filter(Origin.case_id == case.id).first()
    if not origin:
        raise HTTPException(status_code=400, detail="Case does not have an active origin configured.")

    room = str(case_id)

    # Broadcast TRACE_STARTED before execution
    ws_manager.broadcast_sync(room, {
        "type": "TRACE_STARTED",
        "payload": {
            "case_id": room,
            "case_ref": case.case_ref,
            "origin_ref": origin.origin_ref,
            "policy": payload.allocation_policy.value if hasattr(payload.allocation_policy, "value") else str(payload.allocation_policy),
            "direction": payload.direction.value if hasattr(payload.direction, "value") else str(payload.direction),
            "max_hops": payload.max_hops,
        },
    })

    trace_run = TraceEngine.execute_trace(
        db=db,
        case=case,
        origin=origin,
        policy=payload.allocation_policy,
        direction=payload.direction,
        max_hops=payload.max_hops,
        window_start=payload.window_start,
        window_end=payload.window_end,
        min_amount=payload.min_amount,
    )

    # After trace completes, fetch graph data and broadcast TRACE_COMPLETED
    try:
        graph = TraceEngine.get_graph_data(db, trace_run.id)
        ws_manager.broadcast_sync(room, {
            "type": "TRACE_COMPLETED",
            "payload": {
                "case_id": room,
                "trace_run_id": str(trace_run.id),
                "status": trace_run.status.value,
                "policy": trace_run.allocation_policy.value,
                "total_attributed": float(trace_run.total_attributed),
                "discovered_accounts": trace_run.total_accounts_discovered,
                "endpoints_count": trace_run.total_endpoints,
                "cycles_detected": trace_run.cycles_detected,
                "merkle_root": trace_run.merkle_root,
                "nodes": graph["nodes"],
                "edges": graph["edges"],
                "summary": graph["summary"],
            },
        })
    except Exception as exc:
        logging.getLogger(__name__).warning("WS TRACE_COMPLETED broadcast failed: %s", exc)

    return trace_run


@router.get("/{case_id}/graph", response_model=GraphResponse)
def get_case_graph(case_id: UUID, run_id: Optional[UUID] = None, db: Session = Depends(get_db)):
    """Node-link graph of a trace run (latest completed, or ?run_id=). Read only: it never
    starts a trace; 404 when the case has no run yet."""
    case = db.query(Case).options(lazyload("*")).filter(Case.id == case_id).first()
    if not case:
        raise HTTPException(status_code=404, detail="Case not found.")

    run = _resolve_run(db, case_id, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Case has no completed trace run yet.")
    return TraceEngine.get_graph_data(db, run.id)


@router.get("/{case_id}/lots", response_model=List[FundLotResponse])
def get_case_fund_lots(case_id: UUID, run_id: Optional[UUID] = None, db: Session = Depends(get_db)):
    """Provenance fund lots of a trace run (latest completed, or ?run_id=)."""
    latest_trace = _resolve_run(db, case_id, run_id)
    origin_q = db.query(Origin).options(lazyload("*"))
    if latest_trace is not None:
        origin = origin_q.filter(Origin.id == latest_trace.origin_id).first()
    else:
        origin = origin_q.filter(Origin.case_id == case_id).first()
    if not origin:
        return []

    # Lots of the run; before any completed run, the origin's untraced root lot.
    lots = (
        db.query(FundLot)
        .options(lazyload("*"))
        .filter(
            FundLot.origin_id == origin.id,
            FundLot.trace_run_id == (latest_trace.id if latest_trace else None),
        )
        .order_by(FundLot.hop_count, FundLot.created_at)
        .all()
    )
    info = _account_info(db, (lot.current_account_id for lot in lots))
    res = []
    for lot in lots:
        acc = info.get(lot.current_account_id)
        res.append(
            FundLotResponse(
                id=lot.id,
                lot_ref=lot.lot_ref,
                origin_id=lot.origin_id,
                parent_lot_id=lot.parent_lot_id,
                current_account_id=lot.current_account_id,
                current_account_pseudo_id=acc.pseudo_id if acc else None,
                current_account_bank=acc.bank_name if acc else None,
                attributed_amount=lot.attributed_amount,
                remaining_amount=lot.remaining_amount,
                status=lot.status,
                source_transaction_id=lot.source_transaction_id,
                hop_count=lot.hop_count,
                created_at=lot.created_at,
                lot_kind=lot.lot_kind,
                block_hash=lot.block_hash,
                parent_hash=lot.parent_hash,
            )
        )
    return res


@router.get("/{case_id}/endpoints", response_model=List[EndpointObservationResponse])
def get_case_endpoints(case_id: UUID, run_id: Optional[UUID] = None, db: Session = Depends(get_db)):
    """Get observed terminal endpoints."""
    latest_trace = _resolve_run(db, case_id, run_id)
    if not latest_trace:
        return []

    endpoints = (
        db.query(EndpointObservation)
        .options(lazyload("*"))
        .filter(EndpointObservation.trace_run_id == latest_trace.id)
        .all()
    )
    info = _account_info(db, (ep.account_id for ep in endpoints))
    tx_ids = {ep.last_transaction_id for ep in endpoints if ep.last_transaction_id}
    tx_refs = dict(
        db.query(Transaction.id, Transaction.transaction_ref).filter(Transaction.id.in_(tx_ids)).all()
    ) if tx_ids else {}
    res = []
    for ep in endpoints:
        acc = info.get(ep.account_id)
        res.append(
            EndpointObservationResponse(
                id=ep.id,
                trace_run_id=ep.trace_run_id,
                lot_id=ep.lot_id,
                account_id=ep.account_id,
                account_pseudo_id=acc.pseudo_id if acc else None,
                bank_name=acc.bank_name if acc else None,
                category=ep.category,
                attributed_amount=ep.attributed_amount,
                last_transaction_id=ep.last_transaction_id,
                last_transaction_ref=tx_refs.get(ep.last_transaction_id),
                reason=ep.reason,
                created_at=ep.created_at,
            )
        )
    return res


@router.get("/{case_id}/assessments", response_model=List[AccountAssessmentResponse])
def get_case_assessments(case_id: UUID, run_id: Optional[UUID] = None, db: Session = Depends(get_db)):
    """Get account assessments with evidence scores and pattern detections."""
    latest_trace = _resolve_run(db, case_id, run_id)
    if not latest_trace:
        return []

    assessments = (
        db.query(AccountAssessment)
        .options(lazyload("*"))
        .filter(AccountAssessment.trace_run_id == latest_trace.id)
        .all()
    )
    info = _account_info(db, (a.account_id for a in assessments))
    res = []
    for a in assessments:
        acc = info.get(a.account_id)
        res.append(
            AccountAssessmentResponse(
                id=a.id,
                trace_run_id=a.trace_run_id,
                account_id=a.account_id,
                account_pseudo_id=acc.pseudo_id if acc else None,
                bank_code=acc.bank_code if acc else None,
                bank_name=acc.bank_name if acc else None,
                account_type=acc.account_type.value if acc else None,
                category=a.category,
                confidence_score=a.confidence_score,
                behavioral_score=a.behavioral_score,
                temporal_score=a.temporal_score,
                graph_score=a.graph_score,
                fund_score=a.fund_score,
                relationship_score=a.relationship_score,
                evidence=a.evidence,
                attributed_amount=a.attributed_amount,
                attributed_fraction=a.attributed_fraction,
                patterns_detected=indicator_codes(a.patterns_detected),
                indicators=indicator_objects(a.patterns_detected),
                created_at=a.created_at,
            )
        )
    return res


@router.get("/{case_id}/reconciliation", response_model=ReconciliationSummary)
def get_case_reconciliation(case_id: UUID, run_id: Optional[UUID] = None, db: Session = Depends(get_db)):
    """Reconcile total origin amount against observed endpoints and balances."""
    latest_trace = _resolve_run(db, case_id, run_id)
    origin_q = db.query(Origin).options(lazyload("*"))
    if latest_trace is not None:
        origin = origin_q.filter(Origin.id == latest_trace.origin_id).first()
    else:
        origin = origin_q.filter(Origin.case_id == case_id).first()
    if not origin:
        raise HTTPException(status_code=404, detail="Case has no origin configured.")
    policy = latest_trace.allocation_policy if latest_trace else AllocationPolicy.FIFO

    recon = ProvenanceEngine.reconcile_origin(
        db, origin, trace_run_id=latest_trace.id if latest_trace else None
    )
    return ReconciliationSummary(
        origin_amount=recon["origin_amount"],
        total_allocated=recon["total_accounted"],
        total_retained=recon["retained_balance"],
        total_endpoints=recon["total_endpoints"],
        total_reversed=recon["total_reversed"],
        total_residual=recon["unresolved_active"],
        is_balanced=recon["is_balanced"],
        discrepancy=recon["discrepancy"],
        policy_used=policy,
        details=recon["details"],
    )
