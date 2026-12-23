"""Endpoint tests for the provenance API (routers/trace_runs.py), the ?run_id= case reads,
the read-only GET /graph and the simulator tamper tool."""

import uuid
from decimal import Decimal

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.main import app
from app.models.audit import AuditEvent
from app.models.case import Case
from app.models.fund_lot import FundLot
from app.models.trace_run import AllocationPolicy, TraceRun, TraceStatus
from app.routers.cases import (
    get_case_assessments,
    get_case_endpoints,
    get_case_fund_lots,
    get_case_graph,
    get_case_reconciliation,
)
from app.routers.simulator import simulate_tamper
from app.routers.trace_runs import (
    compare_trace_policies,
    get_trace_exposure,
    get_trace_holds,
    get_trace_layers,
    get_trace_run,
    get_trace_trail,
    get_trace_tree,
    list_trace_runs,
    verify_trace_run,
)
from app.schemas.provenance import (
    ExposureResponse,
    HoldRecommendation,
    Layer,
    TamperRequest,
    TraceCompareRequest,
    TraceCompareResponse,
    TraceRunDetail,
    TraceRunSummary,
    TrailResponse,
    TreeResponse,
    VerifyRequest,
    VerifyResponse,
)
from app.services import block_hash as bh
from app.services import lot_chain
from app.services.provenance_engine import ProvenanceEngine
from app.services.trace_engine import TraceEngine
from tests.conftest import TestSessionLocal, test_engine

ORIGIN = Decimal("100000.00")


def _case(db: Session) -> Case:
    return db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()


def _trace(db: Session, policy=AllocationPolicy.FIFO, **kw) -> TraceRun:
    case = _case(db)
    return TraceEngine.execute_trace(db=db, case=case, origin=case.origins[0], policy=policy, **kw)


def _walk(node):
    yield node
    for child in node.children:
        yield from _walk(child)


def _leaves(node):
    return [n for n in _walk(node) if not n.children]


def _audit(db: Session, action: str):
    db.expire_all()
    return db.query(AuditEvent).filter(AuditEvent.action == action).order_by(AuditEvent.timestamp).all()


# ---------------------------------------------------------------- runs list and detail

def test_list_trace_runs_newest_first_with_counts(db: Session):
    case_id = _case(db).id
    first = _trace(db, AllocationPolicy.FIFO)
    second = _trace(db, AllocationPolicy.LIFO, min_amount=Decimal("10.00"))
    with pytest.raises(ValueError):
        _trace(db, AllocationPolicy.LIBR, max_hops=-1)

    runs = [TraceRunSummary.model_validate(r) for r in list_trace_runs(case_id=case_id, db=db)]
    assert len(runs) == 3
    assert runs[0].status == TraceStatus.FAILED and runs[0].allocation_policy == AllocationPolicy.LIBR
    assert [r.id for r in runs[1:]] == [second.id, first.id]
    lifo = runs[1]
    assert lifo.min_amount == Decimal("10.00")
    assert lifo.total_attributed == ORIGIN
    assert lifo.merkle_root == second.merkle_root and len(lifo.merkle_root) == 64
    assert lifo.endpoints_count == second.total_endpoints == 4
    assert lifo.accounts_count == second.total_accounts_discovered

    with pytest.raises(HTTPException) as exc:
        list_trace_runs(case_id=uuid.uuid4(), db=db)
    assert exc.value.status_code == 404


def test_trace_run_detail_has_origin_and_balanced_reconciliation(db: Session):
    run = _trace(db, AllocationPolicy.PROPORTIONAL)
    detail = TraceRunDetail.model_validate(get_trace_run(run_id=run.id, db=db))
    assert detail.id == run.id
    assert detail.origin.origin_amount == ORIGIN
    assert detail.origin.seed_transaction_ref == "TX-SEED-001"
    assert detail.reconciliation.is_balanced is True
    assert detail.reconciliation.total_allocated == ORIGIN
    assert detail.reconciliation.policy_used == AllocationPolicy.PROPORTIONAL

    with pytest.raises(HTTPException) as exc:
        get_trace_run(run_id=uuid.uuid4(), db=db)
    assert exc.value.status_code == 404


