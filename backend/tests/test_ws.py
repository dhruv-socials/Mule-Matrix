"""Tests for WebSocket endpoints and real-time broadcasting."""

import asyncio
from decimal import Decimal
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.main import app
from app.models.case import Case
from app.routers.cases import list_cases, run_case_trace
from app.routers.identity import submit_identity_request, review_identity_request
from app.routers.simulator import execute_simulated_transfer, SimulatorTransferRequest
from app.schemas.identity import IdentityRequestCreate, IdentityReview
from app.schemas.trace import TraceRequest
from app.ws.connection_manager import ConnectionManager, manager


def test_connection_manager_units():
    """Test ConnectionManager connect, disconnect, and broadcast helpers."""
    cm = ConnectionManager()
    assert cm.room_count("test_room") == 0

    # Test sync broadcast without crash
    cm.broadcast_sync("test_room", {"type": "TEST"})
    cm.broadcast_global_sync({"type": "GLOBAL_TEST"})


def test_websocket_ping_pong():
    """Test WebSocket ping/pong connectivity on endpoints."""
    client = TestClient(app)

    with client.websocket_connect("/ws/global") as ws:
        ws.send_text("ping")
        resp = ws.receive_text()
        assert resp == "pong"

    with client.websocket_connect("/ws/identity") as ws:
        ws.send_text("ping")
        resp = ws.receive_text()
        assert resp == "pong"

    with client.websocket_connect("/ws/investigation/test-case-id") as ws:
        ws.send_text("ping")
        resp = ws.receive_text()
        assert resp == "pong"


def test_simulator_transfer_broadcast(db: Session):
    """Test that simulated transfer completes and executes broadcast without error."""
    client = TestClient(app)
    with client.websocket_connect("/ws/global") as ws:
        # Trigger transfer
        payload = SimulatorTransferRequest(
            sender_pseudo_id="PSEUDO-VIC-01",
            receiver_pseudo_id="PSEUDO-MULE-01",
            amount=Decimal("1500.00"),
            description="Test WS live transfer",
        )
        res = execute_simulated_transfer(payload=payload, db=db)
        assert res["status"] == "success"

        # Receive broadcast on the open websocket
        event = ws.receive_json()
        assert event["type"] == "TRANSACTION_FIRED"
        assert event["payload"]["sender"] == "PSEUDO-VIC-01"
        assert event["payload"]["receiver"] == "PSEUDO-MULE-01"
        assert event["payload"]["amount"] == 1500.0


def test_trace_broadcast(db: Session):
    """Test that running a trace sends TRACE_STARTED and TRACE_COMPLETED on the case channel."""
    client = TestClient(app)
    cases = list_cases(db=db)
    assert len(cases) > 0
    case_id = str(cases[0].id)

    with client.websocket_connect(f"/ws/investigation/{case_id}") as ws:
        trace_req = TraceRequest(allocation_policy="FIFO", direction="FORWARD", max_hops=10)
        trace_run = run_case_trace(case_id=cases[0].id, payload=trace_req, db=db)
        assert trace_run.status.value == "COMPLETED"

        event_start = ws.receive_json()
        assert event_start["type"] == "TRACE_STARTED"

        event_complete = ws.receive_json()
        assert event_complete["type"] == "TRACE_COMPLETED"
        assert event_complete["payload"]["status"] == "COMPLETED"
        assert "nodes" in event_complete["payload"]
        assert "edges" in event_complete["payload"]


def test_identity_review_broadcast(db: Session):
    """Test that approving an identity request broadcasts IDENTITY_DECISION."""
    client = TestClient(app)
    cases = list_cases(db=db)
    case_id = cases[0].id

    with client.websocket_connect("/ws/identity") as ws_id, client.websocket_connect(f"/ws/investigation/{case_id}") as ws_case:
        req = submit_identity_request(
            payload=IdentityRequestCreate(
                case_id=case_id,
                account_pseudo_id="PSEUDO-MULE-01",
                requested_by="lead_investigator",
                justification="Testing live WS approval.",
            ),
            db=db,
        )

        review = IdentityReview(
            status="APPROVED",
            reviewed_by="compliance_lead",
            review_notes="Approved for demo.",
            disclosed_fields=["real_name", "phone"],
        )
        approved = review_identity_request(request_id=req.id, payload=review, db=db)
        assert approved.status.value == "APPROVED"

        # Check broadcast on identity room
        # First could be IDENTITY_REQUEST_CREATED if caught
        event1 = ws_id.receive_json()
        if event1["type"] == "IDENTITY_REQUEST_CREATED":
            event1 = ws_id.receive_json()
        assert event1["type"] == "IDENTITY_DECISION"
        assert event1["payload"]["pseudo_id"] == "PSEUDO-MULE-01"
        assert event1["payload"]["decision"] == "APPROVED"

