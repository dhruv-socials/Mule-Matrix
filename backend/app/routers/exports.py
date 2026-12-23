"""Exports of one trace run: forensic tracing schedule and CFCFRMS action list.

Mounted at /api."""

import re
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse, Response
from sqlalchemy.orm import Session

from app.database import get_db
from app.routers.trace_runs import _hashed_view, _view
from app.services.cfcfrms_export import action_list_csv, build_action_list
from app.services.str_report import jsonable
from app.services.tracing_schedule import build_schedule, schedule_csv

router = APIRouter()


def _safe(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]", "_", text)


def _attachment(name: str) -> dict:
    return {"Content-Disposition": f'attachment; filename="{_safe(name)}"'}


@router.get("/trace-runs/{run_id}/schedule")
def get_tracing_schedule(
    run_id: UUID,
    format: Literal["csv", "json"] = "csv",
    db: Session = Depends(get_db),
):
    """Forensic tracing schedule: one row per fund lot, chronological."""
    view = _hashed_view(db, run_id)
    stem = f"tracing-schedule-{str(view.run.id)[:8]}-{(view.run.merkle_root or 'noroot')[:12]}"
    if format == "json":
        return JSONResponse(
            jsonable({"run_id": view.run.id, "merkle_root": view.run.merkle_root, "rows": build_schedule(view)}),
            headers=_attachment(stem + ".json"),
        )
    return Response(schedule_csv(view), media_type="text/csv; charset=utf-8", headers=_attachment(stem + ".csv"))


@router.get("/trace-runs/{run_id}/cfcfrms-export")
def get_cfcfrms_export(
    run_id: UUID,
    format: Literal["json", "csv"] = "json",
    db: Session = Depends(get_db),
):
    """Layer-wise action list in the I4C NCRP/CFCFRMS SOP shape (pseudonyms only, draft notices)."""
    view = _view(db, run_id)
    stem = f"cfcfrms-actions-{str(view.run.id)[:8]}-{(view.run.merkle_root or 'noroot')[:12]}"
    if format == "csv":
        return Response(action_list_csv(view), media_type="text/csv; charset=utf-8", headers=_attachment(stem + ".csv"))
    return JSONResponse(jsonable({
        "run_id": view.run.id,
        "label": "DRAFT",
        "actions": build_action_list(view),
    }))
