"""Case Pydantic schemas."""

from datetime import datetime
from decimal import Decimal
from typing import List, Optional
from uuid import UUID
from typing import Literal
from pydantic import BaseModel, ConfigDict
from app.models.case import CaseStatus
from app.schemas.origin import OriginResponse


class CaseBase(BaseModel):
    title: str
    description: Optional[str] = None


class CaseCreate(CaseBase):
    seed_transaction_id: Optional[UUID] = None
    seed_transaction_ref: Optional[str] = None
    origin_amount: Optional[Decimal] = None
    created_by: str = "investigator"


class CaseUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    status: Optional[CaseStatus] = None


class StrDecisionUpdate(BaseModel):
    actor: str
    decision: Literal["FILE", "NOT_FILE", "PENDING"]
    reason: Optional[str] = None
    suspicion_formed_at: Optional[datetime] = None
    principal_officer: Optional[str] = None
    filed_at: Optional[datetime] = None
    fiu_ack_ref: Optional[str] = None


class StrStatus(BaseModel):
    decision: str = "PENDING"
    reason: Optional[str] = None
    suspicion_formed_at: Optional[datetime] = None
    str_due_at: Optional[datetime] = None
    due_status: str = "on_track"
    principal_officer: Optional[str] = None
    filed_at: Optional[datetime] = None
    fiu_ack_ref: Optional[str] = None


class CaseResponse(CaseBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    case_ref: str
    status: CaseStatus
    created_by: str
    created_at: datetime
    updated_at: datetime
    origins: List[OriginResponse] = []
    trace_count: int = 0
    str_status: Optional[StrStatus] = None
