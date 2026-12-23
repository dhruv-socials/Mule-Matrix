"""STR report draft (JSON and goAML-shaped XML) and the evidence pack ZIP."""

import csv
import hashlib
import io
import json
import xml.etree.ElementTree as ET
import zipfile
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.main import app
from app.models.account import Account
from app.models.audit import AuditEvent
from app.models.case import Case
from app.models.fund_lot import FundLot
from app.models.identity import IdentityMapping, RequestStatus
from app.models.trace_run import AllocationPolicy, TraceRun, TraceStatus
from app.services import block_hash as bh
from app.services.identity_service import IdentityService
from app.services.str_report import DRAFT_LABEL, inr
from app.services.trace_engine import TraceEngine

REPORT_SECTIONS = {
    "report_type", "status", "label", "reporting_entity", "case", "origin", "trace",
    "subject_accounts", "transactions", "transaction_summary", "fund_flow", "endpoints",
    "red_flag_indicators", "grounds_of_suspicion", "holds", "identity_disclosure",
}
PACK_FILES = [
    "manifest.json", "trail.json", "transactions.csv", "report.json", "schedule.csv",
    "certificate.txt", "certificate_part_a.txt", "certificate_part_b.txt", "hash_report.txt",
]


def _case(db: Session) -> Case:
    return db.query(Case).filter(Case.case_ref == "CASE-2026-001").one()


def _trace(db: Session, policy=AllocationPolicy.LIFO) -> TraceRun:
    case = _case(db)
    return TraceEngine.execute_trace(db=db, case=case, origin=case.origins[0], policy=policy)


def _identity_values(db: Session):
    values = []
    for m in db.query(IdentityMapping).all():
        values += [m.real_name, m.real_account_number, m.phone, m.email, m.id_number]
    values.append("Synthetic Address 123")
    return [v for v in values if v]


def _assert_pseudonymous(text: str, db: Session):
    for value in _identity_values(db):
        assert value not in text, f"identity value leaked: {value}"
    for key in ("real_name", "real_account_number", "phone", "email", "id_number"):
        assert f'"{key}"' not in text


def _audit(db: Session, action: str):
    db.expire_all()
    return db.query(AuditEvent).filter(AuditEvent.action == action).order_by(AuditEvent.timestamp).all()


def _approve(db: Session, pseudo: str, requester: str, fields):
    case = _case(db)
    acc = db.query(Account).filter(Account.pseudo_id == pseudo).one()
    req = IdentityService.create_request(db, case.id, acc.id, requester, "Primary mule in reported trail.")
    IdentityService.review_request(db, req.id, "compliance_reviewer", RequestStatus.APPROVED, disclosed_fields=fields)
    return req


# ------------------------------------------------------------------ JSON draft

