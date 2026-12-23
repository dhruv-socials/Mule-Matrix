"""Suspicious transaction report (STR) draft for one trace run.

The JSON draft follows the parts of the FIU-IND STR (FINnet 2.0): reporting entity, KYC
of the subject accounts, transaction details and grounds of suspicion (GS1: transactions
by type, account details, fund flow, "suspicion due to" tagging and a narration). The XML
draft is shaped after the UNODC goAML <report> (report_code STR, reason, action,
<transaction> in bi-party t_from / t_to form, report_indicators).

Both are drafts for review, never filed reports. Data is synthetic.

Privacy: subject accounts are pseudonymous. Identity values appear only for an account
with an APPROVED identity request in this case whose requester is the person asking for
the report; those values are read through IdentityService.get_disclosed_identity, so each
access is audited and limited to the approved fields.
"""

import json
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import datetime, timezone
from decimal import Decimal
from enum import Enum
from typing import Any, Dict, List, Optional
from uuid import UUID

from sqlalchemy.orm import Session, lazyload

from app.models.account import Account
from app.models.assessment import AccountAssessment, AssessmentCategory
from app.models.bank import Bank
from app.models.case import Case
from app.models.identity import IdentityRequest, RequestStatus
from app.models.trace_run import TraceRun
from app.models.transaction import Transaction
from app.services.identity_service import IdentityService
from app.services.method_statement import build_method_statement
from app.services.pattern_detector import INDICATORS, indicator_objects
from app.services.provenance_engine import ProvenanceEngine, quantize_amount
from app.services.provenance_view import RunView, pct, risk_band
from app.services.timeutil import as_utc

try:
    from app.services.timeutil import add_working_days
except ImportError:
    add_working_days = None

DRAFT_LABEL = "Draft for review, not a filed report"
ZERO = Decimal("0.00")

# Synthetic reporting entity: replace with the filing entity's FIU-IND registration.
REPORTING_ENTITY = {
    "name": "Mule Matrix demonstration reporting entity (synthetic)",
    "rentity_id": "SYNTH-RE-0001",
    "fiu_registration": "SYNTHETIC-0001",
    "entity_type": "Bank (synthetic)",
    "principal_officer": {
        "name": "To be completed by the principal officer",
        "designation": "Principal Officer",
    },
    "note": "Synthetic entity for demonstration. Replace with the filing entity's registered details.",
}

CATEGORY_LABELS = {
    "ATM_WITHDRAWAL": "ATM cash withdrawal",
    "MERCHANT_PAYMENT": "merchant payment",
    "WALLET_TRANSFER": "wallet transfer",
    "EXTERNAL_BANK": "transfer to a non-participating bank",
    "CROSS_BORDER": "cross-border transfer",
    "RETAINED_BALANCE": "retained in the account",
    "NO_FURTHER_RECORD": "no further record",
}
OFFRAMP_CATEGORIES = {"ATM_WITHDRAWAL", "MERCHANT_PAYMENT", "WALLET_TRANSFER", "EXTERNAL_BANK", "CROSS_BORDER"}

# Placeholder goAML lookup values; the receiving FIU publishes the real lookup tables.
TRANSMODE_CODES = {
    "UPI": "UPI",
    "IMPS": "IMPS",
    "NEFT": "NEFT",
    "RTGS": "RTGS",
    "ATM": "ATM_CASH",
    "MERCHANT_POS": "POS",
    "WALLET": "WALLET",
    "INTERNAL": "INTERNAL",
}

IDENTITY_FIELDS = (
    "real_name", "real_account_number", "bank_branch", "phone", "email", "address", "id_type", "id_number",
)


class ReportError(Exception):
    """The run cannot be reported (for example it has no lot tree)."""


# ------------------------------------------------------------------ formatting

def money(value: Any) -> str:
    """Amount as a 2 dp decimal string."""
    return str(quantize_amount(Decimal(value)))


