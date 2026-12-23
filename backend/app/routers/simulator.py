"""Simulator API router — interactive bank simulation controls."""

import asyncio
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session, lazyload

from app.config import settings
from app.database import Base, get_db, get_engine
from app.models.account import Account
from app.models.bank import Bank
from app.models.fund_lot import FundLot, LotStatus
from app.models.transaction import PaymentChannel, Transaction, TransactionStatus
from app.schemas.provenance import TamperRequest, TamperResponse
from app.services.audit_service import AuditService
from app.services.provenance_engine import quantize_amount
from app.services.seed_data import seed_database
from app.services.transaction_service import TransactionService
from app.ws.connection_manager import manager as ws_manager

router = APIRouter()


def require_demo_reset_enabled() -> None:
    """Block destructive demo endpoints on deployments that disable them."""
    if not settings.allow_demo_reset:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Demo reset is disabled on this deployment",
        )


class SimulatorTransferRequest(BaseModel):
    sender_pseudo_id: str
    receiver_pseudo_id: str
    amount: Decimal
    channel: PaymentChannel = PaymentChannel.UPI
    description: Optional[str] = "Simulated net-banking transfer"


@router.get("/status")
def get_simulator_status(db: Session = Depends(get_db)):
    """Get banking simulator state summary."""
    bank_count = db.query(Bank).count()
    acc_count = db.query(Account).count()
    tx_count = db.query(Transaction).count()
    total_balance = sum((acc.current_balance for acc in db.query(Account).all()), Decimal("0.00"))

    return {
        "is_active": True,
        "banks_count": bank_count,
        "accounts_count": acc_count,
        "transactions_count": tx_count,
        "total_simulated_liquidity": float(total_balance),
        "status": "OPERATIONAL",
    }


@router.post("/seed", dependencies=[Depends(require_demo_reset_enabled)])
def trigger_seed(db: Session = Depends(get_db)):
    """Seed the database with synthetic banking data if not already populated."""
    res = seed_database(db)
    return res


@router.post("/reset", dependencies=[Depends(require_demo_reset_enabled)])
def reset_simulation(db: Session = Depends(get_db)):
    """Reset all tables and re-seed the standard demo dataset."""
    engine = get_engine()
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)

    res = seed_database(db)
    AuditService.log(
        db=db,
        actor="system_admin",
        action="SIMULATION_RESET_AND_RESEEDED",
        details=res,
    )
    return {"message": "Simulation reset and re-seeded successfully.", "details": res}


@router.post("/transfer")
def execute_simulated_transfer(
    payload: SimulatorTransferRequest,
    db: Session = Depends(get_db),
):
    """Execute a simulated transfer between two pseudonymous accounts."""
    sender = db.query(Account).filter(Account.pseudo_id == payload.sender_pseudo_id).first()
    receiver = db.query(Account).filter(Account.pseudo_id == payload.receiver_pseudo_id).first()

    if not sender:
        raise HTTPException(status_code=404, detail=f"Sender account '{payload.sender_pseudo_id}' not found.")
    if not receiver:
        raise HTTPException(status_code=404, detail=f"Receiver account '{payload.receiver_pseudo_id}' not found.")

    tx = TransactionService.create_transaction(
        db=db,
        sender_account_id=sender.id,
        receiver_account_id=receiver.id,
        amount=payload.amount,
        timestamp=datetime.now(timezone.utc),
        channel=payload.channel,
        status=TransactionStatus.POSTED,
        description=payload.description,
    )

    AuditService.log(
        db=db,
        actor="bank_simulator",
        action="SIMULATED_TRANSFER_EXECUTED",
        target_type="transaction",
        target_id=str(tx.id),
        details={
            "sender": sender.pseudo_id,
            "receiver": receiver.pseudo_id,
            "amount": float(tx.amount),
            "channel": tx.channel.value,
        },
    )

    result = {
        "status": "success",
        "transaction_ref": tx.transaction_ref,
        "sender_balance_after": float(sender.current_balance),
        "receiver_balance_after": float(receiver.current_balance),
    }

    # Broadcast to all global WS subscribers (simulator ticker — Idea #2)
    ws_manager.broadcast_global_sync({
        "type": "TRANSACTION_FIRED",
        "payload": {
            "transaction_ref": tx.transaction_ref,
            "sender": sender.pseudo_id,
            "receiver": receiver.pseudo_id,
            "amount": float(tx.amount),
            "channel": tx.channel.value,
            "timestamp": tx.timestamp.isoformat(),
            "description": tx.description or "",
        },
    })

    return result


TAMPER_DELTA = Decimal("1.00")


@router.post(
    "/tamper",
    response_model=TamperResponse,
    dependencies=[Depends(require_demo_reset_enabled)],
)
def simulate_tamper(payload: TamperRequest, db: Session = Depends(get_db)):
    """Demo tool only: alter one stored fund lot block to show that verification catches it.

    Adds 1.00 to the lot's stored amount without re-hashing the block, the way a direct
    database edit would. POST /api/trace-runs/{run_id}/verify then reports this lot as the
    first broken block. Audited as TAMPER_SIMULATED. Re-run the trace (or reset the
    simulator) to get clean blocks back.
    """
    lot = db.query(FundLot).options(lazyload("*")).filter(FundLot.id == payload.lot_id).first()
    if lot is None:
        raise HTTPException(status_code=404, detail="Fund lot not found.")

    previous = quantize_amount(lot.attributed_amount)
    tampered = quantize_amount(previous + TAMPER_DELTA)
    lot.attributed_amount = tampered
    if lot.status == LotStatus.ACTIVE:
        # A leaf holds its whole amount; keep the edit internally consistent.
        lot.remaining_amount = quantize_amount(lot.remaining_amount + TAMPER_DELTA)
    lot_ref, run_id = lot.lot_ref, lot.trace_run_id
    db.flush()

    AuditService.log(
        db=db,
        actor="bank_simulator",
        action="TAMPER_SIMULATED",
        target_type="fund_lot",
        target_id=str(payload.lot_id),
        details={
            "lot_ref": lot_ref,
            "trace_run_id": str(run_id) if run_id else None,
            "previous_amount": str(previous),
            "tampered_amount": str(tampered),
            "note": "Demo tool: stored amount changed without re-hashing the block.",
        },
    )
    return TamperResponse(
        lot_id=payload.lot_id,
        lot_ref=lot_ref,
        trace_run_id=run_id,
        previous_amount=previous,
        tampered_amount=tampered,
        note=(
            "Demo tool: the stored amount was changed by +1.00 without re-hashing the block. "
            "Verification of this run now fails at this lot."
        ),
    )
