"""Identity API router — bank-controlled identity resolution workflow."""

from typing import List, Optional
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.account import Account
from app.models.identity import IdentityRequest, RequestStatus
from app.schemas.identity import (
    IdentityDisclosure,
    IdentityRequestCreate,
    IdentityRequestResponse,
    IdentityReview,
)
from app.services.identity_service import (
    IdentityConflict,
    IdentityError,
    IdentityForbidden,
    IdentityNotFound,
    IdentityService,
)
from app.ws.connection_manager import manager as ws_manager

router = APIRouter()


def _http_error(exc: IdentityError) -> HTTPException:
    code = {
        IdentityNotFound: status.HTTP_404_NOT_FOUND,
        IdentityConflict: status.HTTP_409_CONFLICT,
        IdentityForbidden: status.HTTP_403_FORBIDDEN,
    }.get(type(exc), status.HTTP_400_BAD_REQUEST)
    return HTTPException(status_code=code, detail=str(exc))


def _to_request_response(req: IdentityRequest) -> IdentityRequestResponse:
    """Request metadata only. Identity values are served by the audited disclosure endpoint."""
    acc = req.account
    return IdentityRequestResponse(
        id=req.id,
        case_id=req.case_id,
        account_id=req.account_id,
        account_pseudo_id=acc.pseudo_id if acc else None,
        requested_by=req.requested_by,
        justification=req.justification,
        status=req.status,
        reviewed_by=req.reviewed_by,
        review_notes=req.review_notes,
        disclosed_fields=req.disclosed_fields,
        requested_at=req.requested_at,
        reviewed_at=req.reviewed_at,
    )


@router.get("/requests", response_model=List[IdentityRequestResponse])
def list_identity_requests(
    case_id: Optional[UUID] = None,
    status: Optional[RequestStatus] = None,
    db: Session = Depends(get_db),
):
    """List identity resolution requests with approval status."""
    requests = IdentityService.list_requests(db, case_id=case_id, status=status)
    return [_to_request_response(r) for r in requests]


@router.post("/requests", response_model=IdentityRequestResponse, status_code=status.HTTP_201_CREATED)
def submit_identity_request(
    payload: IdentityRequestCreate,
    db: Session = Depends(get_db),
):
    """Submit a purpose-bound identity resolution request."""
    account_id = payload.account_id
    if not account_id and payload.account_pseudo_id:
        acc = db.query(Account).filter(Account.pseudo_id == payload.account_pseudo_id).first()
        if not acc:
            raise HTTPException(status_code=404, detail=f"Account '{payload.account_pseudo_id}' not found.")
        account_id = acc.id

    if not account_id:
        raise HTTPException(status_code=400, detail="Account ID or pseudo ID required.")

    try:
        req = IdentityService.create_request(
            db=db,
            case_id=payload.case_id,
            account_id=account_id,
            requested_by=payload.requested_by,
            justification=payload.justification,
        )
    except IdentityError as exc:
        raise _http_error(exc)

    # Broadcast new request creation to reviewer channel
    acc = req.account
    event_payload = {
        "type": "IDENTITY_REQUEST_CREATED",
        "payload": {
            "request_id": str(req.id),
            "case_id": str(req.case_id),
            "pseudo_id": acc.pseudo_id if acc else None,
            "requested_by": req.requested_by,
            "justification": req.justification,
        },
    }
    ws_manager.broadcast_sync("identity", event_payload)
    if req.case_id:
        ws_manager.broadcast_sync(str(req.case_id), event_payload)

    return _to_request_response(req)


@router.get("/requests/{request_id}", response_model=IdentityRequestResponse)
def get_identity_request(
    request_id: UUID,
    db: Session = Depends(get_db),
):
    """Get single identity request and disclosed identity payload if approved."""
    req = db.query(IdentityRequest).filter(IdentityRequest.id == request_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="Identity request not found.")
    return _to_request_response(req)


@router.get("/requests/{request_id}/disclosure", response_model=IdentityDisclosure)
def get_identity_disclosure(
    request_id: UUID,
    viewer: str = Query(..., min_length=1, description="Investigator viewing the disclosure; must be the requester."),
    db: Session = Depends(get_db),
):
    """Release the approved identity fields to the requesting investigator. Each call is audited."""
    try:
        fields = IdentityService.get_disclosed_identity(db, request_id, actor=viewer)
    except IdentityError as exc:
        raise _http_error(exc)
    if fields is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Disclosure is available only to the requester of an approved request.",
        )
    req = db.query(IdentityRequest).filter(IdentityRequest.id == request_id).first()
    return IdentityDisclosure(
        request_id=request_id,
        account_pseudo_id=req.account.pseudo_id if req and req.account else None,
        viewer=viewer,
        fields=fields,
    )


@router.put("/requests/{request_id}/review", response_model=IdentityRequestResponse)
def review_identity_request(
    request_id: UUID,
    payload: IdentityReview,
    db: Session = Depends(get_db),
):
    """Approve or reject identity disclosure request (Reviewer / Bank Officer role)."""
    req = db.query(IdentityRequest).filter(IdentityRequest.id == request_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="Identity request not found.")

    try:
        updated_req = IdentityService.review_request(
            db=db,
            request_id=request_id,
            reviewer=payload.reviewed_by,
            status=payload.status,
            review_notes=payload.review_notes,
            disclosed_fields=list(payload.disclosed_fields),
        )
    except IdentityError as exc:
        raise _http_error(exc)

    # Broadcast identity decision to all subscribers (Idea #3)
    acc = updated_req.account
    decision_event = {
        "type": "IDENTITY_DECISION",
        "payload": {
            "request_id": str(updated_req.id),
            "case_id": str(updated_req.case_id),
            "pseudo_id": acc.pseudo_id if acc else None,
            "decision": updated_req.status.value,
            "disclosed_fields": updated_req.disclosed_fields or [],
            "reviewer": payload.reviewed_by,
            "review_notes": payload.review_notes or "",
        },
    }
    ws_manager.broadcast_sync("identity", decision_event)
    if updated_req.case_id:
        ws_manager.broadcast_sync(str(updated_req.case_id), decision_event)

    return _to_request_response(updated_req)
