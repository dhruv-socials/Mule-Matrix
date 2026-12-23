"""Tests for the ledger replay trace engine (B1) and hash-linked blocks on real runs (B2)."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, inspect, text, update
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app import database
from app.models.account import Account, AccountType
from app.models.bank import Bank
from app.models.case import Case, CaseStatus
from app.models.endpoint import EndpointObservation
from app.models.fund_lot import FundLot
from app.models.trace_run import AllocationPolicy, TraceRun, TraceStatus
from app.models.transaction import PaymentChannel, Transaction, TransactionStatus
from app.services import block_hash as bh
from app.services import lot_chain
from app.services.ledger_replay import (
    LedgerEntry,
    LedgerReplayError,
    Part,
    Pool,
    account_ledger,
    derive_opening,
    pro_rata,
)
from app.services.provenance_engine import ProvenanceEngine
from app.services.trace_engine import TraceEngine

ALL_POLICIES = list(AllocationPolicy)


# ---------------------------------------------------------------- pool (pure)

def _textbook(policy):
    """+1000 clean, +1000 illicit (lot 1), -500, +1000 illicit (lot 2), -750."""
    pool = Pool()
    pool.deposit([Part(100000)])
    pool.deposit([Part(100000, lot=1)])
    first = pool.draw(50000, policy)
    pool.deposit([Part(100000, lot=2)])
    second = pool.draw(75000, policy)
    taint = lambda parts: sum(p.amount for p in parts if p.lot is not None)  # noqa: E731
    return taint(first), taint(second), pool


@pytest.mark.parametrize("policy,first,second", [
    (AllocationPolicy.FIFO, 0, 25000),           # -750 = 500 clean + 250 illicit
    (AllocationPolicy.LIFO, 50000, 75000),       # each debit takes the newest illicit deposit
    (AllocationPolicy.LIBR, 0, 25000),           # clean first, then 250 of taint
    (AllocationPolicy.PROPORTIONAL, 25000, 52500),  # 500 x 1000/2000, then 750 x 1750/2500
])
def test_textbook_example(policy, first, second):
    got_first, got_second, pool = _textbook(policy)
    assert (got_first, got_second) == (first, second)
    assert pool.total == 300000 - 50000 - 75000


def test_libr_taint_never_exceeds_lowest_intermediate_balance():
    pool = Pool()
    pool.deposit([Part(100000, lot=1)])      # 1000 tainted
    pool.draw(80000, AllocationPolicy.LIBR)  # no clean money: balance falls to 200, all taint
    pool.deposit([Part(500000)])             # 5000 clean arrives later
    assert pool.tainted_total == 20000       # capped at the lowest balance, not refilled
    drawn = pool.draw(400000, AllocationPolicy.LIBR)
    assert all(p.lot is None for p in drawn)  # clean is spent first
    assert pool.tainted_total == 20000


def test_draw_beyond_balance_is_an_error():
    pool = Pool(1000)
    with pytest.raises(LedgerReplayError):
        pool.draw(1001, AllocationPolicy.FIFO)


def test_pro_rata_always_adds_up():
    for amount in (1, 7, 100, 333, 99999):
        shares = pro_rata(amount, [3, 3, 3])
        assert sum(shares) == amount
    assert pro_rata(100, [1, 1, 1]) == [34, 33, 33]
    assert pro_rata(0, [5, 5]) == [0, 0]


def _entry(ref, sender, receiver, cents, minute, channel="UPI"):
    return LedgerEntry(
        tx_id=uuid4(), ref=ref, sender_id=sender, receiver_id=receiver, amount=cents,
        ts=datetime(2026, 1, 1, tzinfo=timezone.utc) + timedelta(minutes=minute), channel=channel,
    )


def test_opening_balance_is_derived_to_keep_the_replay_solvent():
    me, other = uuid4(), uuid4()
    ledger = account_ledger([
        _entry("A", me, other, 500, 1),        # spends money it never visibly received
        _entry("B", other, me, 2000, 2),
        _entry("C", me, other, 1800, 3),
        _entry("ATM", me, me, 100, 4, "ATM"),  # cash out: a debit only
    ], me)
    assert [e.ref for e in ledger] == ["A", "B", "C", "ATM"]
    assert derive_opening(ledger, me) == 500
    assert derive_opening(account_ledger([_entry("D", other, me, 10, 1)], me), me) == 0


# ---------------------------------------------------------------- hand-built history

T0 = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)


def _account(db, pseudo, bank, kind=AccountType.SAVINGS):
    acc = Account(pseudo_id=pseudo, bank_id=bank.id, account_type=kind,
                  opening_balance=Decimal("0.00"), current_balance=Decimal("0.00"))
    db.add(acc)
    db.flush()
    return acc


def _tx(db, ref, sender, receiver, amount, minute, channel=PaymentChannel.IMPS, desc=None):
    tx = Transaction(
        transaction_ref=ref, sender_account_id=sender.id, receiver_account_id=receiver.id,
        sender_bank_id=sender.bank_id, receiver_bank_id=receiver.bank_id, amount=Decimal(amount),
        timestamp=T0 + timedelta(minutes=minute), status=TransactionStatus.POSTED, channel=channel,
        description=desc,
    )
    db.add(tx)
    db.flush()
    return tx


def _case_for(db, seed_tx, ref):
    case = Case(case_ref=ref, title=ref, status=CaseStatus.OPEN, created_by="tester")
    db.add(case)
    db.flush()
    origin = ProvenanceEngine.create_origin(db, case.id, seed_tx)
    db.commit()
    return case, origin


@pytest.fixture
def textbook_case(db: Session):
    """The textbook account history adapted to a single traced origin.

    T-VIC reports 2,000 sent to holding mule T-HOLD. T-MIX first gets 1,000 of clean money
    from T-CLEAN, then the two illicit 1,000 deposits arrive from T-HOLD around its two
    debits to merchants: +1000 clean, +1000 illicit, -500, +1000 illicit, -750.
    """
    bank = db.query(Bank).filter(Bank.code == "APEX").one()
    clean = _account(db, "T-CLEAN", bank)
    vic = _account(db, "T-VIC", bank)
    hold = _account(db, "T-HOLD", bank)
    mix = _account(db, "T-MIX", bank)
    shop1 = _account(db, "T-SHOP-1", bank, AccountType.MERCHANT)
    shop2 = _account(db, "T-SHOP-2", bank, AccountType.MERCHANT)
    _tx(db, "T-CLEAN-IN", clean, mix, "1000.00", 0)
    seed = _tx(db, "T-SEED", vic, hold, "2000.00", 1)
    # "ATM" inside a description must not make a transfer a cash-out endpoint.
    _tx(db, "T-ILLICIT-1", hold, mix, "1000.00", 2, desc="FORMATION ATM TREATMENT")
    _tx(db, "T-OUT-1", mix, shop1, "500.00", 3, PaymentChannel.UPI)
    _tx(db, "T-ILLICIT-2", hold, mix, "1000.00", 4)
    _tx(db, "T-OUT-2", mix, shop2, "750.00", 5, PaymentChannel.UPI)
    return _case_for(db, seed, "CASE-TEXTBOOK")


def _rows(db, run):
    eps = db.query(EndpointObservation).filter(EndpointObservation.trace_run_id == run.id).all()
    return sorted((ep.category.value, ep.account.pseudo_id, ep.attributed_amount) for ep in eps)


D = Decimal


@pytest.mark.parametrize("policy,expected", [
    (AllocationPolicy.FIFO, [
        ("MERCHANT_PAYMENT", "T-SHOP-2", D("250.00")),
        ("RETAINED_BALANCE", "T-MIX", D("750.00")),
        ("RETAINED_BALANCE", "T-MIX", D("1000.00")),
    ]),
    (AllocationPolicy.LIFO, [
        ("MERCHANT_PAYMENT", "T-SHOP-1", D("500.00")),
        ("MERCHANT_PAYMENT", "T-SHOP-2", D("750.00")),
        ("RETAINED_BALANCE", "T-MIX", D("250.00")),
        ("RETAINED_BALANCE", "T-MIX", D("500.00")),
    ]),
    (AllocationPolicy.LIBR, [
        ("MERCHANT_PAYMENT", "T-SHOP-2", D("125.00")),
        ("MERCHANT_PAYMENT", "T-SHOP-2", D("125.00")),
        ("RETAINED_BALANCE", "T-MIX", D("875.00")),
        ("RETAINED_BALANCE", "T-MIX", D("875.00")),
    ]),
    (AllocationPolicy.PROPORTIONAL, [
        ("MERCHANT_PAYMENT", "T-SHOP-1", D("250.00")),
        ("MERCHANT_PAYMENT", "T-SHOP-2", D("225.00")),
        ("MERCHANT_PAYMENT", "T-SHOP-2", D("300.00")),
        ("RETAINED_BALANCE", "T-MIX", D("525.00")),
        ("RETAINED_BALANCE", "T-MIX", D("700.00")),
    ]),
])
def test_textbook_history_through_the_engine(db: Session, textbook_case, policy, expected):
    case, origin = textbook_case
    run = TraceEngine.execute_trace(db, case, origin, policy=policy)
    assert run.status == TraceStatus.COMPLETED
    assert _rows(db, run) == expected
    assert not any(cat == "ATM_WITHDRAWAL" for cat, _, _ in expected)
    assert ProvenanceEngine.reconcile_origin(db, origin, run.id)["is_balanced"]


def test_fan_in_two_lots_share_one_transaction_within_its_capacity(db: Session, textbook_case):
    case, origin = textbook_case
    run = TraceEngine.execute_trace(db, case, origin, policy=AllocationPolicy.PROPORTIONAL)
    out2 = db.query(Transaction).filter(Transaction.transaction_ref == "T-OUT-2").one()
    lots = db.query(FundLot).filter(FundLot.trace_run_id == run.id, FundLot.source_transaction_id == out2.id).all()
    assert len(lots) == 2  # one child per contributing lot
    assert len({lot.parent_lot_id for lot in lots}) == 2
    assert sum(lot.attributed_amount for lot in lots) == D("525.00") <= out2.amount


# ---------------------------------------------------------------- demo case

def _demo(db):
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()
    return case, case.origins[0]


def _leaves_and_endpoints(db, run_id):
    lots = db.query(FundLot).filter(FundLot.trace_run_id == run_id).all()
    parents = {lot.parent_lot_id for lot in lots}
    leaves = {lot.id for lot in lots if lot.id not in parents}
    eps = db.query(EndpointObservation).filter(EndpointObservation.trace_run_id == run_id).all()
    return lots, leaves, eps


@pytest.mark.parametrize("policy", ALL_POLICIES)
def test_every_policy_conserves_the_origin_amount(db: Session, policy):
    case, origin = _demo(db)
    run = TraceEngine.execute_trace(db, case, origin, policy=policy)
    assert run.status == TraceStatus.COMPLETED

    lots, leaves, eps = _leaves_and_endpoints(db, run.id)
    assert {ep.lot_id for ep in eps} == leaves  # every leaf is an endpoint and vice versa
    assert len(eps) == len(leaves)
    assert sum(ep.attributed_amount for ep in eps) == D("100000.00")
    assert run.total_attributed == D("100000.00")

    by_id = {lot.id: lot for lot in lots}
    for lot in lots:  # every inner block passed exactly its amount to its children
        kids = [k for k in lots if k.parent_lot_id == lot.id]
        if kids:
            assert sum(k.attributed_amount for k in kids) == lot.attributed_amount
            assert lot.remaining_amount == D("0.00")

    recon = ProvenanceEngine.reconcile_origin(db, origin, run.id)
    assert recon["is_balanced"], recon
    assert recon["total_accounted"] == D("100000.00")
    assert recon["unresolved_active"] == D("0.00")
    assert by_id  # sanity


@pytest.mark.parametrize("policy", ALL_POLICIES)
def test_rerun_reproduces_identical_endpoint_amounts(db: Session, policy):
    case, origin = _demo(db)
    first = TraceEngine.execute_trace(db, case, origin, policy=policy)
    second = TraceEngine.execute_trace(db, case, origin, policy=policy)
    assert _rows(db, first) == _rows(db, second)
    assert first.merkle_root != second.merkle_root  # different runs, different blocks


def test_min_amount_leaves_small_debits_unfollowed(db: Session):
    case, origin = _demo(db)
    run = TraceEngine.execute_trace(db, case, origin, policy=AllocationPolicy.LIFO, min_amount=D("30000"))
    assert run.min_amount == D("30000.00")
    assert _rows(db, run) == [
        ("ATM_WITHDRAWAL", "PSEUDO-MULE-03", D("40000.00")),
        ("MERCHANT_PAYMENT", "PSEUDO-MERCH-01", D("35000.00")),
        ("RETAINED_BALANCE", "PSEUDO-MULE-01", D("20000.00")),  # the 20,000 NEFT is not followed
        ("RETAINED_BALANCE", "PSEUDO-MULE-02", D("5000.00")),
    ]


def test_window_end_accepts_aware_datetimes_and_stops_the_trail(db: Session):
    case, origin = _demo(db)
    ist = timezone(timedelta(hours=5, minutes=30))
    # 09:03 UTC expressed in IST: the split at 09:04 and the forward at 09:08 fall outside.
    window_end = datetime(2026, 11, 4, 14, 33, tzinfo=ist)
    run = TraceEngine.execute_trace(db, case, origin, policy=AllocationPolicy.LIFO, window_end=window_end)
    assert run.status == TraceStatus.COMPLETED
    assert _rows(db, run) == [
        ("MERCHANT_PAYMENT", "PSEUDO-MERCH-01", D("35000.00")),
        ("RETAINED_BALANCE", "PSEUDO-MULE-01", D("20000.00")),
        ("RETAINED_BALANCE", "PSEUDO-MULE-02", D("45000.00")),
    ]


def test_hop_limit_ends_in_a_leaf_block(db: Session):
    case, origin = _demo(db)
    run = TraceEngine.execute_trace(db, case, origin, policy=AllocationPolicy.LIFO, max_hops=1)
    assert _rows(db, run) == [
        ("EXTERNAL_BANK", "PSEUDO-EXT-01", D("20000.00")),
        ("MERCHANT_PAYMENT", "PSEUDO-MERCH-01", D("35000.00")),
        ("NO_FURTHER_RECORD", "PSEUDO-MULE-02", D("45000.00")),
    ]
    leaf = (
        db.query(FundLot)
        .filter(FundLot.trace_run_id == run.id, FundLot.lot_kind == "HOP_LIMIT")
        .one()
    )
    parent = db.query(FundLot).filter(FundLot.id == leaf.parent_lot_id).one()
    assert parent.lot_kind == "TRANSFER" and parent.current_account_id == leaf.current_account_id


def test_cycle_on_the_path_is_terminated_and_counted(db: Session):
    bank = db.query(Bank).filter(Bank.code == "BTRU").one()
    vic = _account(db, "T-CYC-V", bank)
    p = _account(db, "T-CYC-P", bank)
    q = _account(db, "T-CYC-Q", bank)
    seed = _tx(db, "T-CYC-SEED", vic, p, "1000.00", 0)
    _tx(db, "T-CYC-PQ", p, q, "1000.00", 1)
    _tx(db, "T-CYC-QP", q, p, "600.00", 2)
    case, origin = _case_for(db, seed, "CASE-CYCLE")

    run = TraceEngine.execute_trace(db, case, origin, policy=AllocationPolicy.FIFO)
    assert run.cycles_detected == 1
    assert _rows(db, run) == [
        ("NO_FURTHER_RECORD", "T-CYC-P", D("600.00")),
        ("RETAINED_BALANCE", "T-CYC-Q", D("400.00")),
    ]
    assert db.query(FundLot).filter(FundLot.trace_run_id == run.id, FundLot.lot_kind == "CYCLE").count() == 1


def test_failed_run_keeps_no_lots_and_records_the_error(db: Session, monkeypatch):
    case, origin = _demo(db)

    def boom(*args, **kwargs):
        raise RuntimeError("assessment exploded")

    monkeypatch.setattr(TraceEngine, "_assess_accounts", staticmethod(boom))
    with pytest.raises(RuntimeError):
        TraceEngine.execute_trace(db, case, origin)

    run = db.query(TraceRun).one()
    assert run.status == TraceStatus.FAILED
    assert run.error_message == "assessment exploded"
    assert db.query(FundLot).filter(FundLot.trace_run_id == run.id).count() == 0
    assert db.query(EndpointObservation).filter(EndpointObservation.trace_run_id == run.id).count() == 0
    assert db.query(Case).filter(Case.id == case.id).one().status == CaseStatus.OPEN


def test_transactions_have_per_account_time_indexes(db: Session):
    names = {ix["name"] for ix in inspect(db.get_bind()).get_indexes("transactions")}
    assert {"ix_tx_sender_ts", "ix_tx_receiver_ts"} <= names


# ---------------------------------------------------------------- blocks on real runs

def test_blocks_link_and_recompute(db: Session):
    case, origin = _demo(db)
    run = TraceEngine.execute_trace(db, case, origin, policy=AllocationPolicy.FIFO)
    lots = lot_chain.run_lots(db, run.id)
    by_id = {lot.id: lot for lot in lots}

    root = next(lot for lot in lots if lot.parent_lot_id is None)
    assert root.lot_kind == "SEED"
    assert root.parent_hash == lot_chain.seed_parent_hash(db, origin)
    for lot in lots:
        assert lot.block_hash and len(lot.block_hash) == 64
        assert lot_chain.recompute_block_hash(db, lot) == lot.block_hash
        if lot.parent_lot_id is not None:
            assert lot.parent_hash == by_id[lot.parent_lot_id].block_hash

    assert run.hash_version == 1
    assert run.merkle_root == lot_chain.recompute_merkle_root(db, run.id)


def test_tampering_a_stored_lot_amount_changes_its_recomputed_hash(db: Session):
    case, origin = _demo(db)
    run = TraceEngine.execute_trace(db, case, origin, policy=AllocationPolicy.LIFO)
    leaf = (
        db.query(FundLot)
        .filter(FundLot.trace_run_id == run.id, FundLot.lot_kind == "RETAINED")
        .first()
    )
    stored = leaf.block_hash
    assert lot_chain.recompute_block_hash(db, leaf) == stored

    db.execute(
        update(FundLot).where(FundLot.id == leaf.id)
        .values(attributed_amount=leaf.attributed_amount + D("1.00"))
    )
    db.commit()
    db.expire_all()
    tampered = db.query(FundLot).filter(FundLot.id == leaf.id).one()
    assert tampered.block_hash == stored  # the stored hash did not move ...
    assert lot_chain.recompute_block_hash(db, tampered) != stored  # ... so the block no longer verifies


def test_merkle_proof_round_trip_on_a_run(db: Session):
    case, origin = _demo(db)
    run = TraceEngine.execute_trace(db, case, origin, policy=AllocationPolicy.PROPORTIONAL)
    leaves = lot_chain.leaf_lots_in_order(lot_chain.run_lots(db, run.id))
    hashes = [lot.block_hash for lot in leaves]
    assert len(hashes) == run.total_endpoints
    assert [lot.attributed_amount for lot in leaves] != []
    for i, h in enumerate(hashes):
        proof = bh.merkle_proof(hashes, i)
        assert bh.verify_proof(h, proof, run.merkle_root)
        assert not bh.verify_proof(bh.sha256_hex(b"forged"), proof, run.merkle_root)

    # Swapping a leaf hash changes the recomputed root.
    db.execute(update(FundLot).where(FundLot.id == leaves[0].id).values(block_hash="0" * 64))
    db.commit()
    db.expire_all()
    assert lot_chain.recompute_merkle_root(db, run.id) != run.merkle_root


def test_untraced_origin_root_is_hashed(db: Session):
    case, origin = _demo(db)
    root = db.query(FundLot).filter(FundLot.origin_id == origin.id, FundLot.trace_run_id.is_(None)).one()
    assert root.lot_kind == "SEED"
    assert root.parent_hash == lot_chain.seed_parent_hash(db, origin)
    assert root.block_hash == lot_chain.recompute_block_hash(db, root)


# ---------------------------------------------------------------- upgrading old databases

def test_late_columns_and_indexes_upgrade_an_old_sqlite_database():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE fund_lots (id CHAR(32) PRIMARY KEY, lot_ref VARCHAR(30))"))
        conn.execute(text("CREATE TABLE trace_runs (id CHAR(32) PRIMARY KEY, status VARCHAR(9))"))
        conn.execute(text(
            "CREATE TABLE transactions (id CHAR(32) PRIMARY KEY, sender_account_id CHAR(32), "
            "receiver_account_id CHAR(32), timestamp DATETIME)"
        ))
    database._add_missing_columns(engine)
    database._add_missing_columns(engine)  # idempotent

    insp = inspect(engine)
    lot_cols = {c["name"] for c in insp.get_columns("fund_lots")}
    run_cols = {c["name"] for c in insp.get_columns("trace_runs")}
    assert {"trace_run_id", "lot_kind", "event_at", "block_hash", "parent_hash"} <= lot_cols
    assert {"min_amount", "merkle_root", "hash_version"} <= run_cols
    assert {"ix_tx_sender_ts", "ix_tx_receiver_ts"} <= {ix["name"] for ix in insp.get_indexes("transactions")}
