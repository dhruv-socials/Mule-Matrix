"""Tests for temporal trace engine, cycles, and endpoint classification."""

from decimal import Decimal
import pytest
from sqlalchemy.orm import Session

from app.models.case import Case
from app.models.endpoint import EndpointCategory
from app.models.trace_run import AllocationPolicy, TraceStatus
from app.services.provenance_engine import ProvenanceEngine
from app.services.trace_engine import TraceEngine


def _endpoint_rows(trace_run):
    return sorted(
        ((ep.category.value, ep.account.pseudo_id, ep.attributed_amount) for ep in trace_run.endpoints),
        key=lambda r: (r[0], r[1], r[2]),
    )


def test_full_trace_execution(db: Session):
    """LIFO on the demo case reproduces the textbook mule trail (ground truth path)."""
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()
    origin = case.origins[0]

    trace_run = TraceEngine.execute_trace(
        db=db,
        case=case,
        origin=origin,
        policy=AllocationPolicy.LIFO,
    )

    assert trace_run.status == TraceStatus.COMPLETED
    assert trace_run.total_endpoints == 4
    assert trace_run.total_accounts_discovered >= 5

    # Check observed endpoints
    endpoint_categories = {ep.category for ep in trace_run.endpoints}
    assert EndpointCategory.ATM_WITHDRAWAL in endpoint_categories
    assert EndpointCategory.MERCHANT_PAYMENT in endpoint_categories
    assert EndpointCategory.EXTERNAL_BANK in endpoint_categories
    assert EndpointCategory.RETAINED_BALANCE in endpoint_categories

    # Verify 100% amount reconciliation
    recon = ProvenanceEngine.reconcile_origin(db, origin)
    assert recon["is_balanced"] is True
    assert recon["discrepancy"] == Decimal("0.00")
    assert recon["total_accounted"] == Decimal("100000.00")
    assert recon["terminal_offramps"] == Decimal("95000.00")
    assert recon["retained_balance"] == Decimal("5000.00")


def test_fifo_spends_older_clean_money_first(db: Session):
    """True FIFO: MULE-01 held 12,000 of older clean money (its derived opening balance,
    needed to fund TX-REV-ORIG), so the first split carries 12,000 clean and the
    12,000 debit at 09:50 carries the last of the reported money."""
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()
    run = TraceEngine.execute_trace(db=db, case=case, origin=case.origins[0], policy=AllocationPolicy.FIFO)

    assert _endpoint_rows(run) == [
        ("ATM_WITHDRAWAL", "PSEUDO-MULE-03", Decimal("28000.00")),
        ("EXTERNAL_BANK", "PSEUDO-EXT-01", Decimal("20000.00")),
        ("MERCHANT_PAYMENT", "PSEUDO-MERCH-01", Decimal("35000.00")),
        ("RETAINED_BALANCE", "PSEUDO-MULE-02", Decimal("5000.00")),
        ("RETAINED_BALANCE", "PSEUDO-REV-01", Decimal("12000.00")),
    ]
    assert run.total_attributed == Decimal("100000.00")


def test_cycles_detected_safely(db: Session):
    """Cycles count only on the traced path: the CYC-A/B/C ring elsewhere in the
    database is not part of this trail, so the demo trace reports none."""
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()
    origin = case.origins[0]

    trace_run = TraceEngine.execute_trace(db=db, case=case, origin=origin)
    assert trace_run.status == TraceStatus.COMPLETED
    assert trace_run.cycles_detected == 0