def test_report_json_has_required_sections_and_no_identity(db: Session):
    case_id = _case(db).id
    run = _trace(db)
    run_id = run.id
    client = TestClient(app)

    res = client.get(f"/api/cases/{case_id}/report")
    assert res.status_code == 200
    assert res.headers["x-report-status"] == DRAFT_LABEL
    report = res.json()
    assert REPORT_SECTIONS <= set(report)
    assert report["report_type"] == "STR" and report["status"] == "DRAFT"
    assert report["label"] == "Draft for review, not a filed report"
    assert report["trace"]["run_id"] == str(run_id)
    assert report["trace"]["reconciliation"]["is_balanced"] is True
    assert report["trace"]["integrity"]["verified"] is True
    assert report["origin"]["origin_amount"] == "100000.00"
    assert report["origin"]["seed_transaction"]["payment_reference"].isdigit()

    # Subject accounts are pseudonymous; the complainant is not a subject.
    pseudos = [s["pseudo_id"] for s in report["subject_accounts"]]
    assert "PSEUDO-VIC-01" not in pseudos and "PSEUDO-MULE-01" in pseudos
    assert all(s["kyc"]["status"] == "PSEUDONYMOUS" and s["kyc"]["fields"] is None for s in report["subject_accounts"])
    assert report["identity_disclosure"]["mode"] == "PSEUDONYMOUS"
    _assert_pseudonymous(res.text, db)

    # Transactions on the trail, amounts as strings, ATM as a cash withdrawal.
    refs = [t["transaction_ref"] for t in report["transactions"]]
    assert refs == ["TX-SEED-001", "TX-SPLIT-01", "TX-SPLIT-02", "TX-SPLIT-03", "TX-LAYER-01", "TX-ATM-01"]
    atm = report["transactions"][-1]
    assert atm["cash_withdrawal"] is True and atm["to"] is None and atm["layer"] == 3
    assert atm["from_pseudo_id"] == "PSEUDO-MULE-03" and atm["to_pseudo_id"] is None
    assert report["merkle_root"] == report["trace"]["integrity"]["merkle_root"] is not None
    assert all(isinstance(t["amount"], str) for t in report["transactions"])
    assert sum(Decimal(e["total"]) for e in report["endpoints"]) == Decimal("100000.00")

    # Indicators and grounds of suspicion come from the trace.
    codes = [f["code"] for f in report["red_flag_indicators"]]
    assert {"MM-PASS", "MM-DWELL", "MM-LAYER", "MM-NEWACC"} <= set(codes)
    assert all(f["evidence"] and f["source"] and f["accounts"] for f in report["red_flag_indicators"])
    gos = report["grounds_of_suspicion"]
    assert gos["suspicion_due_to"][0].startswith("Proceeds of crime")
    narrative = gos["narrative"]
    assert "INR 1,00,000.00" in narrative and "LIFO" in narrative and "TX-SEED-001" in narrative
    assert "PSEUDO-MULE-02 at CITI: INR 5,000.00" in narrative
    assert len(report["holds"]) == 1
    hold = report["holds"][0]
    assert {k: hold[k] for k in ("pseudo_id", "bank_code", "amount_to_hold", "basis", "current_balance")} == {
        "pseudo_id": "PSEUDO-MULE-02", "bank_code": "CITI", "amount_to_hold": "5000.00",
        "basis": "RETAINED_BALANCE", "current_balance": "5500.00",
    }
    assert hold["recommended_hold"] == "5000.00" and hold["over_freeze"] is True and hold["release_amount"] == "500.00"

    events = _audit(db, "STR_DRAFT_GENERATED")
    assert events and events[-1].details["format"] == "json" and events[-1].target_id == str(run_id)


def test_report_reads_the_requested_run(db: Session):
    case_id = _case(db).id
    first = _trace(db, AllocationPolicy.FIFO).id
    _trace(db, AllocationPolicy.LIBR)
    client = TestClient(app)
    assert client.get(f"/api/cases/{case_id}/report").json()["trace"]["allocation_policy"] == "LIBR"
    by_id = client.get(f"/api/cases/{case_id}/report", params={"run_id": str(first)}).json()
    assert by_id["trace"]["allocation_policy"] == "FIFO" and by_id["trace"]["run_id"] == str(first)


def test_report_errors(db: Session):
    case_id = _case(db).id
    client = TestClient(app)
    assert client.get(f"/api/cases/{case_id}/report").status_code == 404  # no run yet
    assert client.get(f"/api/cases/{case_id}/evidence-pack").status_code == 404
    assert client.get("/api/cases/00000000-0000-0000-0000-000000000000/report").status_code == 404
    assert client.get(f"/api/cases/{case_id}/report", params={"format": "pdf"}).status_code == 422

    case = _case(db)
    with pytest.raises(ValueError):
        TraceEngine.execute_trace(db=db, case=case, origin=case.origins[0], max_hops=-1)
    failed = db.query(TraceRun).filter(TraceRun.status == TraceStatus.FAILED).one()
    res = client.get(f"/api/cases/{case_id}/report", params={"run_id": str(failed.id)})
    assert res.status_code == 409
    assert client.get(f"/api/cases/{case_id}/evidence-pack", params={"run_id": str(failed.id)}).status_code == 409