def inr(value: Any) -> str:
    """Amount with Indian digit grouping for narrative text, e.g. INR 1,00,000.00."""
    q = quantize_amount(Decimal(value))
    sign = "-" if q < 0 else ""
    whole, frac = f"{abs(q):.2f}".split(".")
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        whole = ",".join(groups + [tail])
    return f"INR {sign}{whole}.{frac}"


def iso(ts: Optional[datetime]) -> Optional[str]:
    if ts is None:
        return None
    return as_utc(ts).replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


def jsonable(value: Any) -> Any:
    """Recursively convert Decimals (strings), UUIDs, datetimes and enums to JSON values."""
    if isinstance(value, dict):
        return {str(k): jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [jsonable(v) for v in value]
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, datetime):
        return iso(value)
    if isinstance(value, Enum):
        return value.value
    return value


def _join(items: List[str]) -> str:
    if not items:
        return ""
    if len(items) == 1:
        return items[0]
    return ", ".join(items[:-1]) + " and " + items[-1]


# ------------------------------------------------------------------ report

def build_report(
    db: Session,
    case: Case,
    run: TraceRun,
    requester: Optional[str] = None,
    view: Optional[RunView] = None,
) -> Dict[str, Any]:
    """Assemble the STR draft for one run as plain JSON values (amounts as strings)."""
    view = view or RunView(db, run)
    if view.root is None:
        raise ReportError(f"Trace run is {run.status.value} and has no lot tree to report.")

    origin = view.origin
    seed = view.seed_tx
    case_facts = {
        "case_ref": case.case_ref,
        "title": case.title,
        "description": case.description,
        "status": case.status.value,
        "created_by": case.created_by,
        "opened_at": iso(case.created_at),
    }

    # Full rows for the trail's transactions (RunView keeps only what the tree needs).
    tx_rows = {
        row.id: row
        for row in db.query(
            Transaction.id, Transaction.transaction_ref, Transaction.payment_reference, Transaction.amount,
            Transaction.currency, Transaction.timestamp, Transaction.channel, Transaction.status,
            Transaction.sender_account_id, Transaction.receiver_account_id,
        ).filter(Transaction.id.in_(list(view.txs))).all()
    } if view.txs else {}

    assessments = (
        db.query(AccountAssessment).options(lazyload("*"))
        .filter(AccountAssessment.trace_run_id == run.id).all()
    )
    acc_ids = set(view.accounts) | {a.account_id for a in assessments}
    acc_rows = {
        row.id: row
        for row in db.query(
            Account.id, Account.pseudo_id, Account.account_type, Account.created_at,
            Bank.code.label("bank_code"), Bank.name.label("bank_name"),
            Bank.is_participating.label("participating"),
        ).outerjoin(Bank, Bank.id == Account.bank_id).filter(Account.id.in_(acc_ids)).all()
    } if acc_ids else {}

    def acc_ref(account_id) -> Dict[str, Any]:
        row = acc_rows.get(account_id)
        return {
            "pseudo_id": row.pseudo_id if row else str(account_id),
            "bank_code": row.bank_code if row else None,
            "bank_name": row.bank_name if row else None,
        }

    # Traced amount and layer per trail transaction. A transfer's layer is the layer of the
    # account it pays into (the seed is layer 1); a cash withdrawal stays in the layer of
    # the account it empties.
    traced: Dict[UUID, Decimal] = defaultdict(lambda: ZERO)
    layer_of_tx: Dict[UUID, int] = {}
    for lot in view.lots:
        if lot.source_transaction_id is None:
            continue
        traced[lot.source_transaction_id] += Decimal(lot.attributed_amount)
        parent = view.by_id.get(lot.parent_lot_id) if lot.parent_lot_id else None
        in_place = parent is not None and parent.current_account_id == lot.current_account_id
        layer = lot.hop_count if in_place else lot.hop_count + 1
        layer_of_tx[lot.source_transaction_id] = min(layer_of_tx.get(lot.source_transaction_id, layer), layer)

    transactions = []
    for tx in sorted(tx_rows.values(), key=lambda t: (as_utc(t.timestamp), t.transaction_ref)):
        is_cash = tx.channel is not None and tx.channel.value == "ATM"
        transactions.append({
            "transaction_ref": tx.transaction_ref,
            "payment_reference": tx.payment_reference,
            "timestamp": iso(tx.timestamp),
            "channel": tx.channel.value if tx.channel else None,
            "status": tx.status.value if tx.status else None,
            "from": acc_ref(tx.sender_account_id),
            "to": None if is_cash else acc_ref(tx.receiver_account_id),
            "from_pseudo_id": acc_ref(tx.sender_account_id)["pseudo_id"],
            "to_pseudo_id": None if is_cash else acc_ref(tx.receiver_account_id)["pseudo_id"],
            "cash_withdrawal": is_cash,
            "currency": tx.currency,
            "amount": money(tx.amount),
            "traced_amount": money(traced.get(tx.id, ZERO)),
            "layer": layer_of_tx.get(tx.id),
            "is_seed": tx.id == origin.seed_transaction_id,
        })

    by_channel: Dict[str, Dict[str, Any]] = {}
    for t in transactions:
        row = by_channel.setdefault(t["channel"], {"channel": t["channel"], "count": 0, "total": ZERO, "traced": ZERO})
        row["count"] += 1
        row["total"] += Decimal(t["amount"])
        row["traced"] += Decimal(t["traced_amount"])
    transaction_summary = [
        {"channel": r["channel"], "count": r["count"], "total_amount": money(r["total"]), "traced_amount": money(r["traced"])}
        for r in sorted(by_channel.values(), key=lambda r: r["channel"] or "")
    ]

    # Per-account fund flow from the layer view.
    flow: Dict[str, Dict[str, Any]] = {}
    for layer in view.layers():
        for a in layer["accounts"]:
            row = flow.setdefault(a["pseudo_id"], {"layer": layer["layer"], "received": ZERO, "forwarded": ZERO, "retained": ZERO})
            row["layer"] = min(row["layer"], layer["layer"])
            for k in ("received", "forwarded", "retained"):
                row[k] += Decimal(a[k])

    seed_sender_id = seed.sender_id if seed else None
    subjects: List[Dict[str, Any]] = []
    indicator_hits: Dict[str, Dict[str, Any]] = {}
    for a in assessments:
        if a.account_id == seed_sender_id:
            continue
        row = acc_rows.get(a.account_id)
        pseudo = row.pseudo_id if row else str(a.account_id)
        score = max(0, min(100, int(round((a.confidence_score or 0.0) * 100))))
        inds = indicator_objects(a.patterns_detected)
        f = flow.get(pseudo, {})
        subjects.append({
            "account_id": str(a.account_id),
            "pseudo_id": pseudo,
            "bank_code": row.bank_code if row else None,
            "bank_name": row.bank_name if row else None,
            "bank_participating": bool(row.participating) if row and row.participating is not None else None,
            "account_type": row.account_type.value if row and row.account_type else None,
            "opened_on": as_utc(row.created_at).date().isoformat() if row and row.created_at else None,
            "layer": f.get("layer"),
            "assessment": a.category.value,
            "risk": {"score": score, "band": risk_band(score)},
            "traced_received": money(f.get("received", ZERO)),
            "traced_forwarded": money(f.get("forwarded", ZERO)),
            "traced_retained": money(f.get("retained", ZERO)),
            "indicators": [i["code"] for i in inds],
            "kyc": {"status": "PSEUDONYMOUS", "fields": None,
                    "note": "Identity is held by the bank; request disclosure through the identity workflow."},
        })
        for ind in inds:
            hit = indicator_hits.setdefault(ind["code"], {
                "code": ind["code"], "label": ind["label"], "source": ind["source"], "accounts": [], "evidence": [],
            })
            hit["accounts"].append(pseudo)
            hit["evidence"].extend(f"{pseudo}: {line}" for line in ind["evidence"])

    suspicion_rank = {
        AssessmentCategory.LIKELY_MULE.value: 0, AssessmentCategory.UNRESOLVED.value: 1,
        AssessmentCategory.LEGITIMATE_COUNTERPARTY.value: 2, AssessmentCategory.MERCHANT.value: 3,
    }
    subjects.sort(key=lambda s: (s["layer"] or 99, suspicion_rank.get(s["assessment"], 9), s["pseudo_id"]))
    red_flags = [indicator_hits[code] for code in INDICATORS if code in indicator_hits]

    exposure = view.exposure()
    holds = [jsonable({k: v for k, v in h.items() if k != "account_id"}) for h in view.holds()]
    recon = ProvenanceEngine.reconcile_origin(db, origin, trace_run_id=run.id)
    integrity = None
    if view.is_hashed():
        v = view.verify()
        integrity = {
            "algorithm": "SHA-256",
            "hash_version": run.hash_version,
            "merkle_root": run.merkle_root,
            "verified": v["verified"],
            "checked_blocks": v["checked_blocks"],
            "first_broken": jsonable(v["first_broken"]),
            "verified_at": iso(v["verified_at"]),
        }

    seed_info = None
    if seed is not None:
        seed_row = tx_rows.get(seed.id)
        seed_info = {
            "transaction_ref": seed.ref,
            "payment_reference": seed_row.payment_reference if seed_row else None,
            "channel": seed.channel,
            "timestamp": iso(seed.timestamp),
            "from": acc_ref(seed.sender_id),
            "to": acc_ref(seed.receiver_id),
        }

    report: Dict[str, Any] = {
        "report_type": "STR",
        "status": "DRAFT",
        "label": DRAFT_LABEL,
        "format_basis": (
            "FIU-IND STR parts (reporting entity, KYC, transactions, grounds of suspicion GS1); "
            "goAML-style XML available with format=goaml_xml"
        ),
        "generated_at": iso(datetime.now(timezone.utc)),
        "requested_by": requester,
        "reporting_entity": REPORTING_ENTITY,
        "case": case_facts,
        "origin": {
            "origin_ref": origin.origin_ref,
            "origin_amount": money(origin.origin_amount),
            "currency": origin.currency,
            "seed_transaction": seed_info,
            "complainant_account": acc_ref(seed_sender_id) if seed_sender_id else None,
        },
        "merkle_root": run.merkle_root,
        "trace": {
            "run_id": str(run.id),
            "allocation_policy": run.allocation_policy.value,
            "max_hops": run.max_hops,
            "window_start": iso(run.window_start),
            "window_end": iso(run.window_end),
            "min_amount": money(run.min_amount if run.min_amount is not None else ZERO),
            "completed_at": iso(run.completed_at),
            "total_attributed": money(run.total_attributed or ZERO),
            "accounts_discovered": run.total_accounts_discovered,
            "endpoints": run.total_endpoints,
            "cycles_detected": run.cycles_detected,
            "reconciliation": {
                "is_balanced": recon["is_balanced"],
                "origin_amount": money(recon["origin_amount"]),
                "total_accounted": money(recon["total_accounted"]),
                "discrepancy": money(recon["discrepancy"]),
            },
            "integrity": integrity,
        },
        "subject_accounts": subjects,
        "transactions": transactions,
        "transaction_summary": transaction_summary,
        "fund_flow": [jsonable(layer) for layer in view.layers()],
        "endpoints": [jsonable(row) for row in exposure],
        "red_flag_indicators": red_flags,
        "holds": holds,
    }
    report["grounds_of_suspicion"] = {
        "suspicion_due_to": _suspicion_tags(red_flags),
        "narrative": _narrative(report),
        "caveat": "Red-flag indicators are grounds for review. One indicator on its own does not prove mule activity.",
    }
    report["method_statement"] = build_method_statement(view, db)
    report["grounds_of_suspicion"]["narrative"] += " " + _method_paragraph(report["method_statement"])
    report["str_decision"] = _str_decision(case)

    # Identity last: each disclosure access is audited (and commits), so everything else is
    # read before the session's objects expire.
    _apply_disclosures(db, case.id, report, requester)
    return report


