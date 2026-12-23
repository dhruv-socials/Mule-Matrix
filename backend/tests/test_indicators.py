"""Explainable red-flag indicators (PatternDetector) and synthetic payment references."""

from datetime import datetime, timezone
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.main import app
from app.models.account import Account
from app.models.assessment import AccountAssessment
from app.models.case import Case
from app.models.trace_run import AllocationPolicy
from app.models.transaction import PaymentChannel, Transaction
from app.routers.cases import get_case_assessments
from app.services import payment_refs
from app.services.assessment_service import AssessmentService
from app.services.pattern_detector import (
    INDICATORS,
    PatternDetector,
    indicator_codes,
    indicator_objects,
    ledger_retention,
)
from app.services.trace_engine import TraceEngine
from app.services.transaction_service import TransactionService

INDICATOR_KEYS = {"code", "label", "source", "evidence"}


def _acc(db: Session, pseudo: str) -> Account:
    return db.query(Account).filter(Account.pseudo_id == pseudo).one()


def _txs(db: Session):
    return db.query(Transaction).all()


def _trace(db: Session, policy=AllocationPolicy.LIFO):
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").one()
    return case, TraceEngine.execute_trace(db=db, case=case, origin=case.origins[0], policy=policy)


def _assessments(db: Session, run_id):
    rows = db.query(AccountAssessment).filter(AccountAssessment.trace_run_id == run_id).all()
    return {db.get(Account, a.account_id).pseudo_id: a for a in rows}


# ------------------------------------------------------------------ indicator shape

def test_trace_stores_explainable_indicator_objects(db: Session):
    _, run = _trace(db)
    by_pseudo = _assessments(db, run.id)

    mule1 = by_pseudo["PSEUDO-MULE-01"]
    codes = [i["code"] for i in mule1.patterns_detected]
    assert {"MM-PASS", "MM-DWELL", "MM-NEWACC", "MM-FANOUT"} <= set(codes)
    for assessment in by_pseudo.values():
        for ind in assessment.patterns_detected or []:
            assert set(ind) == INDICATOR_KEYS
            assert ind["code"] in INDICATORS
            assert ind["label"] == INDICATORS[ind["code"]]["label"]
            assert ind["source"] and isinstance(ind["source"], str)
            assert ind["evidence"] and all(isinstance(line, str) and line for line in ind["evidence"])

    passthrough = next(i for i in mule1.patterns_detected if i["code"] == "MM-PASS")
    assert any("TX-SEED-001" in line and "INR 100000.00" in line for line in passthrough["evidence"])
    # Merchant and seed accounts carry no indicators.
    assert by_pseudo["PSEUDO-MERCH-01"].patterns_detected == []
    assert by_pseudo["PSEUDO-VIC-01"].patterns_detected == []


def test_layering_uses_the_real_trace_retention(db: Session):
    _, run = _trace(db, AllocationPolicy.LIFO)
    by_pseudo = _assessments(db, run.id)
    layer = next(i for i in by_pseudo["PSEUDO-MULE-03"].patterns_detected if i["code"] == "MM-LAYER")
    # MULE-03 sent all 40,000 it received to the ATM: real retention 0%.
    assert any("Kept 0.0% of its traced inflow" in line for line in layer["evidence"])
    assert any("Layer 3" in line for line in layer["evidence"])
    # MULE-02 is at hop 1: no layering, whatever it kept.
    assert "MM-LAYER" not in [i["code"] for i in by_pseudo["PSEUDO-MULE-02"].patterns_detected]