# ---------------------------------------------------------------- tree

def test_tree_blocks_are_complete_and_in_merkle_order(db: Session):
    run = _trace(db, AllocationPolicy.FIFO)
    tree = TreeResponse.model_validate(get_trace_tree(run_id=run.id, db=db))
    root = tree.root

    assert tree.run.id == run.id
    assert root.kind == "ROOT"
    assert root.transfer_ref == "TX-SEED-001"
    assert root.account_pseudo_id == "PSEUDO-MULE-01"
    assert root.amount == ORIGIN and root.pct_of_origin == "100.00"
    assert root.parent_lot_id is None and root.hop == 0
    assert root.account_risk is not None and 0 <= root.account_risk.score <= 100

    blocks = list(_walk(root))
    assert len(blocks) == db.query(FundLot).filter(FundLot.trace_run_id == run.id).count()
    for node in blocks:
        assert node.block_hash and len(node.block_hash) == 64
        kids = node.children
        assert [(-k.amount, k.lot_ref) for k in kids] == sorted((-k.amount, k.lot_ref) for k in kids)
        if kids:
            assert sum((k.amount for k in kids), Decimal("0.00")) == node.amount
            assert all(k.parent_hash == node.block_hash and k.parent_lot_id == node.lot_id for k in kids)

    leaves = _leaves(root)
    assert all(leaf.kind == "ENDPOINT" and leaf.endpoint is not None for leaf in leaves)
    assert sum((leaf.amount for leaf in leaves), Decimal("0.00")) == run.total_attributed == ORIGIN
    # Tree leaf order is the Merkle leaf order.
    stored = lot_chain.leaf_lots_in_order(lot_chain.run_lots(db, run.id))
    assert [leaf.lot_id for leaf in leaves] == [lot.id for lot in stored]
    assert bh.merkle_root([leaf.block_hash for leaf in leaves]) == run.merkle_root

    # Transfers carry their transaction, channel and dwell time; retained leaves do not move.
    atm = next(n for n in blocks if n.transfer_ref == "TX-ATM-01")
    assert atm.endpoint.category == "ATM_WITHDRAWAL" and atm.channel == "ATM"
    assert atm.dwell_seconds is not None and atm.dwell_seconds >= 0
    retained = [n for n in leaves if n.transfer_ref == "RETAINED"]
    assert retained and all(n.from_pseudo_id is None and n.dwell_seconds is None for n in retained)
    assert {n.endpoint.freezable_amount for n in retained} == {Decimal("5000.00"), Decimal("12000.00")}


def test_tree_query_count_does_not_grow_with_the_tree(db: Session):
    """The tree is assembled from a fixed number of queries (no N+1, no selectin cascades)."""
    run_id = _trace(db, AllocationPolicy.FIFO).id  # read before counting: it refreshes the run
    statements = []

    def count(conn, cursor, statement, *args):
        statements.append(statement)

    fresh = TestSessionLocal()  # a request's session: empty identity map
    event.listen(test_engine, "before_cursor_execute", count)
    try:
        get_trace_tree(run_id=run_id, db=fresh)
    finally:
        event.remove(test_engine, "before_cursor_execute", count)
        fresh.close()
    lots = db.query(FundLot).filter(FundLot.trace_run_id == run_id).count()
    assert lots >= 9
    assert len(statements) <= 8, statements


def test_tree_of_a_failed_run_is_409(db: Session):
    with pytest.raises(ValueError):
        _trace(db, max_hops=-1)
    failed = db.query(TraceRun).filter(TraceRun.status == TraceStatus.FAILED).one()
    with pytest.raises(HTTPException) as exc:
        get_trace_tree(run_id=failed.id, db=db)
    assert exc.value.status_code == 409


# ---------------------------------------------------------------- trail