def _method_paragraph(ms: Dict[str, Any]) -> str:
    limits = [c["text"] for c in ms["caveats"] if c["code"] not in ("NOT_PROOF", "NOT_LEGAL_ADVICE")]
    text = f"Method and limitations: attribution used the {ms['policy']} rule. {ms['legal_basis']}"
    if limits:
        text += " Limits of this trace: " + " ".join(limits)
    return text + " Red-flag indicators are grounds for suspicion, not proof of an offence. Draft for investigator review, not legal advice."


def _str_decision(case: Case) -> Dict[str, Any]:
    """Decision block read defensively: the Case columns may not exist yet."""
    decision = getattr(case, "str_decision", None)
    formed = getattr(case, "suspicion_formed_at", None)
    due = None
    if formed is not None and add_working_days is not None:
        due = add_working_days(as_utc(formed), 7)
    return {
        "decision": getattr(decision, "value", decision),
        "reason": getattr(case, "str_decision_reason", None),
        "suspicion_formed_at": iso(formed),
        "str_due_at": iso(due),
        "principal_officer": getattr(case, "principal_officer", None),
        "filed_at": iso(getattr(case, "str_filed_at", None)),
        "fiu_ack_ref": getattr(case, "fiu_ack_ref", None),
    }


def _suspicion_tags(red_flags: List[Dict[str, Any]]) -> List[str]:
    tags = ["Proceeds of crime: reported cyber-enabled fraud"]
    if red_flags:
        tags.append("Unusual transaction pattern: " + _join([f["label"].lower() for f in red_flags]))
    return tags


