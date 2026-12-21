"""Regression tests for trace re-runs, WebSocket broadcasting and the identity workflow."""

import asyncio
from decimal import Decimal

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.models.audit import AuditEvent
from app.models.case import Case
from app.models.endpoint import EndpointObservation
from app.models.fund_lot import FundLot
from app.models.identity import RequestStatus
from app.models.trace_run import AllocationPolicy
from app.routers.identity import (
    get_identity_disclosure,
    list_identity_requests,
    review_identity_request,
    submit_identity_request,
)
from app.schemas.identity import IdentityRequestCreate, IdentityReview
from app.services.provenance_engine import ProvenanceEngine
from app.services.trace_engine import TraceEngine
from app.ws.connection_manager import ConnectionManager


# ---------------------------------------------------------------- trace re-runs

def _endpoints(db: Session, trace_run_id):
    rows = db.query(EndpointObservation).filter_by(trace_run_id=trace_run_id).all()
    return sorted((e.category.value, e.attributed_amount) for e in rows)


def test_rerunning_a_trace_gives_the_same_result(db: Session):
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()
    origin = case.origins[0]

    first = TraceEngine.execute_trace(db, case, origin)
    second = TraceEngine.execute_trace(db, case, origin)

    assert _endpoints(db, first.id) == _endpoints(db, second.id)
    assert sum(amount for _, amount in _endpoints(db, second.id)) == Decimal("100000.00")


def test_each_run_has_its_own_lots_and_the_origin_root_is_untouched(db: Session):
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()
    origin = case.origins[0]
    run = TraceEngine.execute_trace(db, case, origin)

    untraced_root = (
        db.query(FundLot)
        .filter(FundLot.origin_id == origin.id, FundLot.trace_run_id.is_(None))
        .one()
    )
    assert untraced_root.remaining_amount == Decimal("100000.00")

    run_lots = db.query(FundLot).filter(FundLot.trace_run_id == run.id).all()
    assert len(run_lots) > 1
    assert all(lot.origin_id == origin.id for lot in run_lots)


def test_reconciliation_stays_balanced_across_policies(db: Session):
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()
    origin = case.origins[0]
    TraceEngine.execute_trace(db, case, origin, policy=AllocationPolicy.FIFO)
    latest = TraceEngine.execute_trace(db, case, origin, policy=AllocationPolicy.PROPORTIONAL)

    recon = ProvenanceEngine.reconcile_origin(db, origin)
    assert recon["is_balanced"], recon
    assert recon["total_accounted"] == Decimal("100000.00")

    graph = TraceEngine.get_graph_data(db, latest.id)
    assert graph["summary"]["reconciliation"]["is_balanced"]
    edge_ids = [e["id"] for e in graph["edges"]]
    assert len(edge_ids) == len(set(edge_ids))


# ---------------------------------------------------------------- WebSocket manager

class FakeSocket:
    def __init__(self):
        self.sent = []

    async def accept(self):
        pass

    async def send_json(self, data):
        self.sent.append(data)


def _connect(cm: ConnectionManager, room: str) -> FakeSocket:
    ws = FakeSocket()
    asyncio.run(cm.connect(ws, room))
    return ws


def test_global_broadcast_reaches_only_the_global_room():
    cm = ConnectionManager()
    global_ws = _connect(cm, "global")
    case_ws = _connect(cm, "case-1")

    asyncio.run(cm.broadcast_global({"type": "TRANSACTION_FIRED"}))

    assert [e["type"] for e in global_ws.sent] == ["TRANSACTION_FIRED"]
    assert case_ws.sent == []


def test_broadcast_encodes_decimals_and_keeps_the_socket():
    cm = ConnectionManager()
    ws = _connect(cm, "case-1")

    asyncio.run(cm.broadcast("case-1", {"type": "TRACE_COMPLETED", "payload": {"amount": Decimal("40000.00")}}))

    assert ws.sent == [{"type": "TRACE_COMPLETED", "payload": {"amount": 40000.0}}]
    assert cm.room_count("case-1") == 1


# ---------------------------------------------------------------- identity workflow

def _submit(db: Session, requested_by="lead_investigator"):
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()
    return submit_identity_request(
        payload=IdentityRequestCreate(
            case_id=case.id,
            account_pseudo_id="PSEUDO-MULE-01",
            requested_by=requested_by,
            justification="Freeze notice under complaint 2026/0417.",
        ),
        db=db,
    )


def _approve(db: Session, request_id, reviewer="compliance_officer", fields=("real_name",)):
    return review_identity_request(
        request_id=request_id,
        payload=IdentityReview(status=RequestStatus.APPROVED, reviewed_by=reviewer, disclosed_fields=list(fields)),
        db=db,
    )


def test_a_decision_cannot_be_reviewed_again(db: Session):
    req = _submit(db)
    review_identity_request(
        request_id=req.id,
        payload=IdentityReview(status=RequestStatus.REJECTED, reviewed_by="compliance_officer"),
        db=db,
    )
    with pytest.raises(HTTPException) as exc:
        _approve(db, req.id)
    assert exc.value.status_code == 409


def test_requester_cannot_approve_their_own_request(db: Session):
    req = _submit(db, requested_by="lead_investigator")
    with pytest.raises(HTTPException) as exc:
        _approve(db, req.id, reviewer="lead_investigator")
    assert exc.value.status_code == 403


def test_approval_must_name_valid_fields():
    with pytest.raises(ValidationError):
        IdentityReview(status=RequestStatus.APPROVED, reviewed_by="compliance_officer", disclosed_fields=[])
    with pytest.raises(ValidationError):
        IdentityReview(status=RequestStatus.APPROVED, reviewed_by="compliance_officer", disclosed_fields=["password"])
    with pytest.raises(ValidationError):
        IdentityReview(status=RequestStatus.PENDING, reviewed_by="compliance_officer")


def test_unknown_account_is_a_404(db: Session):
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()
    with pytest.raises(HTTPException) as exc:
        submit_identity_request(
            payload=IdentityRequestCreate(case_id=case.id, account_pseudo_id="NOPE", justification="x"),
            db=db,
        )
    assert exc.value.status_code == 404


def test_listing_requests_neither_leaks_identity_nor_writes_access_audits(db: Session):
    req = _approve(db, _submit(db).id)
    before = db.query(AuditEvent).filter(AuditEvent.action == "IDENTITY_DISCLOSURE_ACCESSED").count()

    for _ in range(3):
        listed = list_identity_requests(db=db)
    row = next(r for r in listed if r.id == req.id)
    assert not hasattr(row, "disclosed_data")
    assert row.disclosed_fields == ["real_name"]

    after = db.query(AuditEvent).filter(AuditEvent.action == "IDENTITY_DISCLOSURE_ACCESSED").count()
    assert after == before


def test_only_the_requester_can_view_the_disclosure(db: Session):
    req = _approve(db, _submit(db).id, fields=("real_name", "phone"))

    disclosure = get_identity_disclosure(request_id=req.id, viewer="lead_investigator", db=db)
    assert set(disclosure.fields) == {"real_name", "phone"}
    accessed = db.query(AuditEvent).filter(
        AuditEvent.action == "IDENTITY_DISCLOSURE_ACCESSED", AuditEvent.actor == "lead_investigator"
    ).count()
    assert accessed == 1

    with pytest.raises(HTTPException) as exc:
        get_identity_disclosure(request_id=req.id, viewer="someone_else", db=db)
    assert exc.value.status_code == 403
