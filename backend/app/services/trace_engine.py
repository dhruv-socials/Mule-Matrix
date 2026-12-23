"""Temporal trace engine for Mule Matrix.

Runs a forward trace from a case origin: the per-account ledger replay
(ledger_replay.py) attributes the reported money under the chosen policy (FIFO, LIFO,
PROPORTIONAL or LIBR), then this module persists the result as hash-linked fund lot
blocks with a Merkle root, endpoint observations on every leaf, and account assessments.

A run is one database transaction: rows only flush while it runs and the run commits
once at the end. If anything fails, the run's lots and endpoints are rolled back and
only a FAILED TraceRun row (with error_message) is kept.
"""

from collections import defaultdict
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional, Set, Tuple
from uuid import UUID, uuid4

from sqlalchemy import or_
from sqlalchemy.orm import Session, lazyload

from app.models.account import Account
from app.models.assessment import AccountAssessment
from app.models.bank import Bank
from app.models.case import Case, CaseStatus
from app.models.endpoint import EndpointObservation
from app.models.fund_lot import FundLot, LotStatus
from app.models.lineage_event import LineageEvent, LineageEventType
from app.models.origin import Origin
from app.models.trace_run import AllocationPolicy, TraceDirection, TraceRun, TraceStatus
from app.models.transaction import Transaction
from app.services import block_hash as bh
from app.services import lot_chain
from app.services.assessment_service import AssessmentService
from app.services.audit_service import AuditService
from app.services.ledger_replay import (
    KIND_SEED,
    KIND_TRANSFER,
    LEAF_KINDS,
    DbLedgerSource,
    LedgerEntry,
    ReplayResult,
    TraceReplay,
    from_cents,
    to_cents,
)
from app.services.provenance_engine import InvariantViolationError, ProvenanceEngine, quantize_amount


def _new_lot_ref() -> str:
    return f"LOT-{uuid4().hex[:12].upper()}"


