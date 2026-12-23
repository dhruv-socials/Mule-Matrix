"""Method statement, STR decision block, goAML escaping, filename safety and pack verification."""

import io
import json
import xml.etree.ElementTree as ET
import zipfile

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.main import app
from app.models.audit import AuditEvent
from app.models.case import Case
from app.models.trace_run import AllocationPolicy
from app.services.trace_engine import TraceEngine


def _setup(db: Session, policy=AllocationPolicy.FIFO):
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").one()
    run = TraceEngine.execute_trace(db=db, case=case, origin=case.origins[0], policy=policy)
    return case.id, run.id


def test_method_statement_per_policy(db: Session):
    case_id, run_id = _setup(db, AllocationPolicy.LIBR)
    res = TestClient(app).get(f"/api/trace-runs/{run_id}/method-statement")
    assert res.status_code == 200
    ms = res.json()
    assert ms["policy"] == "LIBR"
    assert "Roscoe" in ms["legal_basis"] and "Hallett" in ms["legal_basis"]
    assert {a["policy"] for a in ms["alternatives"]} == {"FIFO", "LIFO", "PROPORTIONAL"}
    codes = {c["code"] for c in ms["caveats"]}
    assert {"NOT_PROOF", "NOT_LEGAL_ADVICE"} <= codes
    texts = " ".join(c["text"] for c in ms["caveats"])
    assert "not proof of an offence" in texts and "not legal advice" in texts


def test_method_statement_404(db: Session):
    res = TestClient(app).get("/api/trace-runs/00000000-0000-0000-0000-000000000000/method-statement")
    assert res.status_code == 404


def test_report_has_method_and_decision(db: Session):
    case_id, run_id = _setup(db)
    report = TestClient(app).get(f"/api/cases/{case_id}/report").json()
    assert report["method_statement"]["policy"] == "FIFO"
    assert "Clayton" in report["method_statement"]["legal_basis"]
    assert "Method and limitations" in report["grounds_of_suspicion"]["narrative"]
    assert set(report["str_decision"]) == {
        "decision", "reason", "suspicion_formed_at", "str_due_at",
        "principal_officer", "filed_at", "fiu_ack_ref",
    }


def test_goaml_comment_and_escaping(db: Session):
    case_id, run_id = _setup(db)
    case = db.query(Case).filter(Case.id == case_id).one()
    case.case_ref = "CASE-<&>\"'x"
    db.commit()
    res = TestClient(app).get(f"/api/cases/{case_id}/report?format=goaml_xml")
    assert res.status_code == 200
    assert b"not validated against the FIU-IND FINnet 2.0 schema" in res.content
    root = ET.fromstring(res.content)
    assert "CASE-<&>\"'x" in root.find("entity_reference").text
    assert b"CASE-<&>" not in res.content


def test_filename_sanitised(db: Session):
    case_id, run_id = _setup(db)
    case = db.query(Case).filter(Case.id == case_id).one()
    case.case_ref = 'X";\r\nEvil: 1/../é'
    db.commit()
    client = TestClient(app)
    for url in (f"/api/cases/{case_id}/report?format=goaml_xml", f"/api/cases/{case_id}/evidence-pack"):
        disp = client.get(url).headers["content-disposition"]
        name = disp.split('filename="', 1)[1].rstrip('"')
        assert name and all(c.isalnum() or c in "._-" for c in name)


def _pack(client, case_id):
    return client.get(f"/api/cases/{case_id}/evidence-pack").content


def test_verify_pack_ok_tampered_missing_extra(db: Session):
    case_id, _ = _setup(db)
    client = TestClient(app)
    data = _pack(client, case_id)
    res = client.post("/api/reports/evidence-pack/verify", content=data, headers={"content-type": "application/zip"})
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True and body["missing"] == [] and "certificate_part_a.txt" in body["extra"] and "manifest.json" not in body["extra"]
    assert all(f["ok"] and f["expected"] == f["actual"] for f in body["files"])

    src = zipfile.ZipFile(io.BytesIO(data))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for n in src.namelist():
            if n == "trail.json":
                continue
            content = src.read(n)
            if n == "report.json":
                content += b" "
            z.writestr(n, content)
        z.writestr("stray.txt", b"x")
    bad = client.post("/api/reports/evidence-pack/verify", content=out.getvalue()).json()
    assert bad["ok"] is False
    assert bad["missing"] == ["trail.json"]
    assert "stray.txt" in bad["extra"]
    assert [f["name"] for f in bad["files"] if not f["ok"]] == ["report.json"]

    db.expire_all()
    assert db.query(AuditEvent).filter(AuditEvent.action == "EVIDENCE_VERIFIED").count() == 2


def test_verify_rejects_non_zip(db: Session):
    client = TestClient(app)
    assert client.post("/api/reports/evidence-pack/verify", content=b"nope").status_code == 400
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("a.txt", b"1")
    assert client.post("/api/reports/evidence-pack/verify", content=out.getvalue()).status_code == 400
