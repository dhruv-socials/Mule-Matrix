"""Tracing schedule, CFCFRMS action list and the extra evidence pack files."""

import csv
import hashlib
import io
import json
import re
import uuid
import zipfile
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.main import app
from app.models.case import Case
from app.models.trace_run import AllocationPolicy, TraceRun
from app.services.cfcfrms_export import build_action_list
from app.services.provenance_view import RunView
from app.services.trace_engine import TraceEngine
from app.services.tracing_schedule import neutralise, schedule_csv


def _run(db: Session) -> TraceRun:
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").one()
    return TraceEngine.execute_trace(db=db, case=case, origin=case.origins[0], policy=AllocationPolicy.LIFO)


def test_neutralise():
    for bad in ("=1+1", "+1", "-1", "@x", "\tx", "\rx"):
        assert neutralise(bad) == "'" + bad
    assert neutralise("ABC") == "ABC" and neutralise("") == ""


def test_schedule_csv_and_json(db: Session):
    run = _run(db)
    run_id, root = run.id, run.merkle_root
    client = TestClient(app)
    res = client.get(f"/api/trace-runs/{run_id}/schedule")
    assert res.status_code == 200 and res.headers["content-type"].startswith("text/csv")
    disp = res.headers["content-disposition"]
    name = re.search(r'filename="([^"]+)"', disp).group(1)
    assert re.fullmatch(r"[A-Za-z0-9._-]+", name) and root[:12] in name and str(run_id)[:8] in name
    rows = list(csv.DictReader(io.StringIO(res.text)))
    assert rows[0]["lot_kind"] == "SEED" and rows[0]["timestamp_ist"].endswith("+05:30")
    assert [int(r["seq"]) for r in rows] == list(range(1, len(rows) + 1))
    stamps = [r["timestamp_ist"] for r in rows]
    assert stamps == sorted(stamps)
    assert all(r["block_hash"] for r in rows) and all(r["policy"] == "LIFO" for r in rows)
    assert any(r["payment_ref"].startswith("ATM/") for r in rows)

    js = client.get(f"/api/trace-runs/{run_id}/schedule?format=json")
    assert js.status_code == 200 and len(js.json()["rows"]) == len(rows)
    assert Decimal(js.json()["rows"][0]["amount"]) == Decimal("100000.00")


def test_schedule_errors(db: Session):
    client = TestClient(app)
    assert client.get(f"/api/trace-runs/{uuid.uuid4()}/schedule").status_code == 404
    assert client.get(f"/api/trace-runs/{uuid.uuid4()}/cfcfrms-export").status_code == 404
    run = _run(db)
    assert client.get(f"/api/trace-runs/{run.id}/schedule?format=xml").status_code == 422


def test_cfcfrms_export(db: Session):
    run = _run(db)
    run_id = run.id
    client = TestClient(app)
    res = client.get(f"/api/trace-runs/{run_id}/cfcfrms-export")
    assert res.status_code == 200
    actions = res.json()["actions"]
    assert actions
    kinds = {"HOLD", "TRAIL_UPDATE_ONLY", "VASP_HOLD_REQUEST", "CASH_WITHDRAWN", "MERCHANT_SETTLEMENT"}
    for a in actions:
        assert a["action_type"] in kinds
        assert a["notice_text"].startswith("DRAFT notice under s.94/s.106 BNSS")
        if a["action_type"] == "HOLD":
            assert Decimal(a["amount_to_hold"]) > 0
        else:
            assert Decimal(a["amount_to_hold"]) == 0
    assert len({a["account_pseudonym"] for a in actions}) == len(actions)
    assert any(a["action_type"] == "CASH_WITHDRAWN" for a in actions) or any(a["action_type"] == "HOLD" for a in actions)
    csv_res = client.get(f"/api/trace-runs/{run_id}/cfcfrms-export?format=csv")
    assert csv_res.status_code == 200
    assert len(list(csv.DictReader(io.StringIO(csv_res.text)))) == len(actions)

    view = RunView(db, db.get(TraceRun, run_id))
    held = sum(a["amount_to_hold"] for a in build_action_list(view))
    assert held <= Decimal("100000.00")


def test_pack_has_extra_files(db: Session):
    run = _run(db)
    case_id = run.case_id
    res = TestClient(app).get(f"/api/cases/{case_id}/evidence-pack")
    assert res.status_code == 200
    zf = zipfile.ZipFile(io.BytesIO(res.content))
    names = zf.namelist()
    for n in ("schedule.csv", "certificate_part_a.txt", "certificate_part_b.txt", "hash_report.txt", "certificate.txt"):
        assert n in names
    manifest = json.loads(zf.read("manifest.json"))
    extra = {f["name"]: f["sha256"] for f in manifest["extra_files"]}
    assert extra["schedule.csv"] == hashlib.sha256(zf.read("schedule.csv")).hexdigest()
    for n in ("certificate_part_a.txt", "certificate_part_b.txt"):
        text = zf.read(n).decode()
        assert "TEMPLATE - counsel to verify against the official Schedule before use" in text
        assert extra["schedule.csv"] in text
    assert "SHA-256" in zf.read("hash_report.txt").decode()
    assert extra["schedule.csv"] in zf.read("hash_report.txt").decode()
    assert "hash recomputed at" in zf.read("certificate_part_b.txt").decode().lower()