def test_trail_proof_verifies_against_merkle_root_for_every_leaf(db: Session):
    run = _trace(db, AllocationPolicy.LIFO)
    root = TreeResponse.model_validate(get_trace_tree(run_id=run.id, db=db)).root
    leaves = _leaves(root)
    for index, leaf in enumerate(leaves):
        trail = TrailResponse.model_validate(get_trace_trail(run_id=run.id, lot_id=leaf.lot_id, db=db))
        assert trail.run_id == run.id and trail.merkle_root == run.merkle_root
        assert trail.leaf_index == index
        assert trail.blocks[0].kind == "ROOT" and trail.blocks[-1].lot_id == leaf.lot_id
        for parent, child in zip(trail.blocks, trail.blocks[1:]):
            assert child.parent_lot_id == parent.lot_id
            assert child.parent_hash == parent.block_hash
        proof = [step.model_dump() for step in trail.proof]
        assert bh.verify_proof(leaf.block_hash, proof, run.merkle_root)
        assert not bh.verify_proof(root.block_hash, proof, run.merkle_root)


def test_trail_for_non_leaf_is_400_and_unknown_lot_404(db: Session):
    run = _trace(db)
    root = TreeResponse.model_validate(get_trace_tree(run_id=run.id, db=db)).root
    with pytest.raises(HTTPException) as exc:
        get_trace_trail(run_id=run.id, lot_id=root.lot_id, db=db)
    assert exc.value.status_code == 400
    with pytest.raises(HTTPException) as exc:
        get_trace_trail(run_id=run.id, lot_id=uuid.uuid4(), db=db)
    assert exc.value.status_code == 404


# ---------------------------------------------------------------- verify and tamper

def test_verify_passes_on_a_fresh_run_and_is_audited(db: Session):
    run = _trace(db, AllocationPolicy.LIBR)
    lots = db.query(FundLot).filter(FundLot.trace_run_id == run.id).count()

    result = VerifyResponse.model_validate(
        verify_trace_run(run_id=run.id, payload=VerifyRequest(actor="auditor_1"), db=db)
    )
    assert result.verified is True and result.scope == "run"
    assert result.first_broken is None
    assert result.checked_blocks == lots == len(result.links)
    assert all(link.hash_ok and link.parent_ok for link in result.links)
    assert result.merkle.stored_root == result.merkle.recomputed_root == run.merkle_root
    assert result.merkle.included is None

    events = _audit(db, "TRACE_VERIFIED")
    assert len(events) == 1
    assert events[0].result == "SUCCESS" and events[0].actor == "auditor_1"
    assert events[0].details["merkle_root"] == run.merkle_root

    # Trail scope: the root-to-leaf chain plus inclusion in the root.
    leaf = _leaves(TreeResponse.model_validate(get_trace_tree(run_id=run.id, db=db)).root)[-1]
    trail = VerifyResponse.model_validate(
        verify_trace_run(run_id=run.id, payload=VerifyRequest(lot_id=leaf.lot_id), db=db)
    )
    assert trail.verified is True and trail.scope == "trail" and trail.merkle.included is True
    trail_blocks = get_trace_trail(run_id=run.id, lot_id=leaf.lot_id, db=db)["blocks"]
    assert trail.checked_blocks == len(trail.links) == len(trail_blocks) >= 2
    assert [link.lot_id for link in trail.links] == [b["lot_id"] for b in trail_blocks]


