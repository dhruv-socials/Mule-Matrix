from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from app.database import get_db
from app.main import app
from app.models.audit import AuditEvent
from app.models.case import Case
from app.services.timeutil import add_working_days, str_due_status


@pytest.fixture
def client(db):
    app.dependency_overrides[get_db] = lambda: db
    yield TestClient(app)
    app.dependency_overrides.pop(get_db, None)


@pytest.fixture
def case(db):
    c = Case(case_ref="CASE-STR00001", title="t")
    db.add(c)
    db.commit()
    return c


def test_due_date_skips_weekend():
    friday = datetime(2025, 3, 7, 10, tzinfo=timezone.utc)
    assert add_working_days(friday, 1) == datetime(2025, 3, 10, 10, tzinfo=timezone.utc)
    assert add_working_days(friday, 7).weekday() < 5


def test_due_date_skips_holiday():
    d = datetime(2025, 8, 14, tzinfo=timezone.utc)
    assert add_working_days(d, 1).day == 18


def test_due_status():
    due = datetime(2025, 3, 10, tzinfo=timezone.utc)
    assert str_due_status(due, datetime(2025, 3, 1, tzinfo=timezone.utc)) == "on_track"
    assert str_due_status(due, datetime(2025, 3, 7, tzinfo=timezone.utc)) == "due_soon"
    assert str_due_status(due, datetime(2025, 3, 11, tzinfo=timezone.utc)) == "overdue"
    assert str_due_status(due, datetime(2025, 3, 11, tzinfo=timezone.utc), due) == "filed"


def test_not_file_needs_reason(client, case):
    r = client.patch(f"/api/cases/{case.id}/str-decision", json={"actor": "po", "decision": "NOT_FILE", "reason": "  "})
    assert r.status_code == 422


def test_decision_audited_and_in_detail(client, case, db):
    r = client.patch(
        f"/api/cases/{case.id}/str-decision",
        json={"actor": "po", "decision": "FILE", "suspicion_formed_at": "2025-03-07T10:00:00+00:00"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["decision"] == "FILE"
    assert body["str_due_at"].startswith("2025-03-18")
    assert db.query(AuditEvent).filter(AuditEvent.action == "STR_DECISION_RECORDED").count() == 1
    detail = client.get(f"/api/cases/{case.id}").json()
    assert detail["str_status"]["decision"] == "FILE"


def test_list_bounds(client):
    assert client.get("/api/cases?limit=0").status_code == 422
    assert client.get("/api/cases?limit=501").status_code == 422
    assert client.get("/api/cases?offset=-1").status_code == 422
    assert client.get("/api/cases?limit=500").status_code == 200
