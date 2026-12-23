"""Account assessment Pydantic schemas."""

from datetime import datetime
from decimal import Decimal
from typing import Any, List, Optional
from uuid import UUID
from pydantic import BaseModel, ConfigDict, model_validator
from app.models.assessment import AssessmentCategory
from app.services.pattern_detector import RULES_VERSION, breakdown_from_indicators, score_breakdown


class Indicator(BaseModel):
    """An explainable red-flag indicator, e.g. MM-PASS, with the lines that triggered it."""

    code: str
    label: str
    source: str
    evidence: List[str] = []
    points: Optional[int] = None
    family: Optional[str] = None
    observed: Optional[Any] = None
    threshold: Optional[Any] = None
    evidence_refs: Optional[List[str]] = None


class BreakdownItem(BaseModel):
    """One row of the explainable score: what fired, its weight, and what was observed."""

    code: str
    label: str
    points: int
    family: str
    observed: Optional[Any] = None
    threshold: Optional[Any] = None
    evidence_refs: List[str] = []


class AccountAssessmentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    trace_run_id: UUID
    account_id: UUID
    account_pseudo_id: Optional[str] = None
    bank_code: Optional[str] = None
    bank_name: Optional[str] = None
    account_type: Optional[str] = None
    category: AssessmentCategory
    confidence_score: float
    behavioral_score: float
    temporal_score: float
    graph_score: float
    fund_score: float
    relationship_score: float
    evidence: Optional[Any] = None
    attributed_amount: Decimal
    attributed_fraction: float
    # Indicator codes (e.g. ["MM-PASS", "MM-DWELL"]); the full objects are in indicators.
    patterns_detected: Optional[List[str]] = None
    indicators: List[Indicator] = []
    breakdown: Optional[List[BreakdownItem]] = None
    risk_points: Optional[int] = None
    rules_version: Optional[str] = None
    band: Optional[str] = None
    created_at: datetime

    @model_validator(mode="after")
    def _fill_breakdown(self):
        """Use the breakdown recorded with the run; older runs get one derived from their
        indicators with the current rules."""
        if self.breakdown is None:
            recorded = next(
                (e for e in self.evidence or [] if isinstance(e, dict) and e.get("dimension") == "RULE_BREAKDOWN"),
                None,
            )
            if recorded:
                self.breakdown = [BreakdownItem(**row) for row in recorded.get("breakdown", [])]
                self.rules_version = recorded.get("rules_version")
            else:
                self.breakdown = [BreakdownItem(**row) for row in breakdown_from_indicators(
                    [i.model_dump() for i in self.indicators]
                )]
                self.rules_version = RULES_VERSION
        if self.risk_points is None or self.band is None:
            scored = score_breakdown([b.model_dump() for b in self.breakdown])
            self.risk_points = scored["risk_points"]
            self.band = scored["band"]
        return self
