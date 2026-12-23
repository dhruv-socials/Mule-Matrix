"""Regression tests for identity review atomicity, demo-reset guard and pagination bounds."""

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.database import get_db
from app.main import app
from app.models.account import Account
from app.models.case import Case
from app.models.identity import IdentityRequest, RequestStatus
from app.services.identity_service import IdentityService


@pytest.fixture
def client(db):
    app.dependency_overrides[get_db] = lambda: db
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(get_db, None)


def _request(db, requester="investigator_lead"):
    case = db.query(Case).filter(Case.case_ref == "CASE-2026-001").first()
    mule = db.query(Account).filter(Account.pseudo_id == "PSEUDO-MULE-01").first()
    return IdentityService.create_request(db, case.id, mule.id, requester, "Purpose-bound test.")


def _review(client, req_id, reviewer, status, fields=("real_name",)):
    return client.put(
        f"/api/identity/requests/{req_id}/review",
        json={
            "reviewed_by": reviewer,
            "status": status,
            "review_notes": "n",
            "disclosed_fields": list(fields),
        },
    )


def test_second_review_conflicts_and_first_decision_stands(client, db):
    req = _request(db)
    first = _review(client, req.id, "officer_a", "APPROVED")
    assert first.status_code == 200
    second = _review(client, req.id, "officer_b", "REJECTED", fields=())
    assert second.status_code == 409

    db.expire_all()
    stored = db.query(IdentityRequest).filter(IdentityRequest.id == req.id).first()
    assert stored.status == RequestStatus.APPROVED
    assert stored.reviewed_by == "officer_a"


def test_self_approval_is_case_and_whitespace_insensitive(client, db):
    req = _request(db, requester="Alice")
    resp = _review(client, req.id, " alice", "APPROVED")
    assert resp.status_code == 403
    db.expire_all()
    assert db.query(IdentityRequest).get(req.id).status == RequestStatus.PENDING


@pytest.mark.parametrize("path", ["/api/simulator/reset", "/api/simulator/seed"])
def test_demo_endpoints_blocked_when_disabled(client, monkeypatch, path):
    monkeypatch.setattr(settings, "allow_demo_reset", False)
    resp = client.post(path)
    assert resp.status_code == 403
    assert resp.json()["detail"] == "Demo reset is disabled on this deployment"


def test_tamper_blocked_when_disabled(client, monkeypatch):
    monkeypatch.setattr(settings, "allow_demo_reset", False)
    resp = client.post(
        "/api/simulator/tamper", json={"lot_id": "00000000-0000-0000-0000-000000000000"}
    )
    assert resp.status_code == 403


@pytest.mark.parametrize("path", ["/api/accounts", "/api/transactions"])
@pytest.mark.parametrize("query", ["limit=0", "limit=-1", f"limit={10**9}", "offset=-1"])
def test_pagination_bounds_rejected(client, path, query):
    assert client.get(f"{path}?{query}").status_code == 422


@pytest.mark.parametrize("path", ["/api/accounts", "/api/transactions"])
def test_pagination_defaults_still_work(client, path):
    assert client.get(path).status_code == 200


def test_screening_candidates_still_work(client):
    body = client.get("/api/screening/candidates").json()
    assert body["total_flagged_candidates"] == len(body["candidates"])
    for cand in body["candidates"]:
        assert len(cand["potential_seeds"]) <= 5
