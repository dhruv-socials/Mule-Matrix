"""Explainable red-flag indicators for money-mule typologies.

Each detector returns its pattern result (pattern_id, score, the structured evidence the
screening page already shows) plus, when it fires, an indicator:

    {"code": "MM-PASS", "label": ..., "source": ..., "evidence": ["...", ...]}

Codes:
    MM-PASS    rapid pass-through (PATTERN_1)
    MM-FANIN   many distinct senders in a window (PATTERN_2)
    MM-FANOUT  many distinct receivers in a window (PATTERN_3)
    MM-LAYER   intermediary in a layering chain with low real retention (PATTERN_4)
    MM-CYCLE   round-tripping: funds return to an earlier account on the path (PATTERN_5)
    MM-DWELL   funds forwarded within N minutes of receipt (PATTERN_6)
    MM-NEWACC  account opened shortly before it starts moving money (PATTERN_7)
    MM-STRUCT  repeated credits just under a reporting/limit threshold (PATTERN_8)
    MM-ROUND   mostly round-thousand credits or debits (PATTERN_9)

One indicator on its own is not proof of mule activity (FATF; FinCEN FIN-2020-A003): the
assessment service weighs several indicators (RULES, rules-v1) and fund attribution before
it suggests a category, and a band above High needs indicators from two distinct families.

Ledger rules: only POSTED transactions count. An ATM withdrawal is recorded with the
account as both sender and receiver; it is a debit only, never a credit, so a cash-out
does not look like money arriving.
"""

from datetime import datetime, timedelta
from decimal import Decimal
from typing import Any, Dict, List, Optional, Sequence, Set
from uuid import UUID

from app.models.account import Account, AccountType
from app.models.transaction import PaymentChannel, Transaction, TransactionStatus
from app.services.timeutil import as_utc

ZERO = Decimal("0.00")

FATF_CEF = (
    "FATF/INTERPOL/Egmont Group, Illicit Financial Flows from Cyber-Enabled Fraud (2023), "
    "Annex A money-mule indicators"
)

RULES_VERSION = "rules-v1"
CALIBRATION_NOTE = "configurable default, calibrate on data"
FAMILIES = ("flow", "behaviour", "linkage", "profile")
BAND_CUTOFFS = ((75, "Critical"), (50, "High"), (25, "Medium"), (0, "Low"))
STRUCT_THRESHOLDS = {
    "PAN quoting": Decimal("50000"),
    "UPI P2P daily": Decimal("100000"),
    "CTR cash": Decimal("1000000"),
}

RULES: Dict[str, Dict[str, Any]] = {
    "MM-PASS": {
        "weight": 30, "family": "flow",
        "thresholds": {"max_delay_hours": 24.0, "min_passthrough_ratio": 0.70},
    },
    "MM-FANIN": {
        "weight": 15, "family": "flow",
        "thresholds": {"min_counterparties": 3, "window_hours": 48.0},
    },
    "MM-FANOUT": {
        "weight": 15, "family": "flow",
        "thresholds": {"min_counterparties": 3, "window_hours": 48.0},
    },
    "MM-LAYER": {
        "weight": 20, "family": "linkage",
        "thresholds": {"min_hops": 2, "max_retention": 0.30},
    },
    "MM-CYCLE": {
        "weight": 25, "family": "linkage",
        "thresholds": {"min_cycles": 1},
    },
    "MM-DWELL": {
        "weight": 20, "family": "behaviour",
        "thresholds": {"max_dwell_minutes": 60.0, "min_forward_ratio": 0.50},
    },
    "MM-NEWACC": {
        "weight": 10, "family": "profile",
        "thresholds": {"max_age_days": 30, "min_inflow": Decimal("10000.00")},
    },
    "MM-STRUCT": {
        "weight": 15, "family": "flow",
        "thresholds": {
            "min_credits": 3, "window_hours": 24.0,
            "lower_fraction": Decimal("0.80"), "upper_fraction": Decimal("0.9999"),
            "limits": STRUCT_THRESHOLDS,
        },
        "calibration": CALIBRATION_NOTE,
    },
    "MM-ROUND": {
        "weight": 10, "family": "behaviour",
        "thresholds": {"min_transactions": 4, "min_round_share": 0.60, "round_unit": Decimal("1000")},
        "calibration": CALIBRATION_NOTE,
    },
}