def test_identity_only_for_the_approved_requester(db: Session):
    case_id = _case(db).id
    mapping_name = (
        db.query(IdentityMapping).join(Account, Account.id == IdentityMapping.account_id)
        .filter(Account.pseudo_id == "PSEUDO-MULE-01").one().real_name
    )
    _trace(db)
    _approve(db, "PSEUDO-MULE-01", "inv_a", ["real_name", "bank_branch"])
    client = TestClient(app)

    for requester in (None, "inv_b", "compliance_reviewer"):
        params = {"requester": requester} if requester else {}
        res = client.get(f"/api/cases/{case_id}/report", params=params)
        assert mapping_name not in res.text
        _assert_pseudonymous(res.text, db)
        assert res.json()["identity_disclosure"]["accounts_disclosed"] == []

    res = client.get(f"/api/cases/{case_id}/report", params={"requester": "inv_a"})
    report = res.json()
    subjects = {s["pseudo_id"]: s for s in report["subject_accounts"]}
    kyc = subjects["PSEUDO-MULE-01"]["kyc"]
    assert kyc["status"] == "DISCLOSED"
    assert kyc["fields"]["real_name"] == mapping_name
    assert set(kyc["fields"]) == {"real_name", "bank_branch"}  # only the approved fields
    assert all(s["kyc"]["status"] == "PSEUDONYMOUS" for p, s in subjects.items() if p != "PSEUDO-MULE-01")
    assert report["identity_disclosure"] == {
        "mode": "PARTIAL_DISCLOSURE",
        "accounts_disclosed": ["PSEUDO-MULE-01"],
        "note": report["identity_disclosure"]["note"],
    }
    access = _audit(db, "IDENTITY_DISCLOSURE_ACCESSED")
    assert access and access[-1].actor == "inv_a"

    xml = client.get(f"/api/cases/{case_id}/report", params={"format": "goaml_xml", "requester": "inv_a"}).text
    root = ET.fromstring(xml.encode("utf-8"))
    names = {el.text for el in root.iter("account_name")}
    assert names == {mapping_name}


# ------------------------------------------------------------------ goAML XML

def test_goaml_xml_parses_with_report_code_str(db: Session):
    case_id = _case(db).id
    _trace(db)
    res = TestClient(app).get(f"/api/cases/{case_id}/report", params={"format": "goaml_xml"})
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/xml")
    assert "Draft for review, not a filed report" in res.text
    _assert_pseudonymous(res.text, db)

    root = ET.fromstring(res.content)
    assert root.tag == "report"
    assert root.findtext("report_code") == "STR"
    assert root.findtext("rentity_id") and root.findtext("submission_date")
    assert root.findtext("reason").startswith(DRAFT_LABEL)
    txs = root.findall("transaction")
    assert [t.findtext("transactionnumber") for t in txs][0] == "TX-SEED-001"
    assert len(txs) == 6
    seed = txs[0]
    assert seed.findtext("amount_local") == "100000.00"
    assert seed.findtext("t_from/from_account/account") == "PSEUDO-VIC-01"
    assert seed.findtext("t_to/to_account/account") == "PSEUDO-MULE-01"
    assert seed.findtext("t_from/from_country") == "IN"
    atm = txs[-1]
    assert atm.findtext("t_to/to_funds_code") == "CASH" and atm.find("t_to/to_account") is None
    indicators = [el.text for el in root.findall("report_indicators/indicator")]
    assert "MM-PASS" in indicators and "MM-LAYER" in indicators
    assert root.find("account_name") is None and not list(root.iter("account_name"))


# ------------------------------------------------------------------ evidence pack

def _open_pack(res):
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/zip"
    return zipfile.ZipFile(io.BytesIO(res.content))