def test_layering_never_assumes_a_retention(db: Session):
    """Without a trace figure the account's own ledger decides; the old 0.10 constant is gone."""
    ext = _acc(db, "PSEUDO-EXT-01")  # received 20,000 and sent nothing: keeps 100%
    txs = [t for t in _txs(db) if ext.id in (t.sender_account_id, t.receiver_account_id)]
    assert ledger_retention(ext.id, txs) == 1.0
    res = AssessmentService.assess_account(
        account=ext, attributed_amount=Decimal("20000.00"), all_transactions=txs,
        hop_count=3, is_cross_bank=True, retention_ratio=None,
    )
    assert "MM-LAYER" not in [i["code"] for i in res["patterns_detected"]]

    mule2 = _acc(db, "PSEUDO-MULE-02")  # 45,000 in, 40,000 out: keeps 11.1% by its ledger
    txs2 = [t for t in _txs(db) if mule2.id in (t.sender_account_id, t.receiver_account_id)]
    res2 = AssessmentService.assess_account(
        account=mule2, attributed_amount=Decimal("45000.00"), all_transactions=txs2,
        hop_count=2, is_cross_bank=True, retention_ratio=None,
    )
    layer = next(i for i in res2["patterns_detected"] if i["code"] == "MM-LAYER")
    assert any("11.1% of its posted credits (own ledger)" in line for line in layer["evidence"])


@pytest.mark.parametrize("retention,fires", [(0.05, True), (0.29, True), (0.30, False), (0.80, False), (None, False)])
def test_layering_threshold_on_measured_retention(db: Session, retention, fires):
    acc = _acc(db, "PSEUDO-MULE-02")
    res = PatternDetector.detect_layering(acc, hop_count=3, is_cross_bank=False, retention_ratio=retention)
    assert res["detected"] is fires
    assert (res["indicator"] is not None) is fires
    assert res["evidence"]["retention_ratio"] == (round(retention, 4) if retention is not None else None)


def test_atm_withdrawal_is_a_debit_not_a_credit(db: Session):
    mule3 = _acc(db, "PSEUDO-MULE-03")
    res = PatternDetector.detect_rapid_passthrough(mule3, _txs(db))
    assert [m["incoming_tx_ref"] for m in res["evidence"]] == ["TX-LAYER-01"]
    dwell = PatternDetector.detect_short_dwell(mule3, _txs(db))
    assert dwell["detected"]
    assert dwell["evidence"]["min_dwell_seconds"] == 7 * 60
    assert "1 ATM cash withdrawal" in dwell["indicator"]["evidence"][0]


def test_new_account_flag_only_for_recently_opened_accounts(db: Session):
    txs = _txs(db)
    assert PatternDetector.detect_new_account(_acc(db, "PSEUDO-MULE-03"), txs)["detected"]
    assert not PatternDetector.detect_new_account(_acc(db, "PSEUDO-VIC-01"), txs)["detected"]
    assert not PatternDetector.detect_new_account(_acc(db, "PSEUDO-EMP-01"), txs)["detected"]
    # Opening date after the first activity (an ingested record): not evaluated.
    late = _acc(db, "PSEUDO-MULE-01")
    late.created_at = datetime(2027, 1, 1, tzinfo=timezone.utc)
    assert not PatternDetector.detect_new_account(late, txs)["detected"]


def test_fan_out_respects_the_window(db: Session):
    payroll = _acc(db, "PSEUDO-PAYROLL-01")
    txs = _txs(db)
    wide = PatternDetector.detect_fan_out(payroll, txs, window_hours=48)
    assert wide["detected"] and wide["indicator"]["code"] == "MM-FANOUT"
    # The three payroll debits are a minute apart: a 30 s window never holds three receivers.
    assert not PatternDetector.detect_fan_out(payroll, txs, window_hours=30 / 3600)["detected"]


def test_cycle_indicator_lists_the_path(db: Session):
    acc = _acc(db, "PSEUDO-CYC-A")
    res = PatternDetector.detect_circular_flow(acc, [["PSEUDO-CYC-A", "PSEUDO-CYC-B", "PSEUDO-CYC-C"]])
    assert res["indicator"]["code"] == "MM-CYCLE"
    assert res["indicator"]["evidence"] == ["Funds returned along PSEUDO-CYC-A -> PSEUDO-CYC-B -> PSEUDO-CYC-C -> PSEUDO-CYC-A"]


def test_legacy_pattern_ids_map_to_codes():
    legacy = ["PATTERN_1_RAPID_PASSTHROUGH", "PATTERN_4_LAYERING"]
    assert indicator_codes(legacy) == ["MM-PASS", "MM-LAYER"]
    objs = indicator_objects(legacy)
    assert [o["code"] for o in objs] == ["MM-PASS", "MM-LAYER"]
    assert all(set(o) == INDICATOR_KEYS and o["evidence"] == [] for o in objs)
    assert indicator_codes(None) == [] and indicator_objects([]) == []


