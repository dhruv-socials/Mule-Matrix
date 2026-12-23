"""Versioned weighted scoring, allocation-based pass-through, MM-STRUCT and MM-ROUND."""

import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace

from app.models.account import AccountType
from app.models.transaction import PaymentChannel, TransactionStatus
from app.services.assessment_service import AssessmentService
from app.services.pattern_detector import (
    RULES,
    RULES_VERSION,
    PatternDetector,
    score_breakdown,
)

T0 = datetime(2026, 3, 1, 9, 0, tzinfo=timezone.utc)
ME, OTHER = uuid.uuid4(), uuid.uuid4()
_n = [0]


def acct(kind=AccountType.SAVINGS):
    return SimpleNamespace(id=ME, pseudo_id="P-ME", account_type=kind, created_at=None, bank=None)


def tx(amount, minutes, incoming=True, ref=None):
    _n[0] += 1
    return SimpleNamespace(
        id=uuid.uuid4(), transaction_ref=ref or f"TX-{_n[0]}", amount=Decimal(str(amount)),
        timestamp=T0 + timedelta(minutes=minutes), status=TransactionStatus.POSTED,
        channel=PaymentChannel.UPI,
        sender_account_id=OTHER if incoming else ME, receiver_account_id=ME if incoming else OTHER,
    )


def test_struct_fires_on_three_credits_near_threshold():
    txs = [tx(49000, 0), tx(48500, 300), tx(49900, 600)]
    res = PatternDetector.detect_structuring(acct(), txs)
    assert res["detected"] and res["code"] == "MM-STRUCT"
    assert len(res["indicator"]["evidence"]) == 3
    assert "below it" in res["indicator"]["evidence"][0]
    assert res["evidence"]["credits"][0]["distance_to_threshold"] == "1000.00"
    assert RULES["MM-STRUCT"]["calibration"] == "configurable default, calibrate on data"


def test_struct_needs_three_credits_in_24h_and_near_the_threshold():
    assert not PatternDetector.detect_structuring(acct(), [tx(49000, 0), tx(48500, 60)])["detected"]
    assert not PatternDetector.detect_structuring(acct(), [tx(39000, 0), tx(39000, 60), tx(39000, 120)])["detected"]
    spread = [tx(49000, 0), tx(48500, 800), tx(49900, 1600)]
    assert not PatternDetector.detect_structuring(acct(), spread)["detected"]
    at_limit = [tx(50000, 0), tx(50000, 10), tx(50000, 20)]
    assert not PatternDetector.detect_structuring(acct(), at_limit)["detected"]


def test_round_needs_four_transactions():
    assert not PatternDetector.detect_round_amounts(acct(), [tx(5000, 0), tx(7000, 5), tx(2000, 9)])["detected"]
    four = [tx(5000, 0), tx(7000, 5), tx(2000, 9), tx(3000, 12)]
    res = PatternDetector.detect_round_amounts(acct(), four)
    assert res["detected"] and res["rule"]["family"] == "behaviour"
    mixed = four[:2] + [tx(1234.56, 20), tx(777, 25)]
    assert not PatternDetector.detect_round_amounts(acct(), mixed)["detected"]


def test_passthrough_ratio_never_exceeds_one():
    credits = [tx(10000, 0), tx(10000, 5), tx(10000, 10)]
    out = tx(30000, 20, incoming=False)
    res = PatternDetector.detect_rapid_passthrough(acct(), credits + [out])
    assert res["detected"]
    assert all(m["passthrough_ratio"] <= 1.0 for m in res["evidence"])
    assert sum(m["outgoing_total"] for m in res["evidence"]) <= 30000

    one_debit = PatternDetector.detect_rapid_passthrough(acct(), credits + [tx(10000, 20, incoming=False)])
    assert [m["incoming_tx_ref"] for m in one_debit["evidence"]] == [credits[0].transaction_ref]


def test_dwell_lists_only_debits_with_allocation():
    credits = [tx(10000, 0), tx(10000, 5)]
    txs = credits + [tx(10000, 10, incoming=False), tx(10000, 12, incoming=False)]
    res = PatternDetector.detect_short_dwell(acct(), txs)
    assert len(res["evidence"]["matches"]) == 2
    assert all(Decimal(m["forwarded_amount"]) <= Decimal("10000.00") for m in res["evidence"]["matches"])
    overspill = PatternDetector.detect_short_dwell(acct(), credits[:1] + [tx(4000, 10, incoming=False)])
    assert not overspill["detected"]


def test_breakdown_points_sum_to_score():
    txs = [tx(49000, 0), tx(48500, 30), tx(49900, 60), tx(49000, 90, incoming=False),
           tx(48500, 100, incoming=False), tx(49900, 110, incoming=False)]
    res = AssessmentService.assess_account(acct(), Decimal("20000"), txs)
    codes = {b["code"] for b in res["breakdown"]}
    assert {"MM-STRUCT", "MM-PASS", "MM-DWELL"} <= codes
    assert res["risk_points"] == min(100, sum(b["points"] for b in res["breakdown"]))
    assert res["rules_version"] == RULES_VERSION == "rules-v1"
    assert res["band"] in {"Low", "Medium", "High", "Critical"}
    assert all({"code", "label", "points", "family", "observed", "threshold", "evidence_refs"} <= set(b)
               for b in res["breakdown"])


def test_single_family_cannot_reach_critical():
    one_family = [
        {"code": c, "label": c, "points": RULES[c]["weight"], "family": "flow"}
        for c in ("MM-PASS", "MM-FANIN", "MM-FANOUT", "MM-STRUCT")
    ]
    scored = score_breakdown(one_family)
    assert scored["risk_points"] >= 75 and scored["band"] == "High"
    two = one_family + [{"code": "MM-CYCLE", "label": "c", "points": 25, "family": "linkage"}]
    assert score_breakdown(two)["band"] == "Critical"
    assert score_breakdown(two * 3)["risk_points"] == 100