INDICATORS: Dict[str, Dict[str, str]] = {
    "MM-PASS": {
        "label": "Rapid pass-through",
        "source": f"{FATF_CEF}: rapid withdrawals or transfers after receiving funds, emptying the account",
    },
    "MM-FANIN": {
        "label": "Fan-in from many senders",
        "source": f"{FATF_CEF}: funds received from multiple unrelated senders and then moved on",
    },
    "MM-FANOUT": {
        "label": "Fan-out to many receivers",
        "source": f"{FATF_CEF}: funds split and sent to multiple accounts soon after receipt",
    },
    "MM-LAYER": {
        "label": "Layering chain intermediary",
        "source": (
            "FATF money laundering typologies (layering); MHA/I4C NCRP-CFCFRMS SOP (2026): "
            "layer-by-layer money trail"
        ),
    },
    "MM-CYCLE": {
        "label": "Round-tripping",
        "source": "FATF money laundering typologies (round-tripping): funds return to an earlier account",
    },
    "MM-DWELL": {
        "label": "Short dwell time",
        "source": f"{FATF_CEF}: funds forwarded or withdrawn within minutes of receipt",
    },
    "MM-NEWACC": {
        "label": "New account with high activity",
        "source": f"{FATF_CEF}: rapid activity soon after the account was opened",
    },
    "MM-STRUCT": {
        "label": "Threshold proximity (structuring)",
        "source": (
            "FinCEN FIN-2020-A003 / FATF structuring typology: repeated amounts just under a reporting "
            f"or limit threshold ({CALIBRATION_NOTE})"
        ),
    },
    "MM-ROUND": {
        "label": "Round-amount transactions",
        "source": (
            f"{FATF_CEF}: transfers in round amounts rather than the varied amounts of ordinary "
            f"payments ({CALIBRATION_NOTE})"
        ),
    },
}

PATTERN_CODES: Dict[str, str] = {
    "PATTERN_1_RAPID_PASSTHROUGH": "MM-PASS",
    "PATTERN_2_FAN_IN": "MM-FANIN",
    "PATTERN_3_FAN_OUT": "MM-FANOUT",
    "PATTERN_4_LAYERING": "MM-LAYER",
    "PATTERN_5_CIRCULAR_FLOW": "MM-CYCLE",
    "PATTERN_6_SHORT_DWELL": "MM-DWELL",
    "PATTERN_7_NEW_ACCOUNT": "MM-NEWACC",
    "PATTERN_8_STRUCTURING": "MM-STRUCT",
    "PATTERN_9_ROUND_AMOUNTS": "MM-ROUND",
}