def test_verify_fails_at_the_tampered_lot(db: Session):
    run = _trace(db, AllocationPolicy.FIFO)
    root = TreeResponse.model_validate(get_trace_tree(run_id=run.id, db=db)).root
    inner = next(n for n in root.children if n.children and n.kind == "TRANSFER")
    untouched_leaf = next(leaf for leaf in _leaves(root) if leaf not in list(_walk(inner)))

    tamper = simulate_tamper(payload=TamperRequest(lot_id=inner.lot_id), db=db)
    assert tamper.previous_amount == inner.amount
    assert tamper.tampered_amount == inner.amount + Decimal("1.00")
    assert tamper.trace_run_id == run.id
    db.expire_all()
    assert db.query(FundLot).filter(FundLot.id == inner.lot_id).one().block_hash == inner.block_hash

    result = VerifyResponse.model_validate(verify_trace_run(run_id=run.id, payload=None, db=db))
    assert result.verified is False
    assert result.first_broken.lot_id == inner.lot_id
    assert result.first_broken.lot_ref == inner.lot_ref
    broken = [link for link in result.links if not (link.hash_ok and link.parent_ok)]
    assert [link.lot_id for link in broken] == [inner.lot_id]
    assert broken[0].stored_hash == inner.block_hash != broken[0].recomputed_hash

    # A trail through the tampered block fails; a trail on another branch still verifies.
    through = _leaves(inner)[0]
    bad = VerifyResponse.model_validate(
        verify_trace_run(run_id=run.id, payload=VerifyRequest(lot_id=through.lot_id), db=db)
    )
    assert bad.verified is False and bad.first_broken.lot_id == inner.lot_id
    good = VerifyResponse.model_validate(
        verify_trace_run(run_id=run.id, payload=VerifyRequest(lot_id=untouched_leaf.lot_id), db=db)
    )
    assert good.verified is True and good.merkle.included is True

    assert len(_audit(db, "TAMPER_SIMULATED")) == 1
    assert [e.result for e in _audit(db, "TRACE_VERIFIED")] == ["FAILED", "FAILED", "SUCCESS"]


def test_tampered_leaf_breaks_the_merkle_root_too(db: Session):
    run = _trace(db, AllocationPolicy.LIFO)
    leaf = _leaves(TreeResponse.model_validate(get_trace_tree(run_id=run.id, db=db)).root)[0]
    simulate_tamper(payload=TamperRequest(lot_id=leaf.lot_id), db=db)
    result = VerifyResponse.model_validate(verify_trace_run(run_id=run.id, payload=None, db=db))
    assert result.verified is False
    assert result.first_broken.lot_id == leaf.lot_id
    assert result.merkle.recomputed_root != result.merkle.stored_root


def test_tamper_unknown_lot_is_404(db: Session):
    with pytest.raises(HTTPException) as exc:
        simulate_tamper(payload=TamperRequest(lot_id=uuid.uuid4()), db=db)
    assert exc.value.status_code == 404


# ---------------------------------------------------------------- exposure, layers, holds

@pytest.mark.parametrize("policy", list(AllocationPolicy))
def test_exposure_totals_equal_total_attributed(db: Session, policy):
    run = _trace(db, policy)
    exposure = ExposureResponse.model_validate(get_trace_exposure(run_id=run.id, db=db))
    assert exposure.origin_amount == ORIGIN
    assert sum((row.total for row in exposure.by_category), Decimal("0.00")) == run.total_attributed == ORIGIN
    for row in exposure.by_category:
        assert row.direct + row.indirect == row.total
    assert sum(Decimal(row.pct) for row in exposure.by_category) == Decimal("100.00")


def test_exposure_splits_direct_and_indirect_on_the_demo(db: Session):
    run = _trace(db, AllocationPolicy.FIFO)
    rows = {r.category: r for r in ExposureResponse.model_validate(get_trace_exposure(run_id=run.id, db=db)).by_category}
    assert rows["MERCHANT_PAYMENT"].direct == Decimal("35000.00")
    assert rows["EXTERNAL_BANK"].direct == Decimal("20000.00")
    assert rows["ATM_WITHDRAWAL"].indirect == Decimal("28000.00")
    assert rows["ATM_WITHDRAWAL"].direct == Decimal("0.00")


