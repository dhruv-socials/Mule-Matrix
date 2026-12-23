"""Layer-wise action list in the shape of the I4C NCRP/CFCFRMS SOP: one row per account
holding or having passed on traced funds, with the action a bank should take.

Pseudonyms only. The notice text is a draft for the investigating officer to review."""

import csv
import io
from decimal import Decimal
from typing import Any, Dict, List, Optional
from uuid import UUID

from app.models.endpoint import EndpointCategory
from app.services.provenance_engine import quantize_amount
from app.services.provenance_view import MOVE_KINDS, RunView
from app.services.str_report import inr
from app.services.tracing_schedule import neutralise, payment_refs, to_ist_iso
from app.services.timeutil import as_utc

ZERO = Decimal("0.00")
DRAFT_NOTICE = "DRAFT notice under s.94/s.106 BNSS"
CRYPTO_WORDS = ("crypto", "vasp", "virtual asset", "exchange")

CSV_COLUMNS = (
    "layer_label", "bank_code", "account_pseudonym", "action_type", "amount_to_hold",
    "payment_refs", "first_credit_at", "policy", "rationale", "notice_text",
)


def _is_crypto(ep) -> bool:
    if ep.category not in (EndpointCategory.CROSS_BORDER, EndpointCategory.WALLET_TRANSFER, EndpointCategory.EXTERNAL_BANK):
        return False
    text = (ep.reason or "").lower()
    return any(w in text for w in CRYPTO_WORDS)


def build_action_list(view: RunView) -> List[Dict[str, Any]]:
    refs = payment_refs(view)
    holds = {h["account_id"]: h for h in view.holds()}
    policy = view.run.allocation_policy.value

    acc: Dict[UUID, Dict[str, Any]] = {}
    for lot in view.lots:
        if lot.lot_kind is not None and lot.lot_kind not in MOVE_KINDS:
            continue
        parent = view.by_id.get(lot.parent_lot_id) if lot.parent_lot_id else None
        if parent is not None and parent.current_account_id == lot.current_account_id:
            continue
        row = acc.setdefault(lot.current_account_id, {
            "layer": lot.hop_count + 1, "received": ZERO, "retained": ZERO, "refs": [], "first": None,
        })
        row["layer"] = min(row["layer"], lot.hop_count + 1)
        row["received"] += Decimal(lot.attributed_amount)
        for kid in view.children.get(lot.id, []):
            if not (kid.lot_kind in MOVE_KINDS or (kid.lot_kind is None and kid.current_account_id != lot.current_account_id)):
                row["retained"] += Decimal(kid.attributed_amount)
        tx = view.txs.get(lot.source_transaction_id) if lot.source_transaction_id else None
        ts = lot.event_at if lot.event_at is not None else (tx.timestamp if tx else None)
        if ts is not None and (row["first"] is None or as_utc(ts) < row["first"]):
            row["first"] = as_utc(ts)
    for lot in view.lots:
        tx = view.txs.get(lot.source_transaction_id) if lot.source_transaction_id else None
        row = acc.get(lot.current_account_id)
        if tx and row is not None:
            ref = refs.get(tx.id)
            if ref and ref not in row["refs"]:
                row["refs"].append(ref)

    exits: Dict[UUID, List[Any]] = {}
    for ep in view.endpoints.values():
        exits.setdefault(ep.account_id, []).append(ep)

    out: List[Dict[str, Any]] = []
    for account_id, row in acc.items():
        a = view.accounts.get(account_id)
        pseudo = a.pseudo_id if a else str(account_id)
        hold = holds.get(account_id)
        traced = quantize_amount(hold.get("traced_tainted_amount", row["retained"])) if hold else quantize_amount(row["retained"])
        residual = quantize_amount(min(hold["amount_to_hold"], traced)) if hold else ZERO
        eps = exits.get(account_id, [])
        cats = {ep.category for ep in eps}
        if residual > 0:
            action, rationale = "HOLD", "Traced tainted funds remain in the account; hold up to the traced amount."
        elif any(_is_crypto(ep) for ep in eps):
            action, rationale = "VASP_HOLD_REQUEST", "Funds left for a virtual asset service provider; request a hold there."
        elif EndpointCategory.ATM_WITHDRAWAL in cats:
            action, rationale = "CASH_WITHDRAWN", "Funds were withdrawn in cash; update the trail and seek ATM footage."
        elif EndpointCategory.MERCHANT_PAYMENT in cats:
            action, rationale = "MERCHANT_SETTLEMENT", "Funds went to a merchant; seek settlement details."
        else:
            action, rationale = "TRAIL_UPDATE_ONLY", "No traced funds remain; record the pass-through in the trail."
        ref_list = list(row["refs"])
        layer_n = hold.get("layer", row["layer"]) if hold else row["layer"]
        layer_label = (hold.get("layer_label") if hold else None) or f"Layer {layer_n}"
        notice = (
            f"{DRAFT_NOTICE}: hold {inr(residual)} in account {pseudo} ({a.bank_code if a else 'bank'}) "
            f"traced to the reported fraud, refs {', '.join(ref_list) if ref_list else 'n/a'}. "
            "Draft for officer review; not issued."
            if action == "HOLD" else
            f"{DRAFT_NOTICE}: no hold in account {pseudo}; action {action}, refs "
            f"{', '.join(ref_list) if ref_list else 'n/a'}. Draft for officer review; not issued."
        )
        out.append({
            "layer": layer_n,
            "layer_label": layer_label,
            "bank_code": a.bank_code if a else None,
            "account_pseudonym": pseudo,
            "action_type": action,
            "amount_to_hold": residual,
            "payment_refs": ref_list,
            "first_credit_at": to_ist_iso(row["first"]),
            "policy": policy,
            "rationale": rationale,
            "notice_text": notice,
            "draft": True,
        })
    out.sort(key=lambda r: (r["layer"], -r["amount_to_hold"], r["account_pseudonym"]))
    return out


def action_list_csv(view: RunView) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(CSV_COLUMNS)
    for r in build_action_list(view):
        writer.writerow([
            r["layer_label"], neutralise(r["bank_code"] or ""), neutralise(r["account_pseudonym"]), r["action_type"],
            str(r["amount_to_hold"]), neutralise("; ".join(r["payment_refs"])), r["first_credit_at"] or "",
            r["policy"], neutralise(r["rationale"]), neutralise(r["notice_text"]),
        ])
    return buf.getvalue().encode("utf-8")
