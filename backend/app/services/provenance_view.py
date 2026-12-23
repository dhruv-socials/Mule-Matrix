"""Read model for one trace run's lot tree: blocks, trails, verification, exposure, holds.

RunView loads everything a run's views need in a fixed, small number of queries (the run,
its origin, its lots, their transactions, the accounts involved, its endpoints and its
assessments) and assembles the tree in memory. It never touches the selectin
relationships on FundLot, Account or TraceRun: every query uses lazyload("*") or selects
plain columns, so the cost does not grow with tree depth.
"""

from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple
from uuid import UUID

from sqlalchemy.orm import Session, lazyload

from app.models.account import Account
from app.models.assessment import AccountAssessment
from app.models.bank import Bank
from app.models.endpoint import EndpointCategory, EndpointObservation
from app.models.fund_lot import FundLot
from app.models.origin import Origin
from app.models.trace_run import TraceRun
from app.models.transaction import Transaction
from app.services import block_hash as bh
from app.services import lot_chain
from app.services.provenance_engine import quantize_amount
from app.services.timeutil import as_utc

ZERO = Decimal("0.00")
MOVE_KINDS = ("SEED", "TRANSFER")
STOP_BY_CATEGORY = {
    EndpointCategory.ATM_WITHDRAWAL: "OFFRAMP_ATM",
    EndpointCategory.MERCHANT_PAYMENT: "OFFRAMP_MERCHANT",
    EndpointCategory.WALLET_TRANSFER: "OFFRAMP_CRYPTO",
    EndpointCategory.CROSS_BORDER: "OFFRAMP_CRYPTO",
    EndpointCategory.EXTERNAL_BANK: "EXTERNAL_BANK",
}


@dataclass(frozen=True)
class AccountRow:
    id: UUID
    pseudo_id: str
    bank_code: Optional[str]
    current_balance: Decimal


@dataclass(frozen=True)
class TxRow:
    id: UUID
    ref: str
    sender_id: UUID
    receiver_id: UUID
    channel: Optional[str]
    timestamp: datetime


def risk_band(score: int) -> str:
    """Score bands: Low 0-29, Medium 30-54, High 55-79 (the LIKELY_MULE gate), Critical 80-100."""
    if score >= 80:
        return "CRITICAL"
    if score >= 55:
        return "HIGH"
    if score >= 30:
        return "MEDIUM"
    return "LOW"


def pct(part: Decimal, whole: Decimal) -> str:
    if not whole:
        return "0.00"
    return str((Decimal(part) * 100 / Decimal(whole)).quantize(Decimal("0.01")))


def load_run(db: Session, run_id: UUID) -> Optional[TraceRun]:
    return db.query(TraceRun).options(lazyload("*")).filter(TraceRun.id == run_id).first()