def test_assessment_api_returns_codes_and_indicator_objects(db: Session):
    case, run = _trace(db)
    rows = {a.account_pseudo_id: a for a in get_case_assessments(case_id=case.id, run_id=run.id, db=db)}
    mule1 = rows["PSEUDO-MULE-01"]
    assert "MM-PASS" in mule1.patterns_detected
    assert all(isinstance(c, str) for c in mule1.patterns_detected)
    assert [i.code for i in mule1.indicators] == mule1.patterns_detected
    assert all(i.evidence and i.source for i in mule1.indicators)


def test_screening_lists_indicators(db: Session):
    body = TestClient(app).get("/api/screening/candidates").json()
    assert set(INDICATORS) <= set(body["indicator_breakdown"])
    mule1 = next(c for c in body["candidates"] if c["pseudo_id"] == "PSEUDO-MULE-01")
    assert all(set(i) == INDICATOR_KEYS for i in mule1["indicators"])
    assert "MM-PASS" in [i["code"] for i in mule1["indicators"]]


# ------------------------------------------------------------------ payment references

def test_seeded_payment_references_follow_rail_formats(db: Session):
    txs = {t.transaction_ref: t for t in _txs(db)}
    for tx in txs.values():
        assert payment_refs.matches_channel(tx.channel, tx.payment_reference), (tx.transaction_ref, tx.payment_reference)
    assert len({t.payment_reference for t in txs.values()}) == len(txs)
    # Transaction refs used by the tests are unchanged.
    for ref in ("TX-SEED-001", "TX-SPLIT-01", "TX-SPLIT-02", "TX-SPLIT-03", "TX-LAYER-01", "TX-ATM-01"):
        assert ref in txs
    assert txs["TX-SEED-001"].payment_reference.isdigit() and len(txs["TX-SEED-001"].payment_reference) == 12
    assert len(txs["TX-SPLIT-03"].payment_reference) == 16 and txs["TX-SPLIT-03"].payment_reference.startswith("BTRUN")
    assert txs["TX-ATM-01"].payment_reference.startswith("ATM/DELT4012/")
    assert txs["TX-SPLIT-02"].payment_reference.startswith("POS/EAST0088/")


def test_reference_generators():
    ts = datetime(2026, 11, 4, 9, 0, tzinfo=timezone.utc)
    assert payment_refs.rrn(ts, 42) == "630809000042"
    neft = payment_refs.payment_reference(PaymentChannel.NEFT, "BTRU", ts, 123)
    assert neft == "BTRUN26308000123" and len(neft) == 16
    rtgs = payment_refs.payment_reference(PaymentChannel.RTGS, "CITI", ts, 7)
    assert rtgs == "CITIR62026110400000007" and len(rtgs) == 22
    assert payment_refs.matches_channel(PaymentChannel.RTGS, rtgs)
    assert not payment_refs.matches_channel(PaymentChannel.RTGS, neft)
    atm = payment_refs.payment_reference(PaymentChannel.ATM, "DELT", ts, 4012)
    assert atm == "ATM/DELT4012/630809004012"
    for channel in PaymentChannel:
        assert payment_refs.matches_channel(channel, payment_refs.payment_reference(channel, "APEX", ts, 99))


def test_new_transactions_get_a_rail_reference(db: Session):
    tx = TransactionService.create_transaction(
        db,
        sender_account_id=_acc(db, "PSEUDO-LEGIT-01").id,
        receiver_account_id=_acc(db, "PSEUDO-EMP-01").id,
        amount=Decimal("1500.00"),
        timestamp=datetime(2026, 11, 5, 10, 0, tzinfo=timezone.utc),
        channel=PaymentChannel.NEFT,
    )
    assert payment_refs.matches_channel(PaymentChannel.NEFT, tx.payment_reference)
    assert tx.payment_reference.startswith("APEXN")
