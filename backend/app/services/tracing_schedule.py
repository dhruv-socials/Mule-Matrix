"""Forensic tracing schedule: one row per fund lot, in chronological order, with the
payment reference and the block hashes, as a CSV or JSON table."""

import csv
import io
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional
from uuid import UUID

from app.models.transaction import Transaction
from app.services.provenance_view import RunView
from app.services.timeutil import as_utc

IST = timezone(timedelta(hours=5, minutes=30))
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")

SCHEDULE_COLUMNS = (
    "seq", "timestamp_ist", "hop", "from_pseudo", "to_pseudo", "channel", "payment_ref",
    "amount", "parent_lot_ref", "lot_ref", "lot_kind", "policy", "parent_hash", "block_hash",
)
AMOUNT_COLUMNS = ("amount",)


def neutralise(value: Any) -> Any:
    """Prefix text that a spreadsheet would read as a formula with an apostrophe."""
    if isinstance(value, str) and value.startswith(FORMULA_PREFIXES):
        return "'" + value
    return value


def to_ist_iso(ts: Optional[datetime]) -> Optional[str]:
    if ts is None:
        return None
    return as_utc(ts).astimezone(IST).replace(microsecond=0).isoformat()


def payment_refs(view: RunView) -> Dict[UUID, Optional[str]]:
    """Payment reference (UTR/RRN) of every source transaction of the run's lots."""
    ids = list(view.txs.keys())
    if not ids:
        return {}
    rows = view.db.query(Transaction.id, Transaction.payment_reference).filter(Transaction.id.in_(ids)).all()
    return {row[0]: row[1] for row in rows}


def build_schedule(view: RunView) -> List[Dict[str, Any]]:
    refs = payment_refs(view)
    order = {lot.id: i for i, lot in enumerate(view.preorder())}
    entries = []
    for lot in view.preorder():
        block = view.block(lot, with_children=False)
        ts = block["timestamp"]
        entries.append((as_utc(ts) if ts else datetime.min.replace(tzinfo=timezone.utc), order[lot.id], lot, block))
    entries.sort(key=lambda e: (e[0], e[1]))

    policy = view.run.allocation_policy.value
    rows: List[Dict[str, Any]] = []
    for seq, (_, _, lot, block) in enumerate(entries, start=1):
        parent = view.by_id.get(lot.parent_lot_id) if lot.parent_lot_id else None
        tx = view.txs.get(lot.source_transaction_id) if lot.source_transaction_id else None
        rows.append({
            "seq": seq,
            "timestamp_ist": to_ist_iso(block["timestamp"]),
            "hop": block["hop"],
            "from_pseudo": block["from_pseudo_id"],
            "to_pseudo": block["account_pseudo_id"],
            "channel": block["channel"],
            "payment_ref": refs.get(tx.id) if tx else None,
            "amount": block["amount"],
            "parent_lot_ref": parent.lot_ref if parent else None,
            "lot_ref": lot.lot_ref,
            "lot_kind": lot.lot_kind,
            "policy": policy,
            "parent_hash": lot.parent_hash,
            "block_hash": lot.block_hash,
        })
    return rows


def schedule_csv(view: RunView) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(SCHEDULE_COLUMNS)
    for row in build_schedule(view):
        writer.writerow([
            "" if row[c] is None
            else (str(row[c]) if c in AMOUNT_COLUMNS or c in ("seq", "hop") else neutralise(str(row[c])))
            for c in SCHEDULE_COLUMNS
        ])
    return buf.getvalue().encode("utf-8")