def test_evidence_pack_contents_and_manifest_hashes(db: Session):
    case_id = _case(db).id
    run = _trace(db)
    run_id, merkle_root = run.id, run.merkle_root
    res = TestClient(app).get(f"/api/cases/{case_id}/evidence-pack")
    zf = _open_pack(res)
    assert zf.namelist() == PACK_FILES
    assert "attachment" in res.headers["content-disposition"]

    manifest_bytes = zf.read("manifest.json")
    manifest = json.loads(manifest_bytes)
    manifest_sha = hashlib.sha256(manifest_bytes).hexdigest()
    assert res.headers["x-manifest-sha256"] == manifest_sha
    assert manifest["hash_algorithm"] == "SHA-256" and manifest["run_id"] == str(run_id)
    assert manifest["merkle_root"] == merkle_root
    assert [f["name"] for f in manifest["files"]] == ["trail.json", "transactions.csv", "report.json"]
    for f in manifest["files"]:
        data = zf.read(f["name"])
        assert hashlib.sha256(data).hexdigest() == f["sha256"]
        assert len(data) == f["bytes"]

    cert = zf.read("certificate.txt").decode("utf-8")
    assert cert.startswith("TEMPLATE - TO BE COMPLETED AND SIGNED")
    assert "SECTION 63" in cert and "BHARATIYA SAKSHYA ADHINIYAM, 2023" in cert
    assert manifest_sha in cert and "SHA-256" in cert and "PART A" in cert and "PART B" in cert
    for f in manifest["files"]:
        assert f["sha256"] in cert

    # trail.json: every block, and each leaf's proof checks against the Merkle root.
    trail = json.loads(zf.read("trail.json"))
    assert trail["merkle_root"] == merkle_root and trail["hashed"] is True
    assert trail["verification"]["verified"] is True
    assert len(trail["blocks"]) == db.query(FundLot).filter(FundLot.trace_run_id == run_id).count()
    assert trail["blocks"][0]["kind"] == "ROOT"
    for leaf in trail["leaves"]:
        assert bh.verify_proof(leaf["block_hash"], leaf["proof"], merkle_root)
    assert sum(Decimal(leaf["amount"]) for leaf in trail["leaves"]) == Decimal("100000.00")

    rows = list(csv.DictReader(io.StringIO(zf.read("transactions.csv").decode("utf-8"))))
    assert [r["transaction_ref"] for r in rows][0] == "TX-SEED-001" and len(rows) == 6
    assert rows[-1]["to_pseudo_id"] == "CASH" and rows[-1]["payment_reference"].startswith("ATM/")

    report = json.loads(zf.read("report.json"))
    assert REPORT_SECTIONS <= set(report) and report["label"] == DRAFT_LABEL
    for name in ("report.json", "trail.json", "transactions.csv", "manifest.json"):
        _assert_pseudonymous(zf.read(name).decode("utf-8"), db)

    events = _audit(db, "EVIDENCE_EXPORTED")
    assert len(events) == 1
    details = events[0].details
    assert details["manifest_sha256"] == manifest_sha and details["merkle_root"] == merkle_root
    assert details["files"] == {f["name"]: f["sha256"] for f in manifest["files"]}
    assert events[0].target_id == str(run_id)


def test_evidence_pack_records_a_failed_verification(db: Session):
    case_id = _case(db).id
    run = _trace(db)
    inner = (
        db.query(FundLot)
        .filter(FundLot.trace_run_id == run.id, FundLot.lot_kind == "TRANSFER")
        .order_by(FundLot.attributed_amount.desc())
        .first()
    )
    client = TestClient(app)
    assert client.post("/api/simulator/tamper", json={"lot_id": str(inner.id)}).status_code == 200
    zf = _open_pack(client.get(f"/api/cases/{case_id}/evidence-pack"))
    trail = json.loads(zf.read("trail.json"))
    assert trail["verification"]["verified"] is False
    report = json.loads(zf.read("report.json"))
    assert report["trace"]["integrity"]["verified"] is False
    assert "failed" in report["grounds_of_suspicion"]["narrative"]


def test_inr_formatting():
    assert inr(Decimal("100000")) == "INR 1,00,000.00"
    assert inr(Decimal("12345678.5")) == "INR 1,23,45,678.50"
    assert inr(Decimal("999")) == "INR 999.00"
    assert inr(Decimal("-5000")) == "INR -5,000.00"