def test_layers_balance_per_account(db: Session):
    run = _trace(db, AllocationPolicy.FIFO)
    layers = [Layer.model_validate(layer) for layer in get_trace_layers(run_id=run.id, db=db)]
    assert layers[0].layer == 1
    assert [(a.pseudo_id, a.received) for a in layers[0].accounts] == [("PSEUDO-MULE-01", ORIGIN)]
    assert [layer.layer for layer in layers] == list(range(1, len(layers) + 1))
    for layer in layers:
        assert layer.total_received == sum((a.received for a in layer.accounts), Decimal("0.00"))
        for acc in layer.accounts:
            assert acc.forwarded + acc.retained <= acc.received
    mule02 = next(a for layer in layers for a in layer.accounts if a.pseudo_id == "PSEUDO-MULE-02")
    assert (mule02.received, mule02.forwarded, mule02.retained) == (
        Decimal("33000.00"), Decimal("28000.00"), Decimal("5000.00")
    )
    # The ATM cash-out is forwarded by MULE-03, not a new layer of MULE-03.
    mule03 = [a for layer in layers for a in layer.accounts if a.pseudo_id == "PSEUDO-MULE-03"]
    assert len(mule03) == 1 and mule03[0].forwarded == Decimal("28000.00")


def test_holds_cap_retained_taint_at_current_balance(db: Session):
    run = _trace(db, AllocationPolicy.FIFO)
    holds = [HoldRecommendation.model_validate(h) for h in get_trace_holds(run_id=run.id, db=db)]
    by_pseudo = {h.pseudo_id: h for h in holds}
    assert set(by_pseudo) == {"PSEUDO-MULE-02", "PSEUDO-REV-01"}
    assert by_pseudo["PSEUDO-REV-01"].amount_to_hold == Decimal("12000.00")
    assert by_pseudo["PSEUDO-MULE-02"].amount_to_hold == Decimal("5000.00")
    for h in holds:
        assert h.basis == "RETAINED_BALANCE"
        assert h.amount_to_hold <= max(h.current_balance, Decimal("0.00"))


# ---------------------------------------------------------------- compare

def test_compare_runs_one_balanced_trace_per_policy(db: Session):
    case = _case(db)
    origin = case.origins[0]
    res = TraceCompareResponse.model_validate(compare_trace_policies(case_id=case.id, payload=None, db=db))
    assert [r.policy for r in res.runs] == list(AllocationPolicy)
    assert len({r.run_id for r in res.runs}) == 4
    assert "RETAINED_BALANCE" in res.categories
    for r in res.runs:
        assert r.total == ORIGIN
        assert [c.category for c in r.by_category] == res.categories
        assert sum((c.amount for c in r.by_category), Decimal("0.00")) == r.total
        assert r.merkle_root and len(r.merkle_root) == 64
        assert ProvenanceEngine.reconcile_origin(db, origin, trace_run_id=r.run_id)["is_balanced"]
    # FIFO and LIFO attribute differently on the demo.
    by_policy = {r.policy: {c.category: c.amount for c in r.by_category} for r in res.runs}
    assert by_policy[AllocationPolicy.FIFO] != by_policy[AllocationPolicy.LIFO]


def test_compare_subset_of_policies_and_unknown_case(db: Session):
    case = _case(db)
    res = compare_trace_policies(
        case_id=case.id,
        payload=TraceCompareRequest(policies=[AllocationPolicy.LIBR, AllocationPolicy.LIBR], max_hops=1),
        db=db,
    )
    assert [r["policy"] for r in res["runs"]] == [AllocationPolicy.LIBR]
    assert res["runs"][0]["total"] == ORIGIN
    with pytest.raises(HTTPException) as exc:
        compare_trace_policies(case_id=uuid.uuid4(), payload=None, db=db)
    assert exc.value.status_code == 404


# ---------------------------------------------------------------- case reads: run_id, read-only graph

def test_graph_is_read_only_and_404_without_a_run(db: Session):
    case = _case(db)
    with pytest.raises(HTTPException) as exc:
        get_case_graph(case_id=case.id, db=db)
    assert exc.value.status_code == 404
    assert db.query(TraceRun).count() == 0


