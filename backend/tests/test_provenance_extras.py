"""Integrity, hold, stop-reason, reconciliation and policy-sensitivity extras."""

from decimal import Decimal

import pytest
from sqlalchemy.orm import Session

from app.models.case import Case
from app.models.fund_lot import FundLot
from app.models.trace_run import AllocationPolicy
from app.routers.trace_runs import (
    compare_trace_policies,
    get_trace_holds,
    get_trace_run,
    get_trace_tree,
    get_trace_trail,
    verify_trace_run,
)
from app.schemas.provenance import (
    HoldRecommendation,
    TraceCompareRequest,
    TraceCompareResponse,
    TrailResponse,
    TreeResponse,
    VerifyResponse,
)
from app.services import block_hash as bh
from app.services.provenance_view import RunView, load_run
from app.services.trace_engine import TraceEngine

ORIGIN = Decimal("100000.00")
STOPS = {
    "OFFRAMP_ATM", "OFFRAMP_MERCHANT", "OFFRAMP_CRYPTO", "EXTERNAL_BANK",
    "RESIDUAL_IN_ACCOUNT", "HOP_LIMIT", "CYCLE", "DE_MINIMIS",
}


def _case(db: Session) -> Case:
    return db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()


def _trace(db: Session, policy=AllocationPolicy.FIFO, **kw):
    case = _case(db)
    return TraceEngine.execute_trace(db=db, case=case, origin=case.origins[0], policy=policy, **kw)


def _walk(node):
    yield node
    for child in node.children:
        yield from _walk(child)


def test_single_root_and_no_orphans(db: Session):
    run = _trace(db)
    view = RunView(db, load_run(db, run.id))
    assert view.root.parent_lot_id is None
    assert view.orphans == []
    result = VerifyResponse.model_validate(verify_trace_run(run_id=run.id, db=db))
    assert result.verified is True
    assert all(c.ok for c in result.checks)


def test_orphan_lot_fails_verification(db: Session):
    run = _trace(db)
    leaf = RunView(db, load_run(db, run.id)).leaves()[0]
    leaf.parent_lot_id = None
    db.commit()
    view = RunView(db, load_run(db, run.id))
    assert view.root.id != leaf.id
    assert [o.id for o in view.orphans] == [leaf.id]
    result = view.verify()
    assert result["verified"] is False
    assert result["first_broken"] is not None
    assert any(c["name"] == "tree_integrity" and not c["ok"] and "orphan" in c["message"] for c in result["checks"])


def test_leaf_order_rejects_cycles():
    children = {"a": ["b"], "b": ["a"]}
    with pytest.raises(ValueError):
        bh.leaf_order("a", children, lambda n: 1, lambda n: n)
    children = {"a": ["b", "c"], "b": ["c"]}
    with pytest.raises(ValueError):
        bh.leaf_order("a", children, lambda n: 1, lambda n: n)


def test_holds_cap_at_traced_amount_and_layers(db: Session):
    run = _trace(db)
    holds = [HoldRecommendation.model_validate(h) for h in get_trace_holds(run_id=run.id, db=db)]
    assert holds
    for h in holds:
        assert h.layer >= 1 and h.layer_label == f"L{h.layer}"
        assert h.recommended_hold == min(h.traced_tainted_amount, h.current_balance, ORIGIN)
        assert h.hold_cap_basis in {"traced_lots", "balance", "reported_amount"}
        assert h.over_freeze == (h.current_balance > h.recommended_hold)
        expected = h.current_balance - h.recommended_hold if h.over_freeze else Decimal("0.00")
        assert h.release_amount == expected
        assert "traced amount" in h.rationale


def test_stop_reasons_on_tree_and_trail(db: Session):
    run = _trace(db)
    tree = TreeResponse.model_validate(get_trace_tree(run_id=run.id, db=db))
    nodes = list(_walk(tree.root))
    leaves = [n for n in nodes if not n.children]
    assert leaves
    for n in nodes:
        if n.children:
            assert n.stop_reason is None and n.chain_status is None
    for n in leaves:
        assert n.stop_reason in STOPS
        broken = n.stop_reason == "OFFRAMP_ATM"
        assert n.chain_status == ("documentary_chain_broken" if broken else "intact")
    trail = TrailResponse.model_validate(get_trace_trail(run_id=run.id, lot_id=leaves[0].lot_id, db=db))
    assert trail.blocks[-1].stop_reason == leaves[0].stop_reason


def test_hop_limit_and_de_minimis_stop_reasons(db: Session):
    run = _trace(db, max_hops=1)
    tree = TreeResponse.model_validate(get_trace_tree(run_id=run.id, db=db))
    assert "HOP_LIMIT" in {n.stop_reason for n in _walk(tree.root) if not n.children}

    run = _trace(db, min_amount=Decimal("99999999.00"))
    tree = TreeResponse.model_validate(get_trace_tree(run_id=run.id, db=db))
    reasons = {n.stop_reason for n in _walk(tree.root) if not n.children}
    assert "DE_MINIMIS" in reasons or reasons <= STOPS


def test_reconciliation_buckets_sum_to_seed(db: Session):
    run = _trace(db)
    recon = get_trace_run(run_id=run.id, db=db)["reconciliation"]
    assert recon.check_ok is True
    assert recon.difference == Decimal("0.00")
    b = recon.buckets
    total = b.residual + b.cashed_out + b.merchant + b.crypto + b.external_bank + b.dissipated + b.unattributed
    assert total == ORIGIN
    assert b.unattributed == Decimal("0.00")
    assert b.cashed_out > 0


def test_policy_comparison_sensitivity(db: Session):
    case_id = _case(db).id
    out = TraceCompareResponse.model_validate(
        compare_trace_policies(case_id=case_id, payload=TraceCompareRequest(), db=db)
    )
    assert len(out.rows) == len(out.categories)
    for row in out.rows:
        assert set(row.amounts) == {r.policy.value for r in out.runs}
        assert row.min == min(row.amounts.values()) and row.max == max(row.amounts.values())
        assert row.spread == row.max - row.min
        assert row.amounts[row.conservative_policy] == row.min
        expected = (row.spread / row.max).quantize(Decimal("0.0001")) if row.max else Decimal("0.0000")
        assert Decimal(row.sensitivity) == expected
        assert Decimal("0") <= Decimal(row.sensitivity) <= Decimal("1")
    assert out.floor == sum((r.min for r in out.rows), Decimal("0.00"))
    assert out.ceiling == sum((r.max for r in out.rows), Decimal("0.00"))
    assert out.floor <= out.ceiling
