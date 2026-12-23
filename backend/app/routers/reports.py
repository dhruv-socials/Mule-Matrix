"""Reports API: STR draft (JSON or goAML-shaped XML) and the evidence pack ZIP.

Mounted at /api. Both read one trace run of a case: ?run_id= when given (it must belong
to the case), else the latest COMPLETED run. Reports are pseudonymous unless the caller
passes ?requester= and holds an approved identity request for an account in this case.
"""

import hashlib
import io
import json
import re
import zipfile
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response
from sqlalchemy.orm import Session, lazyload

from app.database import get_db
from app.models.case import Case
from app.models.trace_run import TraceRun
from app.routers.cases import _resolve_run
from app.services.audit_service import AuditService
from app.services.evidence_pack import build_evidence_pack
from app.services.method_statement import build_method_statement
from app.services.provenance_view import RunView
from app.services.str_report import DRAFT_LABEL, ReportError, build_report, to_goaml_xml

router = APIRouter()

_UNSAFE_FILENAME = re.compile(r"[^A-Za-z0-9._-]")


def safe_filename(name: str) -> str:
    """Filename limited to [A-Za-z0-9._-] so user data cannot break out of the header."""
    cleaned = _UNSAFE_FILENAME.sub("_", name).lstrip(".")
    return cleaned or "report"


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

    stem = safe_filename(f"str-draft-{case_ref}-{str(resolved_run_id)[:8]}")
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
            "Content-Disposition": f'attachment; filename="{safe_filename(pack.filename)}"',
            "X-Manifest-SHA256": pack.manifest_sha256,
        },
    )


@router.get("/trace-runs/{run_id}/method-statement")
def get_method_statement(run_id: UUID, db: Session = Depends(get_db)):
    """Attribution rule used by the run, its legal basis, alternatives and data-driven caveats."""
    run = db.query(TraceRun).options(lazyload("*")).filter(TraceRun.id == run_id).first()
    if run is None:
        raise HTTPException(status_code=404, detail="Trace run not found.")
    view = RunView(db, run)
    if view.root is None:
        raise HTTPException(status_code=409, detail=f"Trace run is {run.status.value} and has no lot tree.")
    return build_method_statement(view, db)


MAX_PACK_BYTES = 50 * 1024 * 1024


@router.post("/reports/evidence-pack/verify")
async def verify_evidence_pack(request: Request, db: Session = Depends(get_db)):
    """Recompute the SHA-256 of every file listed in manifest.json of an evidence pack ZIP
    sent as the raw request body (application/zip)."""
    body = await request.body()
    if len(body) > MAX_PACK_BYTES:
        raise HTTPException(status_code=413, detail="Evidence pack is too large.")
    try:
        archive = zipfile.ZipFile(io.BytesIO(body))
    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail="Request body is not a ZIP archive.")
    with archive:
        names = [n for n in archive.namelist() if not n.endswith("/")]
        if "manifest.json" not in names:
            raise HTTPException(status_code=400, detail="ZIP has no manifest.json.")
        try:
            manifest = json.loads(archive.read("manifest.json"))
            listed = [(f["name"], f["sha256"]) for f in manifest["files"]]
        except (ValueError, KeyError, TypeError):
            raise HTTPException(status_code=400, detail="manifest.json is not a valid evidence manifest.")

        files, missing = [], []
        for name, expected in listed:
            if name not in names:
                missing.append(name)
                continue
            actual = hashlib.sha256(archive.read(name)).hexdigest()
            files.append({"name": name, "expected": expected, "actual": actual, "ok": actual == expected})
        listed_names = {name for name, _ in listed} | {"manifest.json"}
        extra = sorted(n for n in names if n not in listed_names)
        manifest_sha256 = hashlib.sha256(archive.read("manifest.json")).hexdigest()

    ok = all(f["ok"] for f in files) and not missing
    AuditService.log(
        db=db,
        actor="investigator",
        action="EVIDENCE_VERIFIED",
        target_type="evidence_pack",
        target_id=manifest_sha256,
        details={
            "ok": ok,
            "manifest_sha256": manifest_sha256,
            "failed": [f["name"] for f in files if not f["ok"]],
            "missing": missing,
            "extra": extra,
        },
    )
    return {"ok": ok, "files": files, "missing": missing, "extra": extra}