class TraceEngine:
    @staticmethod
    def execute_trace(
        db: Session,
        case: Case,
        origin: Origin,
        policy: AllocationPolicy = AllocationPolicy.FIFO,
        direction: TraceDirection = TraceDirection.FORWARD,
        max_hops: int = 10,
        window_start: Optional[datetime] = None,
        window_end: Optional[datetime] = None,
        actor: str = "investigator",
        min_amount: Optional[Decimal] = None,
    ) -> TraceRun:
        """Run a full temporal trace on an origin within a case (one DB transaction)."""
        policy = AllocationPolicy(policy)
        min_amount = quantize_amount(min_amount if min_amount is not None else Decimal("0.00"))
        params = dict(
            id=uuid4(),
            case_id=case.id,
            origin_id=origin.id,
            allocation_policy=policy,
            direction=direction,
            max_hops=max_hops,
            window_start=window_start,
            window_end=window_end,
            min_amount=min_amount,
            started_at=datetime.now(timezone.utc),
        )
        case_ref, origin_ref = case.case_ref, origin.origin_ref

        try:
            if min_amount < Decimal("0.00"):
                raise ValueError("min_amount cannot be negative.")
            if max_hops < 0:
                raise ValueError("max_hops cannot be negative.")
            trace_run = TraceRun(
                **params,
                status=TraceStatus.RUNNING,
                total_attributed=Decimal("0.00"),
                total_endpoints=0,
                total_accounts_discovered=0,
                cycles_detected=0,
                hash_version=bh.HASH_VERSION,
            )
            db.add(trace_run)
            db.flush()

            # 1. Replay the ledgers of every account the reported money reaches.
            source = DbLedgerSource(db)
            seed = source.entry_for(origin.seed_transaction_id)
            if seed is None:
                raise ValueError("Seed transaction not found.")
            result = TraceReplay(
                source=source,
                seed=seed,
                origin_amount=to_cents(origin.origin_amount),
                policy=policy,
                max_hops=max_hops,
                window_start=window_start,
                window_end=window_end,
                min_amount=to_cents(min_amount),
            ).run()

            # 2. Persist the lot tree as hash-linked blocks; endpoints on every leaf.
            endpoints, merkle_root = TraceEngine._persist_blocks(
                db, trace_run, origin, seed, result, source, policy
            )

            # 3. Conservation: the leaves hold exactly the origin amount.
            total_attributed = quantize_amount(
                sum((ep.attributed_amount for ep in endpoints), Decimal("0.00"))
            )
            if total_attributed != quantize_amount(origin.origin_amount):
                raise InvariantViolationError(
                    f"Endpoints hold {total_attributed}, origin amount is {origin.origin_amount}."
                )

            # 4. Assess every account the trace touched.
            discovered = TraceEngine._assess_accounts(db, trace_run, origin, seed, result, source)

            # 5. Finalise.
            trace_run.total_attributed = total_attributed
            trace_run.total_endpoints = len(endpoints)
            trace_run.total_accounts_discovered = len(discovered)
            trace_run.cycles_detected = len(result.cycles)
            trace_run.merkle_root = merkle_root
            trace_run.status = TraceStatus.COMPLETED
            trace_run.completed_at = datetime.now(timezone.utc)
            case.status = CaseStatus.TRACED

            AuditService.log(
                db=db,
                actor=actor,
                action="TRACE_RUN_COMPLETED",
                target_type="trace_run",
                target_id=str(trace_run.id),
                details={
                    "case_ref": case_ref,
                    "origin_ref": origin_ref,
                    "policy": policy.value,
                    "min_amount": str(min_amount),
                    "endpoints_count": len(endpoints),
                    "discovered_accounts": len(discovered),
                    "cycles_detected": len(result.cycles),
                    "merkle_root": merkle_root,
                },
                commit=False,
            )
            db.commit()
            return trace_run

        except Exception as exc:
            db.rollback()
            failed = TraceRun(
                **params,
                status=TraceStatus.FAILED,
                error_message=str(exc) or exc.__class__.__name__,
                total_attributed=Decimal("0.00"),
                total_endpoints=0,
                total_accounts_discovered=0,
                cycles_detected=0,
                completed_at=datetime.now(timezone.utc),
            )
            db.add(failed)
            AuditService.log(
                db=db,
                actor=actor,
                action="TRACE_RUN_FAILED",
                target_type="trace_run",
                target_id=str(params["id"]),
                details={"case_ref": case_ref, "origin_ref": origin_ref, "policy": policy.value},
                result="FAILED",
                reason=str(exc)[:500],
                commit=False,
            )
            db.commit()
            raise

    @staticmethod
    def _persist_blocks(
        db: Session,
        trace_run: TraceRun,
        origin: Origin,
        seed: LedgerEntry,
        result: ReplayResult,
        source: DbLedgerSource,
        policy: AllocationPolicy,
    ) -> Tuple[List[EndpointObservation], Optional[str]]:
        """Write the replayed lot tree as hash-linked FundLot blocks and leaf endpoints."""
        now = datetime.now(timezone.utc)
        pseudo = lambda account_id: source.account(account_id).pseudo_id  # noqa: E731
        seed_parent = bh.seed_hash(
            origin_ref=origin.origin_ref,
            seed_tx_ref=seed.ref,
            from_pseudo=pseudo(seed.sender_id),
            to_pseudo=pseudo(seed.receiver_id),
            amount=origin.origin_amount,
            ts=seed.ts,
        )

        rows: Dict[int, FundLot] = {}
        endpoints: List[EndpointObservation] = []
        for sim in result.lots:
            parent = rows.get(sim.parent) if sim.parent is not None else None
            parent_hash = parent.block_hash if parent is not None else seed_parent
            amount = from_cents(sim.amount)
            ref = _new_lot_ref()
            moves = sim.kind in (KIND_SEED, KIND_TRANSFER)
            block = bh.block_hash(
                run_id=trace_run.id,
                lot_ref=ref,
                parent_hash=parent_hash,
                tx=lot_chain.tx_label(sim.kind, sim.entry.ref if moves else None),
                from_pseudo=pseudo(sim.entry.sender_id) if moves else None,
                to_pseudo=pseudo(sim.account_id),
                amount=amount,
                hop=sim.hop,
                ts=sim.arrival,
                policy=policy.value,
            )
            row = FundLot(
                id=uuid4(),
                lot_ref=ref,
                origin_id=origin.id,
                parent_lot_id=parent.id if parent is not None else None,
                trace_run_id=trace_run.id,
                current_account_id=sim.account_id,
                attributed_amount=amount,
                # Leaves hold their funds; inner blocks passed everything to their children.
                remaining_amount=amount if sim.is_leaf else Decimal("0.00"),
                status=LotStatus.ACTIVE if sim.is_leaf else LotStatus.CONSUMED,
                source_transaction_id=sim.entry.tx_id if moves else None,
                hop_count=sim.hop,
                lot_kind=sim.kind,
                event_at=sim.arrival,
                block_hash=block,
                parent_hash=parent_hash,
                created_at=now,
            )
            db.add(row)
            rows[sim.key] = row

            if sim.kind == KIND_SEED:
                event_type, from_acc, desc = (
                    LineageEventType.CREATED, None,
                    f"Root block for origin {origin.origin_ref} via seed {seed.ref}",
                )
            elif sim.kind == KIND_TRANSFER:
                event_type, from_acc, desc = (
                    LineageEventType.SPLIT, sim.entry.sender_id,
                    f"{amount} attributed from {parent.lot_ref} via {sim.entry.ref}",
                )
            else:
                event_type, from_acc, desc = (
                    LineageEventType.ENDPOINT_REACHED, None,
                    f"{amount} of {parent.lot_ref} stops here ({sim.kind})",
                )
            db.add(LineageEvent(
                lot_id=row.id,
                event_type=event_type,
                transaction_id=sim.entry.tx_id if moves else None,
                amount=amount,
                from_account_id=from_acc,
                to_account_id=sim.account_id,
                description=desc,
                created_at=now,
            ))

            if sim.endpoint is not None:
                ep = EndpointObservation(
                    trace_run_id=trace_run.id,
                    lot_id=row.id,
                    account_id=sim.account_id,
                    category=sim.endpoint.category,
                    attributed_amount=amount,
                    last_transaction_id=sim.endpoint.last_tx_id,
                    reason=sim.endpoint.reason,
                    created_at=now,
                )
                db.add(ep)
                endpoints.append(ep)

        leaves = [sim for sim in result.lots if sim.is_leaf]
        if any(sim.endpoint is None for sim in leaves) or len(endpoints) != len(leaves):
            raise InvariantViolationError("Every leaf block must be an endpoint and every endpoint a leaf.")

        children = {sim.key: sim.children for sim in result.lots}
        order = bh.leaf_order(
            result.root.key, children,
            amount_of=lambda k: result.lots[k].amount,
            ref_of=lambda k: rows[k].lot_ref,
        )
        merkle_root = bh.merkle_root([rows[k].block_hash for k in order])
        db.flush()
        return endpoints, merkle_root

    @staticmethod
    def _assess_accounts(
        db: Session,
        trace_run: TraceRun,
        origin: Origin,
        seed: LedgerEntry,
        result: ReplayResult,
        source: DbLedgerSource,
    ) -> Set[UUID]:
        """Assess every account the trace touched, using only that account's transactions."""
        attributed: Dict[UUID, int] = defaultdict(int)
        stopped: Dict[UUID, int] = defaultdict(int)
        hops: Dict[UUID, int] = {}
        for sim in result.lots:
            if sim.kind in (KIND_SEED, KIND_TRANSFER):
                if sim.entry is not None and sim.entry.is_atm:
                    continue  # cash leaving the account, not an inflow
                attributed[sim.account_id] += sim.amount
                hops[sim.account_id] = max(hops.get(sim.account_id, 0), sim.hop)
            elif sim.kind in LEAF_KINDS:
                stopped[sim.account_id] += sim.amount

        discovered: Set[UUID] = {seed.sender_id, seed.receiver_id} | {sim.account_id for sim in result.lots}
        cycle_paths = [[source.account(a).pseudo_id for a in path] for path in result.cycles]
        seed_bank = source.account(seed.sender_id).bank_id
        origin_cents = to_cents(origin.origin_amount)

        accounts = db.query(Account).options(lazyload("*")).filter(Account.id.in_(discovered)).all()
        assessments = []
        for acc in accounts:
            txs = (
                db.query(Transaction)
                .options(lazyload("*"))
                .filter(or_(Transaction.sender_account_id == acc.id, Transaction.receiver_account_id == acc.id))
                .all()
            )
            inflow = attributed.get(acc.id, 0)
            retention = (stopped.get(acc.id, 0) / inflow) if inflow > 0 else None
            data = AssessmentService.assess_account(
                account=acc,
                attributed_amount=from_cents(inflow),
                all_transactions=txs,
                is_seed_account=(acc.id == seed.sender_id),
                hop_count=hops.get(acc.id, 0),
                is_cross_bank=(acc.bank_id != seed_bank),
                cycle_paths=cycle_paths,
                retention_ratio=retention,
            )
            data["account_id"] = acc.id
            data["attributed_amount"] = from_cents(inflow)
            data["attributed_fraction"] = round(inflow / origin_cents, 6) if origin_cents else 0.0
            assessments.append(data)

        AssessmentService.persist_assessments(db, trace_run, assessments)
        return discovered

    @staticmethod
    def get_graph_data(
        db: Session,
        trace_run_id: UUID,
    ) -> Dict[str, Any]:
        """Produce frontend-ready nodes and edges for React Flow visualization.

        Loads the run's rows with lazyload("*") and joins them in memory, so the selectin
        relationships on Account, FundLot and TraceRun never cascade.
        """
        trace_run = db.query(TraceRun).options(lazyload("*")).filter(TraceRun.id == trace_run_id).first()
        if not trace_run:
            raise ValueError("Trace run not found.")

        assessments = (
            db.query(AccountAssessment).options(lazyload("*"))
            .filter(AccountAssessment.trace_run_id == trace_run_id).all()
        )
        endpoints = (
            db.query(EndpointObservation).options(lazyload("*"))
            .filter(EndpointObservation.trace_run_id == trace_run_id).all()
        )
        lots = db.query(FundLot).options(lazyload("*")).filter(FundLot.trace_run_id == trace_run_id).all()
        origin = db.query(Origin).options(lazyload("*")).filter(Origin.id == trace_run.origin_id).first()

        tx_ids = {lot.source_transaction_id for lot in lots if lot.source_transaction_id}
        if origin is not None:
            tx_ids.add(origin.seed_transaction_id)
        txs = {
            tx.id: tx
            for tx in db.query(Transaction).options(lazyload("*")).filter(Transaction.id.in_(tx_ids)).all()
        } if tx_ids else {}
        account_ids = {a.account_id for a in assessments}
        accounts = {
            acc.id: acc
            for acc in db.query(Account).options(lazyload("*")).filter(Account.id.in_(account_ids)).all()
        } if account_ids else {}
        bank_ids = {acc.bank_id for acc in accounts.values()}
        banks = {b.id: b for b in db.query(Bank).options(lazyload("*")).filter(Bank.id.in_(bank_ids)).all()} if bank_ids else {}

        endpoint_map = {ep.account_id: ep for ep in endpoints}

        seed_tx = txs.get(origin.seed_transaction_id) if origin else None
        seed_sender_id = seed_tx.sender_account_id if seed_tx else None

        nodes = []
        for a in assessments:
            acc = accounts.get(a.account_id)
            if acc is None:
                continue
            bank = banks.get(acc.bank_id)
            ep = endpoint_map.get(acc.id)
            nodes.append({
                "id": str(acc.id),
                "label": acc.pseudo_id,
                "pseudo_id": acc.pseudo_id,
                "account_id": str(acc.id),
                "bank_code": bank.code if bank else "UNKNOWN",
                "bank_name": bank.name if bank else "Unknown Bank",
                "account_type": acc.account_type.value,
                "current_balance": acc.current_balance,
                "assessment_category": a.category,
                "confidence_score": a.confidence_score,
                "attributed_amount": a.attributed_amount,
                "is_seed": acc.id == seed_sender_id,
                "is_endpoint": ep is not None,
                "endpoint_type": ep.category.value if ep else None,
            })

        # Edges from child lots and lineage
        edges = []
        edge_seen = set()

        # Seed transaction edge
        if seed_tx:
            edge_id = f"edge-{seed_tx.id}"
            edges.append({
                "id": edge_id,
                "source": str(seed_tx.sender_account_id),
                "target": str(seed_tx.receiver_account_id),
                "transaction_id": str(seed_tx.id),
                "transaction_ref": seed_tx.transaction_ref,
                "amount": seed_tx.amount,
                "currency": seed_tx.currency,
                "timestamp": seed_tx.timestamp,
                "status": seed_tx.status.value,
                "channel": seed_tx.channel.value,
                "attributed_amount": origin.origin_amount,
                "is_reversal": False,
            })
            edge_seen.add(edge_id)

        lots_by_id = {lot.id: lot for lot in lots}
        for lot in lots:
            if lot.source_transaction_id and lot.parent_lot_id:
                parent_lot = lots_by_id.get(lot.parent_lot_id)
                tx = txs.get(lot.source_transaction_id)
                if tx and parent_lot:
                    edge_id = f"edge-{tx.id}-{lot.id}"
                    if edge_id not in edge_seen:
                        edges.append({
                            "id": edge_id,
                            "source": str(parent_lot.current_account_id),
                            "target": str(lot.current_account_id),
                            "transaction_id": str(tx.id),
                            "transaction_ref": tx.transaction_ref,
                            "amount": tx.amount,
                            "currency": tx.currency,
                            "timestamp": tx.timestamp,
                            "status": tx.status.value,
                            "channel": tx.channel.value,
                            "attributed_amount": lot.attributed_amount,
                            "is_reversal": tx.is_reversal,
                        })
                        edge_seen.add(edge_id)

        reconciliation = ProvenanceEngine.reconcile_origin(db, origin, trace_run_id=trace_run.id)

        return {
            "nodes": nodes,
            "edges": edges,
            "summary": {
                "trace_run_id": str(trace_run.id),
                "origin_ref": origin.origin_ref,
                "status": trace_run.status.value,
                "allocation_policy": trace_run.allocation_policy.value,
                "total_attributed": trace_run.total_attributed,
                "discovered_accounts": trace_run.total_accounts_discovered,
                "endpoints_count": trace_run.total_endpoints,
                "cycles_detected": trace_run.cycles_detected,
                "reconciliation": reconciliation,
            },
        }
