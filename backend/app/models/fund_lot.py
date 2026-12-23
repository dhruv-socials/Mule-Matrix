"""FundLot model — CBDC-inspired provenance lot tracking suspicious-origin funds."""

import enum
import uuid
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import DateTime, Enum, ForeignKey, Integer, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class LotStatus(str, enum.Enum):
    ACTIVE = "ACTIVE"
    SPLIT = "SPLIT"
    CONSUMED = "CONSUMED"
    REVERSED = "REVERSED"
    RETRACTED = "RETRACTED"


class FundLot(Base):
    __tablename__ = "fund_lots"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    lot_ref: Mapped[str] = mapped_column(
        String(30), unique=True, nullable=False, index=True
    )
    origin_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("origins.id"), nullable=False
    )
    parent_lot_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("fund_lots.id"), nullable=True
    )
    # Lots split during a trace belong to that run, so every run starts from the full
    # origin amount and earlier runs stay intact. NULL marks the origin's untraced root lot.
    trace_run_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("trace_runs.id"), nullable=True, index=True
    )
    current_account_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("accounts.id"), nullable=False
    )
    attributed_amount: Mapped[Decimal] = mapped_column(
        Numeric(18, 2), nullable=False
    )
    remaining_amount: Mapped[Decimal] = mapped_column(
        Numeric(18, 2), nullable=False
    )
    status: Mapped[LotStatus] = mapped_column(
        Enum(LotStatus), default=LotStatus.ACTIVE
    )
    source_transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("transactions.id"), nullable=True
    )
    hop_count: Mapped[int] = mapped_column(Integer, default=0)
    # SEED (a run's root), TRANSFER, or a leaf that holds funds where they stopped:
    # RETAINED, HOP_LIMIT or CYCLE. NULL on lots created before hash-linked blocks.
    lot_kind: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # When the funds of this block arrived: the transfer's timestamp (the seed's for the
    # root); a leaf keeps its parent's arrival time. Part of the block hash.
    event_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Hash-linked blocks (services/block_hash.py). NULL for legacy, unhashed lots.
    block_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    parent_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    origin = relationship("Origin", back_populates="fund_lots", lazy="selectin")
    parent_lot = relationship(
        "FundLot", remote_side="FundLot.id", foreign_keys=[parent_lot_id], back_populates="child_lots", lazy="selectin"
    )
    child_lots = relationship(
        "FundLot", foreign_keys=[parent_lot_id], back_populates="parent_lot", lazy="selectin", overlaps="parent_lot"
    )
    current_account = relationship(
        "Account", back_populates="fund_lots", lazy="selectin"
    )
    source_transaction = relationship("Transaction", lazy="selectin")
    lineage_events = relationship(
        "LineageEvent", back_populates="lot", lazy="selectin"
    )