def test_case_reads_honour_run_id_and_skip_failed_runs(db: Session):
    case = _case(db)
    fifo = _trace(db, AllocationPolicy.FIFO)
    lifo = _trace(db, AllocationPolicy.LIFO)
    with pytest.raises(ValueError):
        _trace(db, AllocationPolicy.LIBR, max_hops=-1)  # newest run is FAILED and empty

    # Latest completed run (LIFO), not the failed one.
    assert get_case_graph(case_id=case.id, db=db)["summary"]["trace_run_id"] == str(lifo.id)
    assert len(get_case_endpoints(case_id=case.id, db=db)) == 4
    assert get_case_reconciliation(case_id=case.id, db=db).is_balanced is True
    assert ProvenanceEngine.reconcile_origin(db, case.origins[0])["is_balanced"] is True

    # ?run_id= picks the older FIFO run.
    assert get_case_graph(case_id=case.id, run_id=fifo.id, db=db)["summary"]["trace_run_id"] == str(fifo.id)
    eps = get_case_endpoints(case_id=case.id, run_id=fifo.id, db=db)
    assert len(eps) == 5 and {e.trace_run_id for e in eps} == {fifo.id}
    lots = get_case_fund_lots(case_id=case.id, run_id=fifo.id, db=db)
    assert lots and all(lot.block_hash for lot in lots)
    assert {a.trace_run_id for a in get_case_assessments(case_id=case.id, run_id=fifo.id, db=db)} == {fifo.id}
    recon = get_case_reconciliation(case_id=case.id, run_id=fifo.id, db=db)
    assert recon.policy_used == AllocationPolicy.FIFO and recon.is_balanced

    with pytest.raises(HTTPException) as exc:
        get_case_endpoints(case_id=case.id, run_id=uuid.uuid4(), db=db)
    assert exc.value.status_code == 404


# ---------------------------------------------------------------- over HTTP

def test_routes_are_mounted_and_amounts_are_strings(db: Session):
    case = _case(db)
    client = TestClient(app)

    assert client.get(f"/api/cases/{case.id}/graph").status_code == 404
    run = client.post(f"/api/cases/{case.id}/trace", json={"allocation_policy": "LIBR"}).json()
    run_id = run["id"]

    runs = client.get(f"/api/cases/{case.id}/trace-runs").json()
    assert runs[0]["id"] == run_id and runs[0]["total_attributed"] == "100000.00"
    assert client.get(f"/api/trace-runs/{run_id}").json()["origin"]["origin_amount"] == "100000.00"

    tree = client.get(f"/api/trace-runs/{run_id}/tree").json()
    assert tree["root"]["amount"] == "100000.00" and tree["root"]["kind"] == "ROOT"
    leaf = tree["root"]
    while leaf["children"]:
        leaf = leaf["children"][0]
    assert client.get(f"/api/trace-runs/{run_id}/trail/{tree['root']['lot_id']}").status_code == 400
    trail = client.get(f"/api/trace-runs/{run_id}/trail/{leaf['lot_id']}").json()
    assert bh.verify_proof(leaf["block_hash"], trail["proof"], trail["merkle_root"])

    assert client.post(f"/api/trace-runs/{run_id}/verify", json={}).json()["verified"] is True
    for path in ("exposure", "layers", "holds"):
        assert client.get(f"/api/trace-runs/{run_id}/{path}").status_code == 200
    assert client.get(f"/api/cases/{case.id}/graph", params={"run_id": run_id}).status_code == 200

    tampered = client.post("/api/simulator/tamper", json={"lot_id": leaf["lot_id"]}).json()
    assert tampered["tampered_amount"] == str(Decimal(leaf["amount"]) + Decimal("1.00"))
    verify = client.post(f"/api/trace-runs/{run_id}/verify", json={"lot_id": leaf["lot_id"]}).json()
    assert verify["verified"] is False and verify["first_broken"]["lot_id"] == leaf["lot_id"]

    compare = client.post(f"/api/cases/{case.id}/trace-compare", json={"policies": ["FIFO", "LIFO"]}).json()
    assert [r["policy"] for r in compare["runs"]] == ["FIFO", "LIFO"]
    assert all(r["total"] == "100000.00" for r in compare["runs"])
