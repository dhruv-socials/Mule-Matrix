"""Reports API: STR draft (JSON or goAML-shaped XML) and the evidence pack ZIP.

Mounted at /api. Both read one trace run of a case: ?run_id= when given (it must belong
to the case), else the latest COMPLETED run. Reports are pseudonymous unless the caller
passes ?requester= and holds an approved identity request for an account in this case.
"""

from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse, Response
from sqlalchemy.orm import Session, lazyload

from app.database import get_db
from app.models.case import Case
from app.routers.cases import _resolve_run
from app.services.audit_service import AuditService
from app.services.evidence_pack import build_evidence_pack
from app.services.str_report import DRAFT_LABEL, ReportError, build_report, to_goaml_xml

router = APIRouter()


def _case_and_run(db: Session, case_id: UUID, run_id: Optional[UUID]):
    case = db.query(Case).options(lazyload("*")).filter(Case.id == case_id).first()
    if case is None:
        raise HTTPException(status_code=404, detail="Case not found.")
    run = _resolve_run(db, case_id, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Case has no completed trace run yet.")
    return case, run


@router.get("/cases/{case_id}/report")
def get_str_report(
    case_id: UUID,
    format: Literal["json", "goaml_xml"] = Query("json"),
    run_id: Optional[UUID] = None,
    requester: Optional[str] = Query(None, max_length=100),
    db: Session = Depends(get_db),
):
    """Suspicious transaction report draft for one trace run. Draft for review, not a filed report."""
    case, run = _case_and_run(db, case_id, run_id)
    case_ref, resolved_run_id = case.case_ref, run.id
    try:
        report = build_report(db, case, run, requester=requester)
    except ReportError as exc:
        raise HTTPException(status_code=409, detail=str(exc))

    AuditService.log(
        db=db,
        actor=requester or "investigator",
        action="STR_DRAFT_GENERATED",
        target_type="trace_run",
        target_id=str(resolved_run_id),
        details={
            "case_ref": case_ref,
            "format": format,
            "merkle_root": report["trace"]["integrity"]["merkle_root"] if report["trace"]["integrity"] else None,
            "identity_disclosure": report["identity_disclosure"]["mode"],
            "accounts_disclosed": report["identity_disclosure"]["accounts_disclosed"],
        },
    )

    stem = f"str-draft-{case_ref}-{str(resolved_run_id)[:8]}"
    headers = {"X-Report-Status": DRAFT_LABEL}
    if format == "goaml_xml":
        headers["Content-Disposition"] = f'inline; filename="{stem}.xml"'
        return Response(content=to_goaml_xml(report), media_type="application/xml", headers=headers)
    return JSONResponse(content=report, headers=headers)


@router.get("/cases/{case_id}/evidence-pack")
def get_evidence_pack(
    case_id: UUID,
    run_id: Optional[UUID] = None,
    requester: Optional[str] = Query(None, max_length=100),
    db: Session = Depends(get_db),
):
    """ZIP with trail.json, transactions.csv, report.json, manifest.json and a section 63
    certificate template. Audited as EVIDENCE_EXPORTED with the manifest hash."""
    case, run = _case_and_run(db, case_id, run_id)
    case_ref, resolved_run_id, merkle_root = case.case_ref, run.id, run.merkle_root
    try:
        pack = build_evidence_pack(db, case, run, requester=requester)
    except ReportError as exc:
        raise HTTPException(status_code=409, detail=str(exc))

    AuditService.log(
        db=db,
        actor=requester or "investigator",
        action="EVIDENCE_EXPORTED",
        target_type="trace_run",
        target_id=str(resolved_run_id),
        details={
            "case_ref": case_ref,
            "merkle_root": merkle_root,
            "manifest_sha256": pack.manifest_sha256,
            "files": {f["name"]: f["sha256"] for f in pack.manifest["files"]},
            "identity_disclosure": pack.manifest["identity_disclosure"],
        },
    )
    return Response(
        content=pack.content,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{pack.filename}"',
            "X-Manifest-SHA256": pack.manifest_sha256,
        },
    )