def _narrative(r: Dict[str, Any]) -> str:
    origin, trace, seed = r["origin"], r["trace"], r["origin"]["seed_transaction"]
    amount = Decimal(origin["origin_amount"])
    parts: List[str] = []

    if seed:
        when = datetime.strptime(seed["timestamp"], "%Y-%m-%dT%H:%M:%SZ")
        parts.append(
            f"On {when:%d %b %Y} at {when:%H:%M} UTC, {inr(amount)} moved from complainant account "
            f"{seed['from']['pseudo_id']} ({seed['from']['bank_code']}) to {seed['to']['pseudo_id']} "
            f"({seed['to']['bank_code']}) by {seed['channel']} (reference {seed['payment_reference']}, "
            f"transaction {seed['transaction_ref']}). It was reported as fraud under origin {origin['origin_ref']} "
            f"in case {r['case']['case_ref']}."
        )

    scope = [f"at most {trace['max_hops']} hops"]
    if trace["window_start"] or trace["window_end"]:
        scope.append(f"window {trace['window_start'] or 'open'} to {trace['window_end'] or 'open'}")
    if Decimal(trace["min_amount"]) > ZERO:
        scope.append(f"transfers below {inr(trace['min_amount'])} not followed")
    banks = {s["bank_code"] for s in r["subject_accounts"] if s["bank_code"]}
    layers = len(r["fund_flow"])
    parts.append(
        f"A forward trace under the {trace['allocation_policy']} attribution rule ({', '.join(scope)}) followed "
        f"the money through {len(r['subject_accounts'])} accounts at {len(banks)} banks in {layers} "
        f"{'layer' if layers == 1 else 'layers'}."
    )

    offramps = [e for e in r["endpoints"] if e["category"] in OFFRAMP_CATEGORIES]
    if offramps:
        total = sum((Decimal(e["total"]) for e in offramps), ZERO)
        parts.append(
            f"{inr(total)} ({pct(total, amount)}%) left the traced accounts: "
            + _join([f"{inr(e['total'])} by {CATEGORY_LABELS.get(e['category'], e['category'])}" for e in offramps])
            + "."
        )
    retained = [e for e in r["endpoints"] if e["category"] not in OFFRAMP_CATEGORIES]
    if retained:
        total = sum((Decimal(e["total"]) for e in retained), ZERO)
        parts.append(f"{inr(total)} ({pct(total, amount)}%) is attributed to balances still in traced accounts.")

    flagged = [s for s in r["subject_accounts"] if s["indicators"]]
    if flagged:
        parts.append(
            "Red-flag indicators: "
            + "; ".join(f"{s['pseudo_id']} ({', '.join(s['indicators'])})" for s in flagged)
            + "."
        )

    holds = [h for h in r["holds"] if Decimal(h["amount_to_hold"]) > ZERO]
    if holds:
        parts.append(
            "Recommended holds: "
            + "; ".join(f"{h['pseudo_id']} at {h['bank_code']}: {inr(h['amount_to_hold'])}" for h in holds)
            + "."
        )
    else:
        parts.append("No traced money remains in a positive balance that could be put on hold.")

    integrity = trace["integrity"]
    if integrity:
        state = "passed" if integrity["verified"] else "failed"
        parts.append(
            f"The trail is recorded as SHA-256 hash-linked blocks with Merkle root {integrity['merkle_root']}; "
            f"re-verification of {integrity['checked_blocks']} blocks at {integrity['verified_at']} {state}."
        )
    return " ".join(parts)


