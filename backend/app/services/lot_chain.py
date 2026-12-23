"""Recompute lot block hashes and Merkle roots from stored rows.

The pure hashing lives in services/block_hash.py; this module gathers the stored fields
each block hash covers. It reads with narrow column queries and never walks
FundLot.child_lots (a selectin self-relationship that would load the whole subtree).
"""

from typing import Dict, List, Optional, Tuple
from uuid import UUID

from sqlalchemy.orm import Session

from app.models.account import Account
from app.models.fund_lot import FundLot
from app.models.origin import Origin
from app.models.trace_run import TraceRun
from app.models.transaction import Transaction
from app.services import block_hash as bh


def _pseudo(db: Session, account_id: Optional[UUID]) -> Optional[str]:
    if account_id is None:
        return None
    row = db.query(Account.pseudo_id).filter(Account.id == account_id).first()
    return row[0] if row else None


def _tx(db: Session, tx_id: Optional[UUID]) -> Optional[Tuple]:
    if tx_id is None:
        return None
    return (
        db.query(
            Transaction.transaction_ref,
            Transaction.sender_account_id,
            Transaction.receiver_account_id,
            Transaction.timestamp,
        )
        .filter(Transaction.id == tx_id)
        .first()
    )


def seed_parent_hash(db: Session, origin: Origin) -> Optional[str]:
    """Hash of the origin's seed event: the parent_hash of every root block of the origin."""
    tx = _tx(db, origin.seed_transaction_id)
    if tx is None:
        return None
    ref, sender_id, receiver_id, ts = tx
    return bh.seed_hash(
        origin_ref=origin.origin_ref,
        seed_tx_ref=ref,
        from_pseudo=_pseudo(db, sender_id),
        to_pseudo=_pseudo(db, receiver_id),
        amount=origin.origin_amount,
        ts=ts,
    )


def tx_label(lot_kind: str, transfer_ref: Optional[str]) -> str:
    """The block's "tx" field: the transfer ref for TRANSFER blocks, else the lot kind."""
    if lot_kind == "TRANSFER":
        return transfer_ref or ""
    return lot_kind


def recompute_block_hash(db: Session, lot: FundLot, run: Optional[TraceRun] = None) -> Optional[str]:
    """Recompute a lot's block hash from its stored fields. None for unhashed legacy lots.

    Uses the stored parent_hash; whether that matches the parent's block_hash is a
    separate link check.
    """
    if lot.lot_kind is None or lot.event_at is None:
        return None
    if run is None and lot.trace_run_id is not None:
        run = db.query(TraceRun).filter(TraceRun.id == lot.trace_run_id).first()
    tx = _tx(db, lot.source_transaction_id) if lot.lot_kind in ("SEED", "TRANSFER") else None
    from_pseudo = _pseudo(db, tx[1]) if tx else None
    return bh.block_hash(
        run_id=lot.trace_run_id,
        lot_ref=lot.lot_ref,
        parent_hash=lot.parent_hash,
        tx=tx_label(lot.lot_kind, tx[0] if tx else None),
        from_pseudo=from_pseudo,
        to_pseudo=_pseudo(db, lot.current_account_id),
        amount=lot.attributed_amount,
        hop=lot.hop_count,
        ts=lot.event_at,
        policy=run.allocation_policy.value if run is not None else None,
    )


def run_lots(db: Session, run_id: UUID) -> List[FundLot]:
    return db.query(FundLot).filter(FundLot.trace_run_id == run_id).all()


def leaf_lots_in_order(lots: List[FundLot]) -> List[FundLot]:
    """Leaf lots of one run's tree in Merkle order (see block_hash.leaf_order)."""
    by_id: Dict[UUID, FundLot] = {lot.id: lot for lot in lots}
    children: Dict[UUID, List[UUID]] = {}
    root_id = None
    for lot in lots:
        if lot.parent_lot_id is None or lot.parent_lot_id not in by_id:
            root_id = lot.id
        else:
            children.setdefault(lot.parent_lot_id, []).append(lot.id)
    if root_id is None:
        return []
    order = bh.leaf_order(
        root_id, children,
        amount_of=lambda i: by_id[i].attributed_amount,
        ref_of=lambda i: by_id[i].lot_ref,
    )
    return [by_id[i] for i in order]


def recompute_merkle_root(db: Session, run_id: UUID) -> Optional[str]:
    """Merkle root over the stored block hashes of the run's leaves, in Merkle order."""
    leaves = leaf_lots_in_order(run_lots(db, run_id))
    if any(lot.block_hash is None for lot in leaves):
        return None
    return bh.merkle_root([lot.block_hash for lot in leaves])
