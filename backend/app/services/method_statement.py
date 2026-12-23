"""Method statement for a trace run: the attribution rule used, its legal footing, and
the limits of the result. Text is a draft aid for the investigator, not legal advice."""

from collections import defaultdict
from decimal import Decimal
from typing import Any, Dict, List, Optional

from app.services.provenance_view import RunView

ZERO = Decimal("0.00")

POLICIES: Dict[str, Dict[str, str]] = {
    "FIFO": {
        "legal_basis": (
            "First-in-first-out: Devaynes v Noble, Clayton's Case (1816). In a running account, "
            "payments out are appropriated to the earliest payments in."
        ),
        "when_appropriate": (
            "A single running account where deposits are mixed and no tracing rule is otherwise "
            "agreed, and where the earliest credits are the ones under claim."
        ),
    },
    "LIFO": {
        "legal_basis": (
            "Last-in-first-out has no judicial endorsement as a general rule for tracing. It is used "
            "here as an investigative heuristic."
        ),
        "when_appropriate": (
            "Fast pass-through accounts where the newest credit is the likeliest to be forwarded at once; "
            "treat the result as a lead, not a proprietary finding."
        ),
    },
    "PROPORTIONAL": {
        "legal_basis": (
            "Rateable (pari passu) sharing of a mixed fund between contributors: Barlow Clowes "
            "International v Vaughan (1992)."
        ),
        "when_appropriate": (
            "Innocent and tainted money are commingled and contributors should share the loss and the "
            "remaining balance in proportion to their contributions."
        ),
    },
    "LIBR": {
        "legal_basis": (
            "Lowest intermediate balance rule: James Roscoe (Bolton) Ltd v Winder (1915). It builds on "
            "Re Hallett's Estate (1880), the presumption that a trustee spends his own money first."
        ),
        "when_appropriate": (
            "A wrongdoer's account holds both own and claimed money and the claimant is to be "
            "protected up to the lowest balance the account reached after the credit."
        ),
    },
}

ALTERNATIVE_NOTES = {
    "FIFO": "Oldest credits leave first; ordering by timestamp decides the result.",
    "LIFO": "Newest credits leave first; heuristic only.",
    "PROPORTIONAL": "Every debit carries the tainted share of the balance at that moment.",
    "LIBR": "Own money is spent first; tainted money moves only once the balance falls below it.",
}


def _caveat(code: str, text: str, lot_refs: Optional[List[str]] = None) -> Dict[str, Any]:
    out: Dict[str, Any] = {"code": code, "text": text}
    if lot_refs:
        out["lot_refs"] = lot_refs
    return out


def _data_caveats(view: RunView) -> List[Dict[str, Any]]:
    caveats: List[Dict[str, Any]] = []
    run = view.run
    lots = view.preorder()

    by_tx: Dict[Any, List[str]] = defaultdict(list)
    for lot in lots:
        if lot.source_transaction_id is not None:
            by_tx[lot.source_transaction_id].append(lot.lot_ref)
    groups: Dict[Any, set] = defaultdict(set)
    for tx_id in by_tx:
        tx = view.txs.get(tx_id)
        if tx is None or tx.timestamp is None:
            continue
        groups[(tx.sender_id, tx.timestamp)].add(tx_id)
    tied = [tx_ids for tx_ids in groups.values() if len(tx_ids) > 1]
    if tied:
        refs = sorted({ref for tx_ids in tied for t in tx_ids for ref in by_tx[t]})
        caveats.append(_caveat(
            "TIMESTAMP_TIES",
            "Several debits of one traced account share the same timestamp, so their order is not "
            "established by the records and the attribution between them depends on a tie-break.",
            refs,
        ))

    atm = [
        view.by_id[ep.lot_id].lot_ref
        for ep in view.endpoints.values()
        if getattr(ep.category, "value", ep.category) == "ATM_WITHDRAWAL" and ep.lot_id in view.by_id
    ]
    if atm:
        caveats.append(_caveat(
            "CASH_EXIT",
            "Funds left as ATM or cash withdrawals. The documentary chain ends there; where the cash "
            "went next is not shown by bank records.",
            sorted(atm),
        ))

    leaves = view.leaves()
    attributed = sum((Decimal(lot.attributed_amount) for lot in leaves), ZERO)
    residual = Decimal(view.origin_amount) - attributed
    if residual > ZERO:
        caveats.append(_caveat(
            "RESIDUAL",
            f"INR {residual} of the origin amount is not attributed to any traced account.",
        ))

    hop = sorted(lot.lot_ref for lot in leaves if lot.lot_kind == "HOP_LIMIT")
    if hop:
        caveats.append(_caveat(
            "HOP_LIMIT",
            f"The trace stopped at the limit of {run.max_hops} hops; money may have moved further.",
            hop,
        ))
    if run.min_amount is not None and Decimal(run.min_amount) > ZERO:
        caveats.append(_caveat(
            "DE_MINIMIS",
            f"Transfers carrying less than INR {Decimal(run.min_amount):.2f} were not followed; "
            "their value is shown as retained.",
        ))
    return caveats


def build_method_statement(view: RunView, db=None) -> Dict[str, Any]:
    """Method statement for the run in view. db is accepted for symmetry with other builders."""
    policy = view.run.allocation_policy.value
    info = POLICIES[policy]
    caveats = _data_caveats(view)
    caveats.append(_caveat("NOT_PROOF", "Red-flag indicators are grounds for suspicion, not proof of an offence."))
    caveats.append(_caveat("NOT_LEGAL_ADVICE", "Draft for investigator review, not legal advice."))
    return {
        "policy": policy,
        "legal_basis": info["legal_basis"],
        "when_appropriate": info["when_appropriate"],
        "alternatives": [
            {"policy": p, "note": f"{ALTERNATIVE_NOTES[p]} {POLICIES[p]['legal_basis']}"}
            for p in POLICIES if p != policy
        ],
        "caveats": caveats,
    }
