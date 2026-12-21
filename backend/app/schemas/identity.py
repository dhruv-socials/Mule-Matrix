"""Identity request and resolution Pydantic schemas."""

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, model_validator
from app.models.identity import RequestStatus

# Bank-side identity fields a reviewer can release, one by one.
DisclosableField = Literal[
    "real_name",
    "real_account_number",
    "bank_branch",
    "phone",
    "email",
    "address",
    "id_type",
    "id_number",
]


class IdentityRequestCreate(BaseModel):
    case_id: UUID
    account_id: Optional[UUID] = None
    account_pseudo_id: Optional[str] = None
    requested_by: str = Field("investigator", min_length=1)
    justification: str = Field(min_length=1)


class IdentityReview(BaseModel):
    status: Literal[RequestStatus.APPROVED, RequestStatus.REJECTED]
    reviewed_by: str = Field("bank_reviewer", min_length=1)
    review_notes: Optional[str] = None
    # Least privilege: an approval names exactly the fields it releases, with no default set.
    disclosed_fields: List[DisclosableField] = []

    @model_validator(mode="after")
    def _approval_names_fields(self) -> "IdentityReview":
        if self.status == RequestStatus.APPROVED and not self.disclosed_fields:
            raise ValueError("An approval must list at least one field to disclose.")
        if self.status == RequestStatus.REJECTED:
            self.disclosed_fields = []
        return self


class IdentityDisclosure(BaseModel):
    request_id: UUID
    account_pseudo_id: Optional[str] = None
    viewer: str
    fields: Dict[str, Optional[str]]


class IdentityRequestResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    case_id: UUID
    account_id: UUID
    account_pseudo_id: Optional[str] = None
    requested_by: str
    justification: str
    status: RequestStatus
    reviewed_by: Optional[str] = None
    review_notes: Optional[str] = None
    disclosed_fields: Optional[List[str]] = None
    requested_at: datetime
    reviewed_at: Optional[datetime] = None