def _apply_disclosures(db: Session, case_id: UUID, report: Dict[str, Any], requester: Optional[str]) -> None:
    """Add approved identity fields for accounts the requester holds an approved request on."""
    report["identity_disclosure"] = {
        "mode": "PSEUDONYMOUS",
        "accounts_disclosed": [],
        "note": (
            "Identity values appear only for accounts with an approved identity request in this case, "
            "and only when that request's requester asks for the report."
        ),
    }
    if not requester:
        return
    by_id = {s["account_id"]: s for s in report["subject_accounts"]}
    if not by_id:
        return
    requests = (
        db.query(IdentityRequest).options(lazyload("*"))
        .filter(
            IdentityRequest.case_id == case_id,
            IdentityRequest.status == RequestStatus.APPROVED,
            IdentityRequest.requested_by == requester,
            IdentityRequest.account_id.in_([UUID(k) for k in by_id]),
        )
        .order_by(IdentityRequest.reviewed_at)
        .all()
    )
    plan = [(str(req.account_id), req.id) for req in requests]
    for account_id, request_id in plan:
        fields = IdentityService.get_disclosed_identity(db, request_id, requester)
        if not fields:
            continue
        subject = by_id[account_id]
        kyc = subject["kyc"]
        merged = dict(kyc["fields"] or {})
        merged.update(fields)
        subject["kyc"] = {
            "status": "DISCLOSED",
            "fields": merged,
            "request_ids": (kyc.get("request_ids") or []) + [str(request_id)],
            "note": "Disclosed under an approved identity request; limited to the approved fields.",
        }
        if subject["pseudo_id"] not in report["identity_disclosure"]["accounts_disclosed"]:
            report["identity_disclosure"]["accounts_disclosed"].append(subject["pseudo_id"])
    if report["identity_disclosure"]["accounts_disclosed"]:
        report["identity_disclosure"]["mode"] = "PARTIAL_DISCLOSURE"