class RunView:
    """Everything the provenance views need for one run, loaded in a few queries."""

    def __init__(self, db: Session, run: TraceRun):
        self.db = db
        self.run = run
        self.origin: Origin = (
            db.query(Origin).options(lazyload("*")).filter(Origin.id == run.origin_id).one()
        )
        self.lots: List[FundLot] = (
            db.query(FundLot).options(lazyload("*")).filter(FundLot.trace_run_id == run.id).all()
        )
        self.by_id: Dict[UUID, FundLot] = {lot.id: lot for lot in self.lots}

        tx_ids = {lot.source_transaction_id for lot in self.lots if lot.source_transaction_id}
        tx_ids.add(self.origin.seed_transaction_id)
        self.txs: Dict[UUID, TxRow] = {
            row[0]: TxRow(
                id=row[0], ref=row[1], sender_id=row[2], receiver_id=row[3],
                channel=row[4].value if row[4] is not None else None, timestamp=row[5],
            )
            for row in db.query(
                Transaction.id, Transaction.transaction_ref, Transaction.sender_account_id,
                Transaction.receiver_account_id, Transaction.channel, Transaction.timestamp,
            ).filter(Transaction.id.in_(tx_ids)).all()
        }

        acc_ids = {lot.current_account_id for lot in self.lots}
        for tx in self.txs.values():
            acc_ids.update((tx.sender_id, tx.receiver_id))
        self.accounts: Dict[UUID, AccountRow] = {
            row[0]: AccountRow(id=row[0], pseudo_id=row[1], bank_code=row[2], current_balance=row[3])
            for row in db.query(Account.id, Account.pseudo_id, Bank.code, Account.current_balance)
            .outerjoin(Bank, Bank.id == Account.bank_id)
            .filter(Account.id.in_(acc_ids))
            .all()
        }

        self.endpoints: Dict[UUID, EndpointObservation] = {
            ep.lot_id: ep
            for ep in db.query(EndpointObservation).options(lazyload("*"))
            .filter(EndpointObservation.trace_run_id == run.id).all()
        }
        self.risk: Dict[UUID, float] = {
            account_id: score
            for account_id, score in db.query(AccountAssessment.account_id, AccountAssessment.confidence_score)
            .filter(AccountAssessment.trace_run_id == run.id).all()
        }

        # Tree shape. Children in Merkle leaf order: amount desc, then lot_ref asc.
        self.children: Dict[UUID, List[FundLot]] = {}
        self.root: Optional[FundLot] = None
        self.orphans: List[FundLot] = []
        parentless = [lot for lot in self.lots if lot.parent_lot_id is None]
        dangling = [lot for lot in self.lots if lot.parent_lot_id is not None and lot.parent_lot_id not in self.by_id]
        candidates = sorted(parentless or dangling, key=lambda l: (l.hop_count or 0, l.lot_ref))
        if candidates:
            self.root = candidates[0]
        self.orphans = [lot for lot in sorted(parentless + dangling, key=lambda l: l.lot_ref) if lot is not self.root]
        for lot in self.lots:
            if lot.parent_lot_id is not None and lot.parent_lot_id in self.by_id:
                self.children.setdefault(lot.parent_lot_id, []).append(lot)
        for kids in self.children.values():
            kids.sort(key=lambda k: (-Decimal(k.attributed_amount), k.lot_ref))

        self.origin_amount = quantize_amount(self.origin.origin_amount)
        self._freezable: Optional[Dict[UUID, Decimal]] = None

    # ------------------------------------------------------------ tree helpers

    @property
    def seed_tx(self) -> Optional[TxRow]:
        return self.txs.get(self.origin.seed_transaction_id)

    def pseudo(self, account_id: Optional[UUID]) -> Optional[str]:
        acc = self.accounts.get(account_id) if account_id else None
        return acc.pseudo_id if acc else None

    def is_leaf(self, lot: FundLot) -> bool:
        return not self.children.get(lot.id)

    def preorder(self) -> List[FundLot]:
        """Every block, depth-first from the root, children in Merkle order."""
        if self.root is None:
            return []
        out, stack = [], [self.root]
        while stack:
            lot = stack.pop()
            out.append(lot)
            stack.extend(reversed(self.children.get(lot.id, [])))
        return out

    def leaves(self) -> List[FundLot]:
        """Leaf blocks in Merkle leaf order."""
        return [lot for lot in self.preorder() if self.is_leaf(lot)]

    def path_to(self, lot: FundLot) -> List[FundLot]:
        """Blocks from the root down to lot."""
        path = [lot]
        while path[-1].parent_lot_id is not None and path[-1].parent_lot_id in self.by_id:
            path.append(self.by_id[path[-1].parent_lot_id])
        return list(reversed(path))

    def is_hashed(self) -> bool:
        """False for runs (or lots) that predate hash-linked blocks."""
        return (
            self.run.merkle_root is not None
            and self.root is not None
            and all(lot.block_hash is not None for lot in self.lots)
        )

    # ------------------------------------------------------------ hashing

    def seed_hash(self) -> Optional[str]:
        tx = self.seed_tx
        if tx is None:
            return None
        return bh.seed_hash(
            origin_ref=self.origin.origin_ref,
            seed_tx_ref=tx.ref,
            from_pseudo=self.pseudo(tx.sender_id),
            to_pseudo=self.pseudo(tx.receiver_id),
            amount=self.origin.origin_amount,
            ts=tx.timestamp,
        )

    def recompute_hash(self, lot: FundLot) -> Optional[str]:
        """Block hash from the stored row (same fields as lot_chain.recompute_block_hash)."""
        if lot.lot_kind is None or lot.event_at is None:
            return None
        tx = self.txs.get(lot.source_transaction_id) if lot.lot_kind in MOVE_KINDS else None
        return bh.block_hash(
            run_id=lot.trace_run_id,
            lot_ref=lot.lot_ref,
            parent_hash=lot.parent_hash,
            tx=lot_chain.tx_label(lot.lot_kind, tx.ref if tx else None),
            from_pseudo=self.pseudo(tx.sender_id) if tx else None,
            to_pseudo=self.pseudo(lot.current_account_id),
            amount=lot.attributed_amount,
            hop=lot.hop_count,
            ts=lot.event_at,
            policy=self.run.allocation_policy.value,
        )

    # ------------------------------------------------------------ holds

    def account_layers(self) -> Dict[UUID, int]:
        """Layer per account: 1 = the account that received directly from the victim."""
        out: Dict[UUID, int] = {}
        for lot in self.lots:
            layer = (lot.hop_count or 0) + 1
            if lot.current_account_id not in out or layer < out[lot.current_account_id]:
                out[lot.current_account_id] = layer
        return out

    def holds(self) -> List[Dict[str, Any]]:
        """Freezable recommendations: retained taint capped by the account's current balance
        and the reported amount (hold up to the traced amount only, never the whole account)."""
        retained: Dict[UUID, Decimal] = {}
        for ep in self.endpoints.values():
            if ep.category == EndpointCategory.RETAINED_BALANCE:
                retained[ep.account_id] = retained.get(ep.account_id, ZERO) + Decimal(ep.attributed_amount)
        layers = self.account_layers()
        rows = []
        for account_id, amount in retained.items():
            acc = self.accounts.get(account_id)
            balance = quantize_amount(acc.current_balance) if acc else ZERO
            traced = quantize_amount(amount)
            caps = [(traced, "traced_lots")]
            if acc is not None:
                caps.append((max(balance, ZERO), "balance"))
            caps.append((self.origin_amount, "reported_amount"))
            recommended, basis = caps[0]
            for cap, name in caps[1:]:
                if cap < recommended:
                    recommended, basis = cap, name
            recommended = quantize_amount(recommended)
            over = acc is not None and balance > recommended
            layer = layers.get(account_id)
            rows.append({
                "account_id": account_id,
                "pseudo_id": acc.pseudo_id if acc else str(account_id),
                "bank_code": acc.bank_code if acc else None,
                "amount_to_hold": quantize_amount(min(amount, max(balance, ZERO))),
                "basis": "RETAINED_BALANCE",
                "current_balance": balance,
                "layer": layer,
                "layer_label": f"L{layer}" if layer is not None else None,
                "traced_tainted_amount": traced,
                "recommended_hold": recommended,
                "hold_cap_basis": basis,
                "over_freeze": over,
                "release_amount": quantize_amount(balance - recommended) if over else ZERO,
                "rationale": (
                    "Per the I4C CFCFRMS SOP, hold up to the traced amount only "
                    f"({recommended}), not the whole account."
                ),
            })
        rows.sort(key=lambda r: (-r["amount_to_hold"], r["pseudo_id"]))
        return rows

    def freezable_by_lot(self) -> Dict[UUID, Decimal]:
        """Split each account's hold across its RETAINED_BALANCE leaves, in Merkle leaf order."""
        if self._freezable is None:
            budget = {h["account_id"]: h["amount_to_hold"] for h in self.holds()}
            out: Dict[UUID, Decimal] = {}
            for lot in self.leaves():
                ep = self.endpoints.get(lot.id)
                if ep is None or ep.category != EndpointCategory.RETAINED_BALANCE:
                    continue
                left = budget.get(ep.account_id, ZERO)
                take = min(Decimal(ep.attributed_amount), left)
                out[lot.id] = quantize_amount(take)
                budget[ep.account_id] = left - take
            self._freezable = out
        return self._freezable

    # ------------------------------------------------------------ blocks

    def stop_reason(self, lot: FundLot) -> Optional[str]:
        """Why a leaf block ends the trail (None for inner blocks)."""
        if not self.is_leaf(lot):
            return None
        if lot.lot_kind in ("CYCLE", "HOP_LIMIT"):
            return lot.lot_kind
        ep = self.endpoints.get(lot.id)
        if ep is None:
            return None
        mapped = STOP_BY_CATEGORY.get(ep.category)
        if mapped is not None:
            return mapped
        if ep.category == EndpointCategory.RETAINED_BALANCE:
            floor = Decimal(self.run.min_amount) if self.run.min_amount is not None else ZERO
            if floor > 0 and Decimal(lot.attributed_amount) < floor:
                return "DE_MINIMIS"
            return "RESIDUAL_IN_ACCOUNT"
        return None


    def block(self, lot: FundLot, with_children: bool = True) -> Dict[str, Any]:
        tx = self.txs.get(lot.source_transaction_id) if lot.source_transaction_id else None
        moves = lot.lot_kind in MOVE_KINDS or (lot.lot_kind is None and tx is not None)
        if lot.parent_lot_id is None or lot.parent_lot_id not in self.by_id:
            kind = "ROOT"
        elif self.is_leaf(lot):
            kind = "ENDPOINT"
        else:
            kind = "TRANSFER"

        acc = self.accounts.get(lot.current_account_id)
        sender = self.accounts.get(tx.sender_id) if (tx and moves) else None
        score = self.risk.get(lot.current_account_id)
        risk = None
        if score is not None:
            s = max(0, min(100, int(round(score * 100))))
            risk = {"score": s, "band": risk_band(s)}

        ts = as_utc(lot.event_at) if lot.event_at is not None else (as_utc(tx.timestamp) if tx else None)
        dwell = None
        if lot.lot_kind == "TRANSFER" and lot.parent_lot_id in self.by_id:
            parent = self.by_id[lot.parent_lot_id]
            if lot.event_at is not None and parent.event_at is not None:
                dwell = int((as_utc(lot.event_at) - as_utc(parent.event_at)).total_seconds())

        ep = self.endpoints.get(lot.id)
        endpoint = None
        if ep is not None:
            endpoint = {
                "category": ep.category.value,
                "reason": ep.reason,
                "freezable_amount": self.freezable_by_lot().get(lot.id, ZERO),
            }

        out: Dict[str, Any] = {
            "lot_id": lot.id,
            "lot_ref": lot.lot_ref,
            "parent_lot_id": lot.parent_lot_id,
            "hop": lot.hop_count,
            "kind": kind,
            "transfer_ref": (tx.ref if (tx and moves) else lot.lot_kind),
            "channel": tx.channel if (tx and moves) else None,
            "from_pseudo_id": sender.pseudo_id if sender else None,
            "from_bank_code": sender.bank_code if sender else None,
            "account_pseudo_id": acc.pseudo_id if acc else None,
            "account_bank_code": acc.bank_code if acc else None,
            "account_risk": risk,
            "amount": quantize_amount(lot.attributed_amount),
            "pct_of_origin": pct(lot.attributed_amount, self.origin_amount),
            "timestamp": ts,
            "dwell_seconds": dwell,
            "block_hash": lot.block_hash,
            "parent_hash": lot.parent_hash,
            "endpoint": endpoint,
        }
        reason = self.stop_reason(lot)
        out["stop_reason"] = reason
        out["chain_status"] = (
            None if not self.is_leaf(lot)
            else ("documentary_chain_broken" if reason == "OFFRAMP_ATM" else "intact")
        )
        if with_children:
            out["children"] = []
        return out

    def tree(self) -> Optional[Dict[str, Any]]:
        """The nested block tree, built iteratively (no recursion limit on deep chains)."""
        if self.root is None:
            return None
        built: Dict[UUID, Dict[str, Any]] = {}
        for lot in self.preorder():
            node = self.block(lot)
            built[lot.id] = node
            if lot is not self.root:
                built[lot.parent_lot_id]["children"].append(node)
        return built[self.root.id]

    # ------------------------------------------------------------ trail and proof

    def proof_for(self, leaf: FundLot) -> Tuple[List[Dict[str, str]], int]:
        leaves = self.leaves()
        index = next(i for i, lot in enumerate(leaves) if lot.id == leaf.id)
        return bh.merkle_proof([lot.block_hash for lot in leaves], index), index

    # ------------------------------------------------------------ verification

    def verify(self, leaf: Optional[FundLot] = None) -> Dict[str, Any]:
        """Recompute every block hash (or one trail's) and the Merkle root from stored rows.

        hash_ok: the stored hash matches the block's stored contents. parent_ok: the
        stored parent_hash matches the parent's stored block_hash (for the root, the
        recomputed seed event hash). first_broken is the first failing block, root first.
        """
        blocks = self.path_to(leaf) if leaf is not None else self.preorder()
        seed = self.seed_hash()
        recomputed: Dict[UUID, Optional[str]] = {}
        links, first_broken = [], None
        for lot in blocks:
            rh = self.recompute_hash(lot)
            recomputed[lot.id] = rh
            hash_ok = lot.block_hash is not None and rh == lot.block_hash
            if lot.parent_lot_id is None or lot.parent_lot_id not in self.by_id:
                parent_ok = seed is not None and lot.parent_hash == seed
            else:
                parent_ok = lot.parent_hash == self.by_id[lot.parent_lot_id].block_hash
            links.append({
                "lot_id": lot.id,
                "lot_ref": lot.lot_ref,
                "stored_hash": lot.block_hash,
                "recomputed_hash": rh,
                "hash_ok": hash_ok,
                "parent_ok": parent_ok,
            })
            if first_broken is None and not (hash_ok and parent_ok):
                if not hash_ok:
                    reason = "Stored block hash does not match the block's stored contents."
                elif lot.parent_lot_id is None:
                    reason = "Root parent hash does not match the seed event hash."
                else:
                    reason = "Parent hash does not match the parent block's stored hash."
                first_broken = {"lot_id": lot.id, "lot_ref": lot.lot_ref, "reason": reason}

        stored_root = self.run.merkle_root
        if leaf is not None:
            # Fold the recomputed leaf hash up the stored sibling path.
            proof, _ = self.proof_for(leaf)
            leaf_hash = recomputed.get(leaf.id)
            recomputed_root = None
            if leaf_hash is not None:
                node = bytes.fromhex(leaf_hash)
                for step in proof:
                    sib = bytes.fromhex(step["hash"])
                    node = bh._pair(sib, node) if step["position"] == "L" else bh._pair(node, sib)
                recomputed_root = node.hex()
            included: Optional[bool] = recomputed_root is not None and recomputed_root == stored_root
            merkle_ok = bool(included)
        else:
            leaf_hashes = [recomputed.get(lot.id) for lot in self.leaves()]
            recomputed_root = None if any(h is None for h in leaf_hashes) else bh.merkle_root(leaf_hashes)
            included = None
            merkle_ok = recomputed_root is not None and recomputed_root == stored_root

        if first_broken is None and not merkle_ok:
            target = leaf if leaf is not None else self.root
            first_broken = {
                "lot_id": target.id,
                "lot_ref": target.lot_ref,
                "reason": "Recomputed Merkle root does not match the stored root.",
            }

        checks = [{
            "name": "merkle_root",
            "ok": merkle_ok,
            "message": "Merkle root matches." if merkle_ok else "Recomputed Merkle root does not match the stored root.",
        }]
        if leaf is None:
            reachable = {lot.id for lot in self.preorder()}
            unreachable = [lot for lot in self.lots if lot.id not in reachable and lot not in self.orphans]
            stray = self.orphans + unreachable
            ok = not stray
            message = (
                "Every block is reachable from the single root."
                if ok else
                f"{len(self.orphans)} orphan block(s) with a missing or absent parent and "
                f"{len(unreachable)} block(s) unreachable from the root: "
                + ", ".join(lot.lot_ref for lot in stray[:10])
                + ("..." if len(stray) > 10 else "")
            )
            checks.append({"name": "tree_integrity", "ok": ok, "message": message})
            if not ok and first_broken is None:
                first_broken = {"lot_id": stray[0].id, "lot_ref": stray[0].lot_ref, "reason": message}

        return {
            "run_id": self.run.id,
            "scope": "trail" if leaf is not None else "run",
            "checks": checks,
            "verified": first_broken is None,
            "checked_blocks": len(blocks),
            "links": links,
            "merkle": {"stored_root": stored_root, "recomputed_root": recomputed_root, "included": included},
            "first_broken": first_broken,
            "verified_at": datetime.now(timezone.utc),
        }

    # ------------------------------------------------------------ aggregates

    def buckets(self) -> Dict[str, Any]:
        """Seed amount split by what stopped each leaf block; check_ok when the buckets sum to it exactly."""
        names = {
            "RESIDUAL_IN_ACCOUNT": "residual", "OFFRAMP_ATM": "cashed_out", "OFFRAMP_MERCHANT": "merchant",
            "OFFRAMP_CRYPTO": "crypto", "EXTERNAL_BANK": "external_bank", "DE_MINIMIS": "dissipated",
            "HOP_LIMIT": "dissipated", "CYCLE": "dissipated",
        }
        totals = {n: ZERO for n in ("residual", "cashed_out", "merchant", "crypto", "external_bank", "dissipated", "unattributed")}
        for lot in self.leaves():
            totals[names.get(self.stop_reason(lot), "unattributed")] += Decimal(lot.attributed_amount)
        totals = {k: quantize_amount(v) for k, v in totals.items()}
        diff = quantize_amount(self.origin_amount - sum(totals.values(), ZERO))
        return {"buckets": totals, "check_ok": diff == ZERO, "difference": diff}

    def exposure(self) -> List[Dict[str, Any]]:
        """Endpoint amounts by category. Direct: hop <= 1 (the seed receiver and its first
        transfers); indirect: hop >= 2."""
        rows: Dict[EndpointCategory, Dict[str, Decimal]] = {}
        for lot_id, ep in self.endpoints.items():
            lot = self.by_id.get(lot_id)
            hop = lot.hop_count if lot is not None else 0
            row = rows.setdefault(ep.category, {"direct": ZERO, "indirect": ZERO})
            row["direct" if hop <= 1 else "indirect"] += Decimal(ep.attributed_amount)
        out = []
        for cat in EndpointCategory:
            if cat not in rows:
                continue
            total = rows[cat]["direct"] + rows[cat]["indirect"]
            out.append({
                "category": cat.value,
                "direct": quantize_amount(rows[cat]["direct"]),
                "indirect": quantize_amount(rows[cat]["indirect"]),
                "total": quantize_amount(total),
                "pct": pct(total, self.origin_amount),
            })
        return out

    def layers(self) -> List[Dict[str, Any]]:
        """Accounts by layer (1 = seed receiver, layer = hop + 1) with what each block of
        traced money brought in, passed on (transfer children) and kept (leaf children)."""
        acc_rows: Dict[Tuple[int, UUID], Dict[str, Decimal]] = {}
        for lot in self.lots:
            if lot.lot_kind is not None and lot.lot_kind not in MOVE_KINDS:
                continue  # leaves that hold funds in place are counted as their parent's retained
            parent = self.by_id.get(lot.parent_lot_id) if lot.parent_lot_id else None
            if parent is not None and parent.current_account_id == lot.current_account_id:
                continue  # cash-out (ATM) block: money left the account, counted as forwarded
            key = (lot.hop_count + 1, lot.current_account_id)
            row = acc_rows.setdefault(key, {"received": ZERO, "forwarded": ZERO, "retained": ZERO})
            row["received"] += Decimal(lot.attributed_amount)
            for kid in self.children.get(lot.id, []):
                if kid.lot_kind in MOVE_KINDS or (kid.lot_kind is None and kid.current_account_id != lot.current_account_id):
                    row["forwarded"] += Decimal(kid.attributed_amount)
                else:
                    row["retained"] += Decimal(kid.attributed_amount)

        layers: Dict[int, List[Dict[str, Any]]] = {}
        for (layer, account_id), row in acc_rows.items():
            acc = self.accounts.get(account_id)
            layers.setdefault(layer, []).append({
                "pseudo_id": acc.pseudo_id if acc else str(account_id),
                "bank_code": acc.bank_code if acc else None,
                "received": quantize_amount(row["received"]),
                "forwarded": quantize_amount(row["forwarded"]),
                "retained": quantize_amount(row["retained"]),
            })
        out = []
        for layer in sorted(layers):
            accounts = sorted(layers[layer], key=lambda a: (-a["received"], a["pseudo_id"]))
            out.append({
                "layer": layer,
                "accounts": accounts,
                "total_received": quantize_amount(sum((a["received"] for a in accounts), ZERO)),
            })
        return out