def make_indicator(
    code: str,
    evidence: Sequence[str],
    *,
    points: Optional[int] = None,
    family: Optional[str] = None,
    observed: Optional[Any] = None,
    threshold: Optional[Any] = None,
    evidence_refs: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    """An indicator object. points/family/observed/threshold/evidence_refs are optional and
    only present when given; the stored trace indicators keep the four base keys."""
    meta = INDICATORS[code]
    out: Dict[str, Any] = {"code": code, "label": meta["label"], "source": meta["source"], "evidence": list(evidence)}
    extras = {
        "points": points, "family": family, "observed": observed, "threshold": threshold,
        "evidence_refs": list(evidence_refs) if evidence_refs is not None else None,
    }
    out.update({k: v for k, v in extras.items() if v is not None})
    return out


def _jsonable(value: Any) -> Any:
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    return value


def breakdown_item(
    code: str,
    observed: Any = None,
    threshold: Any = None,
    evidence_refs: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    """One scoring row for a fired indicator: the rule's weight is the points it adds."""
    rule = RULES[code]
    return {
        "code": code,
        "label": INDICATORS[code]["label"],
        "points": int(rule["weight"]),
        "family": rule["family"],
        "observed": _jsonable(observed),
        "threshold": _jsonable(threshold if threshold is not None else rule["thresholds"]),
        "evidence_refs": list(evidence_refs or []),
    }


def breakdown_from_indicators(indicators: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Scoring rows for stored indicators that carry no recorded breakdown (older runs)."""
    return [breakdown_item(i["code"]) for i in indicators if i.get("code") in RULES]


def score_breakdown(breakdown: Sequence[Dict[str, Any]]) -> Dict[str, Any]:
    """Sum of points capped at 100, and the band. The band cannot exceed High unless
    indicators from at least two distinct families fired."""
    points = min(100, sum(int(b["points"]) for b in breakdown))
    band = next(name for cutoff, name in BAND_CUTOFFS if points >= cutoff)
    if band == "Critical" and len({b["family"] for b in breakdown}) < 2:
        band = "High"
    return {"risk_points": points, "band": band, "rules_version": RULES_VERSION}


def indicator_codes(patterns_detected: Optional[Sequence[Any]]) -> List[str]:
    """Codes from a stored patterns_detected value (indicator objects, or legacy plain ids)."""
    out: List[str] = []
    for item in patterns_detected or []:
        if isinstance(item, dict):
            code = item.get("code")
        else:
            code = PATTERN_CODES.get(str(item), str(item))
        if code and code not in out:
            out.append(code)
    return out


def indicator_objects(patterns_detected: Optional[Sequence[Any]]) -> List[Dict[str, Any]]:
    """Indicator objects from a stored patterns_detected value. Legacy plain ids map to an
    indicator with no evidence lines (the run predates explainable indicators)."""
    out: List[Dict[str, Any]] = []
    for item in patterns_detected or []:
        if isinstance(item, dict) and item.get("code"):
            out.append({
                "code": item["code"],
                "label": item.get("label") or INDICATORS.get(item["code"], {}).get("label", item["code"]),
                "source": item.get("source") or INDICATORS.get(item["code"], {}).get("source", ""),
                "evidence": [str(e) for e in item.get("evidence") or []],
                **{k: item[k] for k in ("points", "family", "observed", "threshold", "evidence_refs") if k in item},
            })
        else:
            code = PATTERN_CODES.get(str(item))
            if code:
                out.append(make_indicator(code, []))
    return out


# ------------------------------------------------------------------ ledger helpers

def _money(value: Decimal) -> str:
    return f"INR {Decimal(value).quantize(Decimal('0.01'))}"


def _when(ts: datetime) -> str:
    return as_utc(ts).strftime("%Y-%m-%d %H:%M UTC")


def _minutes(delta: timedelta) -> str:
    mins = delta.total_seconds() / 60.0
    return f"{mins:.0f} min" if mins >= 1 else f"{delta.total_seconds():.0f} s"


def _count(n: int, noun: str) -> str:
    return f"{n} {noun}" if n == 1 else f"{n} {noun}s"


def _posted(transactions: Sequence[Transaction]) -> List[Transaction]:
    return [tx for tx in transactions if tx.status == TransactionStatus.POSTED]


def _is_self(tx: Transaction) -> bool:
    return tx.sender_account_id == tx.receiver_account_id


def credits(account_id: UUID, transactions: Sequence[Transaction]) -> List[Transaction]:
    """Posted credits to the account, oldest first (an ATM self-debit is not a credit)."""
    return sorted(
        (tx for tx in _posted(transactions) if tx.receiver_account_id == account_id and not _is_self(tx)),
        key=lambda tx: (as_utc(tx.timestamp), tx.transaction_ref),
    )


def debits(account_id: UUID, transactions: Sequence[Transaction]) -> List[Transaction]:
    """Posted debits from the account, oldest first (ATM cash withdrawals included)."""
    return sorted(
        (tx for tx in _posted(transactions) if tx.sender_account_id == account_id),
        key=lambda tx: (as_utc(tx.timestamp), tx.transaction_ref),
    )


def ledger_retention(account_id: UUID, transactions: Sequence[Transaction]) -> Optional[float]:
    """Share of the account's posted credits still in it after its posted debits, from its
    own ledger: max(0, credits - debits) / credits. None when it received nothing."""
    total_in = sum((tx.amount for tx in credits(account_id, transactions)), ZERO)
    if total_in <= ZERO:
        return None
    total_out = sum((tx.amount for tx in debits(account_id, transactions)), ZERO)
    return float(max(ZERO, total_in - total_out) / total_in)


def _max_distinct_in_window(
    txs: List[Transaction], counterparty, window: timedelta
) -> List[Transaction]:
    """The window of txs (by timestamp) with the most distinct counterparties."""
    best: List[Transaction] = []
    best_count = 0
    for i, start in enumerate(txs):
        end = as_utc(start.timestamp) + window
        group = [tx for tx in txs[i:] if as_utc(tx.timestamp) <= end]
        count = len({counterparty(tx) for tx in group})
        if count > best_count:
            best, best_count = group, count
    return best


def _refs(txs: Sequence[Transaction], limit: int = 6) -> str:
    refs = [tx.transaction_ref for tx in txs]
    more = len(refs) - limit
    return ", ".join(refs[:limit]) + (f" and {more} more" if more > 0 else "")


def _rule_row(code: str, observed: Any, threshold: Any, refs: Sequence[str]) -> Dict[str, Any]:
    """Scoring row for a detector result; used only when the detector fired."""
    return breakdown_item(code, observed, threshold, list(dict.fromkeys(refs)))


def allocate_debits(
    incoming: Sequence[Transaction], outgoing: Sequence[Transaction], window: timedelta
) -> Dict[UUID, List[Any]]:
    """Allocate each debit's amount to the credits it can have forwarded, oldest credit first.

    A debit at time t may serve a credit received at s with s <= t <= s + window. Each debit
    is spent once and each credit absorbs at most its own amount, so the forwarded total per
    credit never exceeds the credit. Returns credit id -> [(debit, allocated amount)] in
    debit order, with non-zero allocations only.
    """
    room = {tx.id: tx.amount for tx in incoming}
    out: Dict[UUID, List[Any]] = {}
    for debit in outgoing:
        left = debit.amount
        when = as_utc(debit.timestamp)
        for credit in incoming:
            if left <= ZERO:
                break
            start = as_utc(credit.timestamp)
            if credit.id == debit.id or not (start <= when <= start + window) or room[credit.id] <= ZERO:
                continue
            take = min(left, room[credit.id])
            room[credit.id] -= take
            left -= take
            out.setdefault(credit.id, []).append((debit, take))
    return out


class PatternDetector:
    @staticmethod
    def detect_rapid_passthrough(
        account: Account,
        transactions: List[Transaction],
        max_delay_hours: float = 24.0,
        min_passthrough_ratio: float = 0.70,
    ) -> Dict[str, Any]:
        """MM-PASS: the account receives funds and pays out most of that amount shortly after.

        Pass-through ratio = debit value allocated to the credit within max_delay_hours / credit,
        where each debit is allocated to credits oldest first and never counted twice (<= 1.0).
        """
        incoming = credits(account.id, transactions)
        outgoing = debits(account.id, transactions)

        allocation = allocate_debits(incoming, outgoing, timedelta(hours=max_delay_hours))
        matches, lines, refs = [], [], []
        for in_tx in incoming:
            used = allocation.get(in_tx.id)
            if not used or in_tx.amount <= ZERO:
                continue
            start = as_utc(in_tx.timestamp)
            relevant_out = [d for d, _ in used]
            total_out = sum((amt for _, amt in used), ZERO)
            ratio = float(total_out / in_tx.amount)
            delay = as_utc(relevant_out[0].timestamp) - start
            if ratio >= min_passthrough_ratio:
                matches.append({
                    "incoming_tx_ref": in_tx.transaction_ref,
                    "incoming_amount": float(in_tx.amount),
                    "incoming_time": start.isoformat(),
                    "outgoing_count": len(relevant_out),
                    "outgoing_total": float(total_out),
                    "passthrough_ratio": round(ratio, 4),
                    "delay_minutes": round(delay.total_seconds() / 60.0, 1),
                })
                refs.extend([in_tx.transaction_ref] + [d.transaction_ref for d in relevant_out])
                lines.append(
                    f"Credit {in_tx.transaction_ref} of {_money(in_tx.amount)} at {_when(start)}; "
                    f"debits of {_money(total_out)} ({ratio * 100:.1f}% of the credit) within {max_delay_hours:g} h, "
                    f"the first after {_minutes(delay)} ({_refs(relevant_out)})"
                )

        detected = len(matches) > 0
        return {
            "pattern_id": "PATTERN_1_RAPID_PASSTHROUGH",
            "code": "MM-PASS",
            "name": "Rapid pass-through",
            "detected": detected,
            "score": min(1.0, 0.4 + 0.6 * max((m["passthrough_ratio"] for m in matches), default=0.0)) if detected else 0.0,
            "evidence": matches,
            "indicator": make_indicator("MM-PASS", lines) if detected else None,
            "rule": _rule_row("MM-PASS", max((m["passthrough_ratio"] for m in matches), default=None), min_passthrough_ratio, refs),
            "lookalike_risk": account.account_type in [AccountType.MERCHANT, AccountType.CURRENT],
            "description": f"Account receives funds and forwards >= {min_passthrough_ratio:.0%} within {max_delay_hours:g} hours.",
        }

    @staticmethod
    def detect_fan_in(
        account: Account,
        transactions: List[Transaction],
        min_counterparties: int = 3,
        window_hours: float = 48.0,
    ) -> Dict[str, Any]:
        """MM-FANIN: at least min_counterparties distinct senders within window_hours."""
        incoming = credits(account.id, transactions)
        group = _max_distinct_in_window(incoming, lambda tx: tx.sender_account_id, timedelta(hours=window_hours))
        senders: Set[UUID] = {tx.sender_account_id for tx in group}
        all_senders: Set[UUID] = {tx.sender_account_id for tx in incoming}
        detected = len(senders) >= min_counterparties
        total_in = sum((tx.amount for tx in incoming), ZERO)
        window_total = sum((tx.amount for tx in group), ZERO)
        lines = []
        if detected:
            lines.append(
                f"{len(senders)} distinct senders within {window_hours:g} h from {_when(group[0].timestamp)}, "
                f"{_money(window_total)} in {_count(len(group), 'credit')} ({_refs(group)})"
            )

        return {
            "pattern_id": "PATTERN_2_FAN_IN",
            "code": "MM-FANIN",
            "name": "Fan-in",
            "detected": detected,
            "score": min(1.0, len(senders) / 5.0) if detected else 0.0,
            "evidence": {
                "unique_incoming_counterparties": len(all_senders),
                "max_counterparties_in_window": len(senders),
                "window_hours": window_hours,
                "incoming_transaction_count": len(incoming),
                "total_incoming_amount": float(total_in),
            },
            "indicator": make_indicator("MM-FANIN", lines) if detected else None,
            "rule": _rule_row("MM-FANIN", len(senders), min_counterparties, [tx.transaction_ref for tx in group]),
            "lookalike_risk": account.account_type == AccountType.MERCHANT,
            "description": f"Account received incoming funds from {len(all_senders)} distinct counterparties.",
        }

    @staticmethod
    def detect_fan_out(
        account: Account,
        transactions: List[Transaction],
        min_counterparties: int = 3,
        window_hours: float = 48.0,
    ) -> Dict[str, Any]:
        """MM-FANOUT: at least min_counterparties distinct receivers within window_hours."""
        outgoing = [tx for tx in debits(account.id, transactions) if not _is_self(tx)]
        group = _max_distinct_in_window(outgoing, lambda tx: tx.receiver_account_id, timedelta(hours=window_hours))
        receivers: Set[UUID] = {tx.receiver_account_id for tx in group}
        all_receivers: Set[UUID] = {tx.receiver_account_id for tx in outgoing}
        detected = len(receivers) >= min_counterparties
        total_out = sum((tx.amount for tx in outgoing), ZERO)
        window_total = sum((tx.amount for tx in group), ZERO)
        lines = []
        if detected:
            lines.append(
                f"{len(receivers)} distinct receivers within {window_hours:g} h from {_when(group[0].timestamp)}, "
                f"{_money(window_total)} in {_count(len(group), 'debit')} ({_refs(group)})"
            )

        return {
            "pattern_id": "PATTERN_3_FAN_OUT",
            "code": "MM-FANOUT",
            "name": "Fan-out",
            "detected": detected,
            "score": min(1.0, len(receivers) / 5.0) if detected else 0.0,
            "evidence": {
                "unique_outgoing_counterparties": len(all_receivers),
                "max_counterparties_in_window": len(receivers),
                "window_hours": window_hours,
                "outgoing_transaction_count": len(outgoing),
                "total_outgoing_amount": float(total_out),
            },
            "indicator": make_indicator("MM-FANOUT", lines) if detected else None,
            "rule": _rule_row("MM-FANOUT", len(receivers), min_counterparties, [tx.transaction_ref for tx in group]),
            "lookalike_risk": account.account_type == AccountType.CURRENT,  # e.g. payroll
            "description": f"Account distributed funds to {len(all_receivers)} distinct counterparties.",
        }

    @staticmethod
    def detect_layering(
        account: Account,
        hop_count: int,
        is_cross_bank: bool,
        retention_ratio: Optional[float],
        retention_source: str = "trace",
        max_retention: float = 0.30,
    ) -> Dict[str, Any]:
        """MM-LAYER: an intermediary at hop >= 2 that kept little of what it received.

        retention_ratio must be measured, not assumed: the trace passes the share of the
        account's traced inflow that stayed in it; without a trace the assessment service
        passes the account's own ledger retention. None means unknown and never fires.
        """
        known = retention_ratio is not None
        detected = known and hop_count >= 2 and retention_ratio < max_retention
        score = 0.0
        if detected:
            score = min(1.0, 0.4 + (0.2 * min(hop_count, 5)) + (0.2 if is_cross_bank else 0.0))
        basis = "of its traced inflow" if retention_source == "trace" else "of its posted credits (own ledger)"
        lines = []
        if detected:
            lines.append(f"Layer {hop_count + 1} of the money trail: {hop_count} transfers after the first-layer account")
            lines.append(f"Kept {retention_ratio * 100:.1f}% {basis}; the rest moved on (threshold {max_retention:.0%})")
            if is_cross_bank:
                lines.append("Held at a different bank from the seed account (cross-bank hop)")

        return {
            "pattern_id": "PATTERN_4_LAYERING",
            "code": "MM-LAYER",
            "name": "Layering chain",
            "detected": detected,
            "score": score,
            "evidence": {
                "hop_count": hop_count,
                "is_cross_bank": is_cross_bank,
                "retention_ratio": round(retention_ratio, 4) if known else None,
                "retention_source": retention_source if known else None,
            },
            "indicator": make_indicator("MM-LAYER", lines) if detected else None,
            "rule": _rule_row("MM-LAYER", round(retention_ratio, 4) if known else None, max_retention, []),
            "lookalike_risk": False,
            "description": (
                f"Intermediary in a {hop_count}-hop layering path with low retention ({round(retention_ratio * 100, 1)}%)."
                if known else f"Intermediary at hop {hop_count}; retention unknown."
            ),
        }

    @staticmethod
    def detect_circular_flow(
        account: Account,
        cycle_paths: List[List[str]],
    ) -> Dict[str, Any]:
        """MM-CYCLE: funds pass through several accounts and return to an earlier one."""
        relevant_cycles = [path for path in cycle_paths if account.pseudo_id in path]
        detected = len(relevant_cycles) > 0
        lines = []
        for path in relevant_cycles[:5]:
            shown = list(path) if path and path[0] == path[-1] else list(path) + list(path[:1])
            lines.append("Funds returned along " + " -> ".join(shown))

        return {
            "pattern_id": "PATTERN_5_CIRCULAR_FLOW",
            "code": "MM-CYCLE",
            "name": "Circular / return flow",
            "detected": detected,
            "score": 0.85 if detected else 0.0,
            "evidence": {
                "cycles_involved": relevant_cycles,
                "cycle_count": len(relevant_cycles),
            },
            "indicator": make_indicator("MM-CYCLE", lines) if detected else None,
            "rule": _rule_row("MM-CYCLE", len(relevant_cycles), 1, []),
            "lookalike_risk": False,
            "description": f"Account participates in {len(relevant_cycles)} circular flow cycle(s).",
        }

    @staticmethod
    def detect_short_dwell(
        account: Account,
        transactions: List[Transaction],
        max_dwell_minutes: float = 60.0,
        min_forward_ratio: float = 0.50,
    ) -> Dict[str, Any]:
        """MM-DWELL: at least min_forward_ratio of a credit leaves within max_dwell_minutes."""
        incoming = credits(account.id, transactions)
        outgoing = debits(account.id, transactions)
        window = timedelta(minutes=max_dwell_minutes)
        allocation = allocate_debits(incoming, outgoing, window)
        matches, lines, refs = [], [], []
        for in_tx in incoming:
            used = allocation.get(in_tx.id)
            if not used or in_tx.amount <= ZERO:
                continue
            start = as_utc(in_tx.timestamp)
            quick = [d for d, _ in used]
            forwarded = sum((amt for _, amt in used), ZERO)
            if forwarded < in_tx.amount * Decimal(str(min_forward_ratio)):
                continue
            dwell = as_utc(quick[0].timestamp) - start
            matches.append({
                "incoming_tx_ref": in_tx.transaction_ref,
                "dwell_seconds": int(dwell.total_seconds()),
                "forwarded_amount": str(forwarded.quantize(Decimal("0.01"))),
            })
            refs.extend([in_tx.transaction_ref] + [d.transaction_ref for d in quick])
            cash = [tx for tx in quick if tx.channel == PaymentChannel.ATM]
            lines.append(
                f"Credit {in_tx.transaction_ref} of {_money(in_tx.amount)}: first debit {quick[0].transaction_ref} "
                f"after {_minutes(dwell)}, {_money(forwarded)} out within {max_dwell_minutes:g} min"
                + (f" ({_count(len(cash), 'ATM cash withdrawal')})" if cash else "")
            )
        detected = bool(matches)
        min_dwell = min((m["dwell_seconds"] for m in matches), default=None)
        score = 0.0
        if detected:
            score = round(min(0.9, 0.5 + 0.4 * (1 - min_dwell / (max_dwell_minutes * 60.0))), 4)
        return {
            "pattern_id": "PATTERN_6_SHORT_DWELL",
            "code": "MM-DWELL",
            "name": "Short dwell time",
            "detected": detected,
            "score": score,
            "evidence": {"matches": matches, "max_dwell_minutes": max_dwell_minutes, "min_dwell_seconds": min_dwell},
            "indicator": make_indicator("MM-DWELL", lines) if detected else None,
            "rule": _rule_row("MM-DWELL", min_dwell, max_dwell_minutes * 60.0, refs),
            "lookalike_risk": account.account_type in [AccountType.MERCHANT, AccountType.CURRENT],
            "description": f"Funds forwarded within {max_dwell_minutes:g} minutes of receipt.",
        }

    @staticmethod
    def detect_new_account(
        account: Account,
        transactions: List[Transaction],
        max_age_days: int = 30,
        min_inflow: Decimal = Decimal("10000.00"),
    ) -> Dict[str, Any]:
        """MM-NEWACC: the account was opened at most max_age_days before its first posted
        transaction and took in at least min_inflow within max_age_days of opening.

        Not evaluated when the opening date is unknown or later than the first transaction
        (an account record created after the activity it shows, e.g. by ingestion).
        """
        opened = as_utc(account.created_at) if account.created_at is not None else None
        posted = sorted(
            (tx for tx in _posted(transactions)
             if account.id in (tx.sender_account_id, tx.receiver_account_id)),
            key=lambda tx: (as_utc(tx.timestamp), tx.transaction_ref),
        )
        detected, lines, age_days, inflow = False, [], None, ZERO
        if opened is not None and posted and as_utc(posted[0].timestamp) >= opened:
            first = posted[0]
            age = as_utc(first.timestamp) - opened
            age_days = round(age.total_seconds() / 86400.0, 1)
            horizon = opened + timedelta(days=max_age_days)
            early = [tx for tx in credits(account.id, transactions) if as_utc(tx.timestamp) <= horizon]
            inflow = sum((tx.amount for tx in early), ZERO)
            if age <= timedelta(days=max_age_days) and inflow >= min_inflow:
                detected = True
                lines.append(
                    f"Account opened {opened:%Y-%m-%d}; first posted transaction {first.transaction_ref} "
                    f"{age_days:g} days later"
                )
                lines.append(
                    f"{_money(inflow)} credited in {_count(len(early), 'transaction')} within {max_age_days} days of opening"
                )
        return {
            "pattern_id": "PATTERN_7_NEW_ACCOUNT",
            "code": "MM-NEWACC",
            "name": "New account with high activity",
            "detected": detected,
            "score": 0.55 if detected else 0.0,
            "evidence": {
                "opened_at": opened.isoformat() if opened else None,
                "age_days_at_first_activity": age_days,
                "inflow_within_window": str(inflow.quantize(Decimal("0.01"))),
            },
            "indicator": make_indicator("MM-NEWACC", lines) if detected else None,
            "rule": _rule_row(
                "MM-NEWACC", age_days, max_age_days,
                [first.transaction_ref] if detected else [],
            ),
            "lookalike_risk": False,
            "description": f"Account opened within {max_age_days} days of heavy activity.",
        }

    @staticmethod
    def detect_structuring(
        account: Account,
        transactions: List[Transaction],
        min_credits: int = RULES["MM-STRUCT"]["thresholds"]["min_credits"],
        window_hours: float = RULES["MM-STRUCT"]["thresholds"]["window_hours"],
        thresholds: Optional[Dict[str, Decimal]] = None,
    ) -> Dict[str, Any]:
        """MM-STRUCT: at least min_credits credits within window_hours, each between 80% and
        99.99% of a configured threshold (default thresholds are configurable, calibrate on data)."""
        cfg = RULES["MM-STRUCT"]["thresholds"]
        limits = thresholds or cfg["limits"]
        incoming = credits(account.id, transactions)
        window = timedelta(hours=window_hours)
        best: List[Transaction] = []
        best_name, best_limit = "", ZERO
        for name, limit in limits.items():
            low, high = limit * cfg["lower_fraction"], limit * cfg["upper_fraction"]
            near = [tx for tx in incoming if low <= tx.amount <= high]
            for i, first in enumerate(near):
                end = as_utc(first.timestamp) + window
                group = [tx for tx in near[i:] if as_utc(tx.timestamp) <= end]
                if len(group) > len(best):
                    best, best_name, best_limit = group, name, limit
        detected = len(best) >= min_credits
        lines = []
        if detected:
            for tx in best:
                gap = best_limit - tx.amount
                lines.append(
                    f"Credit {tx.transaction_ref} of {_money(tx.amount)} at {_when(tx.timestamp)}: "
                    f"{(tx.amount / best_limit * 100).quantize(Decimal('0.1'))}% of the {best_name} "
                    f"threshold {_money(best_limit)}, {_money(gap)} below it"
                )
        return {
            "pattern_id": "PATTERN_8_STRUCTURING",
            "code": "MM-STRUCT",
            "name": "Threshold proximity (structuring)",
            "detected": detected,
            "score": min(1.0, 0.5 + 0.1 * (len(best) - min_credits)) if detected else 0.0,
            "evidence": {
                "threshold_name": best_name or None,
                "threshold": str(best_limit) if best else None,
                "credits": [
                    {"ref": tx.transaction_ref, "amount": str(tx.amount.quantize(Decimal("0.01"))), "distance_to_threshold": str((best_limit - tx.amount).quantize(Decimal("0.01")))}
                    for tx in best
                ] if detected else [],
                "window_hours": window_hours,
                "calibration": CALIBRATION_NOTE,
            },
            "indicator": make_indicator("MM-STRUCT", lines) if detected else None,
            "rule": _rule_row(
                "MM-STRUCT", len(best), {"min_credits": min_credits, "window_hours": window_hours,
                                         best_name: str(best_limit)}, [tx.transaction_ref for tx in best],
            ) if detected else None,
            "lookalike_risk": account.account_type == AccountType.MERCHANT,
            "description": f"{len(best)} credits within {window_hours:g} h just under the {best_name} threshold." if detected
            else "No repeated credits just under a configured threshold.",
        }

    @staticmethod
    def detect_round_amounts(
        account: Account,
        transactions: List[Transaction],
        min_transactions: int = RULES["MM-ROUND"]["thresholds"]["min_transactions"],
        min_round_share: float = RULES["MM-ROUND"]["thresholds"]["min_round_share"],
    ) -> Dict[str, Any]:
        """MM-ROUND: at least min_round_share of the account's credits (or debits) are exact
        multiples of 1000, over at least min_transactions (configurable default)."""
        unit = RULES["MM-ROUND"]["thresholds"]["round_unit"]
        sides = {
            "credits": credits(account.id, transactions),
            "debits": [tx for tx in debits(account.id, transactions) if not _is_self(tx)],
        }
        hit = None
        shares: Dict[str, Optional[float]] = {}
        for side, txs in sides.items():
            round_txs = [tx for tx in txs if tx.amount > ZERO and tx.amount % unit == ZERO]
            share = len(round_txs) / len(txs) if txs else None
            shares[side] = round(share, 4) if share is not None else None
            if len(txs) >= min_transactions and share >= min_round_share:
                if hit is None or share > hit[1]:
                    hit = (side, share, txs, round_txs)
        detected = hit is not None
        lines, refs = [], []
        if detected:
            side, share, txs, round_txs = hit
            refs = [tx.transaction_ref for tx in round_txs]
            lines.append(
                f"{len(round_txs)} of {len(txs)} {side} ({share * 100:.0f}%) are exact multiples of "
                f"{_money(unit)} (minimum {min_transactions} transactions, {min_round_share:.0%} share): {_refs(round_txs)}"
            )
        return {
            "pattern_id": "PATTERN_9_ROUND_AMOUNTS",
            "code": "MM-ROUND",
            "name": "Round-amount transactions",
            "detected": detected,
            "score": min(1.0, 0.3 + 0.2 * hit[1]) if detected else 0.0,
            "evidence": {"round_share": shares, "min_transactions": min_transactions, "calibration": CALIBRATION_NOTE},
            "indicator": make_indicator("MM-ROUND", lines) if detected else None,
            "rule": _rule_row("MM-ROUND", round(hit[1], 4), min_round_share, refs) if detected else None,
            "lookalike_risk": account.account_type in [AccountType.MERCHANT, AccountType.CURRENT],
            "description": "Most transactions are exact multiples of 1000.",
        }

    @classmethod
    def evaluate_account(
        cls,
        account: Account,
        all_transactions: List[Transaction],
        hop_count: int = 0,
        is_cross_bank: bool = False,
        retention_ratio: Optional[float] = None,
        cycle_paths: List[List[str]] = None,
        retention_source: str = "trace",
    ) -> Dict[str, Any]:
        """Run every detector on an account.

        retention_ratio None means no trace measurement: the account's own ledger retention
        is used for layering instead (never an assumed constant).
        """
        cycle_paths = cycle_paths or []
        if retention_ratio is None:
            retention_ratio = ledger_retention(account.id, all_transactions)
            retention_source = "ledger"
        patterns = [
            cls.detect_rapid_passthrough(account, all_transactions),
            cls.detect_fan_in(account, all_transactions),
            cls.detect_fan_out(account, all_transactions),
            cls.detect_layering(account, hop_count, is_cross_bank, retention_ratio, retention_source),
            cls.detect_circular_flow(account, cycle_paths),
            cls.detect_short_dwell(account, all_transactions),
            cls.detect_new_account(account, all_transactions),
            cls.detect_structuring(account, all_transactions),
            cls.detect_round_amounts(account, all_transactions),
        ]
        detected = [p for p in patterns if p["detected"]]

        breakdown = [p["rule"] for p in detected]

        # Overall behavioral score is maximum pattern score
        behavioral_score = max((p["score"] for p in patterns), default=0.0)

        return {
            "account_pseudo_id": account.pseudo_id,
            "behavioral_score": round(behavioral_score, 4),
            "patterns": patterns,
            "detected_pattern_ids": [p["pattern_id"] for p in detected],
            "indicator_codes": [p["code"] for p in detected],
            "indicators": [p["indicator"] for p in detected],
            "breakdown": breakdown,
            **score_breakdown(breakdown),
        }