# ------------------------------------------------------------------ goAML XML

def _text(parent: ET.Element, tag: str, value: Any) -> Optional[ET.Element]:
    if value is None or value == "":
        return None
    el = ET.SubElement(parent, tag)
    el.text = str(value)
    return el


def _goaml_time(ts: Optional[str]) -> Optional[str]:
    return ts[:-1] if ts and ts.endswith("Z") else ts


def _account_el(parent: ET.Element, tag: str, ref: Dict[str, Any], subjects: Dict[str, Dict[str, Any]], currency: str) -> None:
    acc = ET.SubElement(parent, tag)
    subject = subjects.get(ref["pseudo_id"], {})
    _text(acc, "institution_name", ref.get("bank_name") or ref.get("bank_code"))
    _text(acc, "institution_code", ref.get("bank_code"))
    _text(acc, "non_bank_institution", "false")
    fields = (subject.get("kyc") or {}).get("fields") or {}
    _text(acc, "branch", fields.get("bank_branch"))
    _text(acc, "account", ref["pseudo_id"])
    _text(acc, "currency_code", currency)
    _text(acc, "account_name", fields.get("real_name"))
    extra = [f"{k}: {fields[k]}" for k in IDENTITY_FIELDS if k in fields and k not in ("real_name", "bank_branch")]
    _text(acc, "comments", "; ".join(extra) if extra else "Pseudonymous account identifier")


def to_goaml_xml(report: Dict[str, Any]) -> bytes:
    """goAML-shaped STR draft XML from a report built by build_report."""
    root = ET.Element("report")
    root.append(ET.Comment(
        f" {DRAFT_LABEL}. Shaped after the UNODC goAML report structure. Synthetic data; "
        "lookup codes are placeholders for the receiving FIU's tables. "
    ))
    root.append(ET.Comment(" goAML-style draft generated by Mule Matrix; not validated against the FIU-IND FINnet 2.0 schema "))
    entity = report["reporting_entity"]
    _text(root, "rentity_id", entity["rentity_id"])
    _text(root, "submission_code", "E")
    _text(root, "report_code", "STR")
    _text(root, "entity_reference", f"{report['case']['case_ref']}/{report['trace']['run_id']}")
    _text(root, "submission_date", _goaml_time(report["generated_at"]))
    _text(root, "currency_code_local", report["origin"]["currency"] or "INR")
    person = ET.SubElement(root, "reporting_person")
    _text(person, "first_name", "To be completed")
    _text(person, "last_name", entity["principal_officer"]["designation"])
    _text(person, "occupation", entity["principal_officer"]["designation"])
    _text(root, "reason", f"{DRAFT_LABEL}. {report['grounds_of_suspicion']['narrative']}")
    holds = [h for h in report["holds"] if Decimal(h["amount_to_hold"]) > ZERO]
    action = "Recommended holds: " + (
        "; ".join(f"{h['pseudo_id']} ({h['bank_code']}) {h['amount_to_hold']}" for h in holds) if holds else "none"
    ) + f". {DRAFT_LABEL}."
    _text(root, "action", action)

    subjects = {s["pseudo_id"]: s for s in report["subject_accounts"]}
    for tx in report["transactions"]:
        t = ET.SubElement(root, "transaction")
        _text(t, "transactionnumber", tx["transaction_ref"])
        _text(t, "internal_ref_number", tx["payment_reference"])
        _text(t, "transaction_location", tx["from"]["bank_code"])
        _text(t, "transaction_description",
              f"Traced {tx['traced_amount']} of {tx['amount']}" + (f", layer {tx['layer']}" if tx["layer"] else ""))
        _text(t, "date_transaction", _goaml_time(tx["timestamp"]))
        _text(t, "transmode_code", TRANSMODE_CODES.get(tx["channel"], tx["channel"]))
        _text(t, "amount_local", tx["amount"])
        t_from = ET.SubElement(t, "t_from")
        _text(t_from, "from_funds_code", "ELECTRONIC_TRANSFER")
        _account_el(t_from, "from_account", tx["from"], subjects, tx["currency"])
        _text(t_from, "from_country", "IN")
        t_to = ET.SubElement(t, "t_to")
        if tx["cash_withdrawal"]:
            _text(t_to, "to_funds_code", "CASH")
        else:
            _text(t_to, "to_funds_code", "ELECTRONIC_TRANSFER")
            _account_el(t_to, "to_account", tx["to"], subjects, tx["currency"])
        _text(t_to, "to_country", "IN")

    indicators = ET.SubElement(root, "report_indicators")
    for flag in report["red_flag_indicators"]:
        _text(indicators, "indicator", flag["code"])

    ET.indent(root)
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def report_json_bytes(report: Dict[str, Any]) -> bytes:
    return json.dumps(report, indent=2, ensure_ascii=False).encode("utf-8")
