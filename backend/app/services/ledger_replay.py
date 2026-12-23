"""Per-account ledger replay for taint attribution.

The trace follows reported (tainted) money forward through accounts by replaying each
touched account's posted ledger in time order. At every instant an account's balance is
its opening balance plus posted credits minus posted debits up to that instant. The
balance is held as an ordered pool of deposits ("parts"): clean money, money held by a
traced fund lot, or inert taint (money held by a hop-limit or cycle leaf, which is never
followed again). Each debit draws from the pool according to the allocation policy:

- FIFO: the oldest parts first (clean or tainted).
- LIFO: the newest parts first.
- PROPORTIONAL (haircut / pro rata): every part gives up debit x part / balance, so the
  debit carries taint = debit x tainted_balance / total_balance at that instant.
- LIBR (lowest intermediate balance rule): clean parts first; taint is drawn only once
  the clean balance is exhausted, pro rata across the tainted parts. Later clean
  deposits never refill taint, so the tainted balance can never exceed the lowest
  intermediate total balance.

Draws keep the drawn parts in pool order, so a deposit at the receiver preserves the
order the money had at the sender ("first in" stays first in). All arithmetic is in
integer paise; pro rata shares use largest-remainder rounding so they always add up.

The whole trace is a single event simulation in global time order (timestamp, then
transaction_ref). An account joins the simulation when traced money first reaches it;
its earlier ledger is then replayed as clean history. Each transaction is processed
once, so several lots at the same account can all contribute to one debit (fan-in),
limited by the transaction's remaining capacity, and nothing can loop forever.

This module never writes to the database; trace_engine persists the result.
"""

import heapq
import itertools
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from typing import Dict, Iterable, List, Optional, Protocol, Sequence, Tuple
from uuid import UUID

from sqlalchemy.orm import Session

from app.models.account import Account, AccountType
from app.models.bank import Bank
from app.models.endpoint import EndpointCategory
from app.models.trace_run import AllocationPolicy
from app.models.transaction import PaymentChannel, Transaction, TransactionStatus
from app.services.timeutil import as_utc

KIND_SEED = "SEED"
KIND_TRANSFER = "TRANSFER"
KIND_RETAINED = "RETAINED"
KIND_HOP_LIMIT = "HOP_LIMIT"
KIND_CYCLE = "CYCLE"
LEAF_KINDS = (KIND_RETAINED, KIND_HOP_LIMIT, KIND_CYCLE)


class LedgerReplayError(Exception):
    """The replay found ledger data it cannot account for."""


def to_cents(value) -> int:
    if not isinstance(value, Decimal):
        value = Decimal(str(value))
    return int((value * 100).to_integral_value())


def from_cents(cents: int) -> Decimal:
    return (Decimal(cents) / Decimal(100)).quantize(Decimal("0.01"))


# ---------------------------------------------------------------- ledger data

@dataclass(frozen=True)
class LedgerEntry:
    tx_id: UUID
    ref: str
    sender_id: UUID
    receiver_id: UUID
    amount: int  # paise
    ts: datetime  # aware UTC
    channel: str

    @property
    def key(self) -> Tuple[datetime, str]:
        return (self.ts, self.ref)

    @property
    def is_atm(self) -> bool:
        return self.channel == PaymentChannel.ATM.value

    def debits(self, account_id: UUID) -> bool:
        return self.sender_id == account_id

    def credits(self, account_id: UUID) -> bool:
        # An ATM withdrawal is cash leaving the account; it credits nobody.
        return self.receiver_id == account_id and self.sender_id != account_id and not self.is_atm


@dataclass(frozen=True)
class AccountInfo:
    id: UUID
    pseudo_id: str
    account_type: str
    bank_id: Optional[UUID]
    bank_code: Optional[str]
    bank_name: Optional[str]
    bank_participating: bool


class LedgerSource(Protocol):
    def ledger(self, account_id: UUID) -> List[LedgerEntry]: ...

    def account(self, account_id: UUID) -> AccountInfo: ...


def account_ledger(entries: Iterable[LedgerEntry], account_id: UUID) -> List[LedgerEntry]:
    """Posted entries that move this account's balance, in replay order.

    A self-transfer that is not an ATM withdrawal moves nothing and is dropped.
    """
    seen = set()
    out = []
    for e in entries:
        if e.tx_id in seen:
            continue
        seen.add(e.tx_id)
        if e.debits(account_id) or e.credits(account_id):
            if e.sender_id == e.receiver_id and not e.is_atm:
                continue
            out.append(e)
    out.sort(key=lambda e: e.key)
    return out


def derive_opening(ledger: Sequence[LedgerEntry], account_id: UUID) -> int:
    """Opening balance (paise) for an account's replay.

    The stored ledger does not always explain where an account's early money came from
    (seeded balances, reversed compensations that never posted). So the opening balance
    is derived as the smallest clean balance that keeps the replay solvent: run the net
    of posted credits minus debits in replay order and take
        opening = max(0, -min(running net)).
    With that opening, replaying the posted transactions never makes the balance
    negative, and the opening money is treated as clean and older than any deposit.
    """
    running = 0
    lowest = 0
    for e in ledger:
        if e.credits(account_id):
            running += e.amount
        if e.debits(account_id):
            running -= e.amount
        lowest = min(lowest, running)
    return -lowest


# ---------------------------------------------------------------- the pool

@dataclass
class Part:
    amount: int  # paise
    lot: Optional[int] = None  # key of the traced lot holding this money; None = untraced
    inert: bool = False  # tainted but held by a hop-limit / cycle leaf, never followed

    @property
    def tainted(self) -> bool:
        return self.lot is not None or self.inert


def pro_rata(amount: int, weights: Sequence[int]) -> List[int]:
    """Split amount across weights in proportion, largest remainder, ties to lower index.

    Each share is at most its weight when amount <= sum(weights).
    """
    total = sum(weights)
    if amount == 0 or total == 0:
        return [0] * len(weights)
    shares = [amount * w // total for w in weights]
    remainders = [(amount * w) % total for w in weights]
    left = amount - sum(shares)
    order = sorted(range(len(weights)), key=lambda i: (-remainders[i], i))
    for i in order[:left]:
        shares[i] += 1
    return shares


class Pool:
    """An account's balance as an ordered list of parts (oldest first)."""

    def __init__(self, opening: int = 0):
        self.parts: List[Part] = []
        if opening > 0:
            self.parts.append(Part(opening))

    @property
    def total(self) -> int:
        return sum(p.amount for p in self.parts)

    @property
    def tainted_total(self) -> int:
        return sum(p.amount for p in self.parts if p.tainted)

    def deposit(self, parts: Iterable[Part]) -> None:
        for p in parts:
            if p.amount <= 0:
                continue
            last = self.parts[-1] if self.parts else None
            if last is not None and not last.tainted and not p.tainted:
                last.amount += p.amount  # adjacent clean money is interchangeable
            else:
                self.parts.append(Part(p.amount, p.lot, p.inert))

    def draw(self, amount: int, policy: AllocationPolicy) -> List[Part]:
        """Remove `amount` from the pool under `policy`; return the drawn parts in pool order."""
        if amount < 0:
            raise LedgerReplayError("Cannot draw a negative amount.")
        if amount > self.total:
            raise LedgerReplayError(
                f"Debit of {from_cents(amount)} exceeds the replayed balance {from_cents(self.total)}."
            )
        n = len(self.parts)
        takes = [0] * n
        if policy == AllocationPolicy.FIFO:
            self._take_in_order(amount, range(n), takes)
        elif policy == AllocationPolicy.LIFO:
            self._take_in_order(amount, range(n - 1, -1, -1), takes)
        elif policy == AllocationPolicy.PROPORTIONAL:
            takes = pro_rata(amount, [p.amount for p in self.parts])
        elif policy == AllocationPolicy.LIBR:
            clean_idx = [i for i, p in enumerate(self.parts) if not p.tainted]
            rest = self._take_in_order(amount, clean_idx, takes)
            taint_idx = [i for i, p in enumerate(self.parts) if p.tainted]
            for i, share in zip(taint_idx, pro_rata(rest, [self.parts[i].amount for i in taint_idx])):
                takes[i] += share
        else:
            raise LedgerReplayError(f"Unknown allocation policy {policy}.")

        drawn = []
        for part, take in zip(self.parts, takes):
            if take > 0:
                drawn.append(Part(take, part.lot, part.inert))
                part.amount -= take
        self.parts = [p for p in self.parts if p.amount > 0]
        return drawn

    def _take_in_order(self, amount: int, indexes: Iterable[int], takes: List[int]) -> int:
        """Take from parts in the given order; return what is still left to take."""
        left = amount
        for i in indexes:
            if left == 0:
                break
            take = min(left, self.parts[i].amount - takes[i])
            takes[i] += take
            left -= take
        return left


# ---------------------------------------------------------------- simulation result

@dataclass
class SimEndpoint:
    category: EndpointCategory
    reason: str
    last_tx_id: Optional[UUID]


@dataclass
class SimLot:
    key: int
    parent: Optional[int]
    kind: str
    account_id: UUID
    amount: int
    hop: int
    arrival: datetime
    entry: Optional[LedgerEntry]  # the transfer that created it (the seed for the root)
    path: Tuple[UUID, ...]  # accounts on this lot's branch, seed receiver first
    remaining: int = 0
    children: List[int] = field(default_factory=list)
    endpoint: Optional[SimEndpoint] = None

    @property
    def is_leaf(self) -> bool:
        return not self.children


@dataclass
class ReplayResult:
    lots: List[SimLot]  # creation order: a parent always comes before its children
    cycles: List[List[UUID]]  # account paths closed by a cycle termination
    accounts_replayed: int

    @property
    def root(self) -> SimLot:
        return self.lots[0]

    def leaves(self) -> List[SimLot]:
        return [lot for lot in self.lots if lot.is_leaf]


# ---------------------------------------------------------------- the replay

class TraceReplay:
    def __init__(
        self,
        source: LedgerSource,
        seed: LedgerEntry,
        origin_amount: int,
        policy: AllocationPolicy,
        max_hops: int = 10,
        window_start: Optional[datetime] = None,
        window_end: Optional[datetime] = None,
        min_amount: int = 0,
    ):
        if origin_amount <= 0 or origin_amount > seed.amount:
            raise LedgerReplayError("Origin amount must be positive and no more than the seed amount.")
        self.source = source
        self.seed = seed
        self.origin_amount = origin_amount
        self.policy = policy
        self.max_hops = max_hops
        self.window_start = as_utc(window_start)
        self.window_end = as_utc(window_end)
        self.min_amount = max(0, min_amount)

        self.lots: List[SimLot] = []
        self.cycles: List[List[UUID]] = []
        self.pools: Dict[UUID, Pool] = {}
        self.ledgers: Dict[UUID, List[LedgerEntry]] = {}
        self.capacity: Dict[UUID, int] = {}  # taint each transaction can still carry
        self._processed: set = set()
        self._heap: list = []
        self._seq = itertools.count()

    # -- helpers

    def _new_lot(self, **kw) -> SimLot:
        lot = SimLot(key=len(self.lots), **kw)
        self.lots.append(lot)
        if lot.parent is not None:
            self.lots[lot.parent].children.append(lot.key)
        return lot

    def _in_window(self, ts: datetime) -> bool:
        if self.window_start and ts < self.window_start:
            return False
        if self.window_end and ts > self.window_end:
            return False
        return True

    def _push(self, account_id: UUID, index: int) -> None:
        ledger = self.ledgers[account_id]
        if index < len(ledger):
            heapq.heappush(self._heap, (ledger[index].key, next(self._seq), account_id, index))

    def _activate(self, account_id: UUID, at: LedgerEntry) -> None:
        """Bring an account into the replay just before entry `at`.

        Its earlier history is replayed as clean money, starting from the derived opening.
        """
        ledger = account_ledger(self.source.ledger(account_id), account_id)
        self.ledgers[account_id] = ledger
        pool = Pool(derive_opening(ledger, account_id))
        index = None
        for i, e in enumerate(ledger):
            if e.tx_id == at.tx_id:
                index = i
                break
            if e.credits(account_id):
                pool.deposit([Part(e.amount)])
            if e.debits(account_id):
                pool.draw(e.amount, self.policy)
        if index is None:
            raise LedgerReplayError(f"Transaction {at.ref} is missing from the ledger of the account it credits.")
        self.pools[account_id] = pool
        self._push(account_id, index + 1)

    def _offramp(self, e: LedgerEntry) -> Optional[Tuple[EndpointCategory, str]]:
        if e.is_atm:
            return (
                EndpointCategory.ATM_WITHDRAWAL,
                f"Cash withdrawal observed via ATM channel ({e.ref}). Account trail ends at cash out.",
            )
        receiver = self.source.account(e.receiver_id)
        if receiver.account_type == AccountType.MERCHANT.value or e.channel == PaymentChannel.MERCHANT_POS.value:
            return (
                EndpointCategory.MERCHANT_PAYMENT,
                "Payment settled with verified commercial merchant. Not assumed criminal.",
            )
        if not receiver.bank_participating:
            return (
                EndpointCategory.EXTERNAL_BANK,
                f"Funds transferred to non-participating institution ({receiver.bank_name}). "
                "External network boundary reached.",
            )
        if receiver.account_type == AccountType.WALLET.value:
            return (
                EndpointCategory.WALLET_TRANSFER,
                "Prepaid wallet load observed. Wallet provider records required for further tracking.",
            )
        return None

    def _stop_leaf(self, lot: SimLot, kind: str, reason: str) -> None:
        """Funds stop at lot's account: hang a leaf holding all of it under the lot."""
        lot.remaining = 0
        self._new_lot(
            parent=lot.key, kind=kind, account_id=lot.account_id, amount=lot.amount, hop=lot.hop,
            arrival=lot.arrival, entry=None, path=lot.path,
            endpoint=SimEndpoint(EndpointCategory.NO_FURTHER_RECORD, reason, lot.entry.tx_id if lot.entry else None),
        )

    def _pseudo(self, account_id: UUID) -> str:
        return self.source.account(account_id).pseudo_id

    # -- run

    def run(self) -> ReplayResult:
        seed = self.seed
        receiver = seed.receiver_id
        if not seed.credits(receiver):
            raise LedgerReplayError("The seed transaction does not credit an account.")

        root = self._new_lot(
            parent=None, kind=KIND_SEED, account_id=receiver, amount=self.origin_amount, hop=0,
            arrival=seed.ts, entry=seed, path=(receiver,), remaining=self.origin_amount,
        )
        self._processed.add(seed.tx_id)
        self._activate(receiver, seed)
        if root.hop >= self.max_hops:
            self._stop_leaf(root, KIND_HOP_LIMIT, f"Investigation hop limit ({self.max_hops}) reached.")
            seed_parts = [Part(self.origin_amount, inert=True)]
        else:
            seed_parts = [Part(self.origin_amount, lot=root.key)]
        # The reported part of the seed goes in ahead of any unreported remainder.
        seed_parts.append(Part(seed.amount - self.origin_amount))
        self.pools[receiver].deposit(seed_parts)

        while self._heap:
            key, _, account_id, index = heapq.heappop(self._heap)
            e = self.ledgers[account_id][index]
            if self.window_end and e.ts > self.window_end:
                break  # everything still queued is later than the window
            self._push(account_id, index + 1)
            if e.tx_id in self._processed:
                continue
            self._processed.add(e.tx_id)
            self._process(e)

        for lot in list(self.lots):
            if lot.kind in (KIND_SEED, KIND_TRANSFER) and lot.endpoint is None and lot.remaining > 0:
                amount, lot.remaining = lot.remaining, 0
                self._new_lot(
                    parent=lot.key, kind=KIND_RETAINED, account_id=lot.account_id, amount=amount, hop=lot.hop,
                    arrival=lot.arrival, entry=None, path=lot.path,
                    endpoint=SimEndpoint(
                        EndpointCategory.RETAINED_BALANCE,
                        "Attributed funds remain in the account balance at the end of the observation window.",
                        lot.entry.tx_id if lot.entry else None,
                    ),
                )
        return ReplayResult(lots=self.lots, cycles=self.cycles, accounts_replayed=len(self.pools))

    def _process(self, e: LedgerEntry) -> None:
        sender, receiver = e.sender_id, e.receiver_id
        if sender in self.pools and e.debits(sender):
            drawn = self.pools[sender].draw(e.amount, self.policy)
        else:
            drawn = [Part(e.amount)]  # money from outside the replay is clean

        traced = sum(p.amount for p in drawn if p.lot is not None)
        follow = traced > 0 and traced >= self.min_amount and self._in_window(e.ts)
        offramp = self._offramp(e) if follow else None

        deposit: List[Part] = []
        needs_receiver = False
        if follow:
            self.capacity.setdefault(e.tx_id, e.amount)
        for p in drawn:
            if p.lot is None or not follow:
                # Untraced money, or taint not followed (below min_amount / outside the
                # window): the taint stays with its lot at the sender, the money lands clean.
                deposit.append(Part(p.amount))
                continue
            parent = self.lots[p.lot]
            if p.amount > parent.remaining or p.amount > self.capacity[e.tx_id]:
                raise LedgerReplayError(f"Attribution through {e.ref} exceeds the lot or transaction capacity.")
            parent.remaining -= p.amount
            self.capacity[e.tx_id] -= p.amount
            child = self._new_lot(
                parent=parent.key, kind=KIND_TRANSFER, account_id=receiver, amount=p.amount,
                hop=parent.hop + 1, arrival=e.ts, entry=e, path=parent.path + (receiver,),
                remaining=p.amount,
            )
            if offramp:
                child.remaining = 0
                child.endpoint = SimEndpoint(offramp[0], offramp[1], e.tx_id)
                deposit.append(Part(p.amount))
            elif receiver in parent.path:
                start = parent.path.index(receiver)
                self.cycles.append(list(parent.path[start:]) + [receiver])
                self._stop_leaf(
                    child, KIND_CYCLE,
                    f"Circular flow returned to {self._pseudo(receiver)}, already on this trail. "
                    "Traversal stopped to prevent an infinite loop.",
                )
                deposit.append(Part(p.amount, inert=True))
            elif child.hop >= self.max_hops:
                self._stop_leaf(child, KIND_HOP_LIMIT, f"Investigation hop limit ({self.max_hops}) reached.")
                deposit.append(Part(p.amount, inert=True))
            else:
                deposit.append(Part(p.amount, lot=child.key))
                needs_receiver = True

        if e.credits(receiver):
            if receiver not in self.pools and needs_receiver:
                self._activate(receiver, e)
            if receiver in self.pools:
                self.pools[receiver].deposit(deposit)


# ---------------------------------------------------------------- database source

class DbLedgerSource:
    """Reads ledgers and account facts with narrow, indexed per-account queries."""

    _COLS = (
        Transaction.id,
        Transaction.transaction_ref,
        Transaction.sender_account_id,
        Transaction.receiver_account_id,
        Transaction.amount,
        Transaction.timestamp,
        Transaction.channel,
    )

    def __init__(self, db: Session):
        self.db = db
        self._accounts: Dict[UUID, AccountInfo] = {}

    @staticmethod
    def _entry(row) -> LedgerEntry:
        channel = row[6].value if hasattr(row[6], "value") else str(row[6])
        return LedgerEntry(
            tx_id=row[0], ref=row[1], sender_id=row[2], receiver_id=row[3],
            amount=to_cents(row[4]), ts=as_utc(row[5]), channel=channel,
        )

    def entry_for(self, tx_id: UUID) -> Optional[LedgerEntry]:
        row = self.db.query(*self._COLS).filter(Transaction.id == tx_id).first()
        return self._entry(row) if row else None

    def ledger(self, account_id: UUID) -> List[LedgerEntry]:
        posted = Transaction.status == TransactionStatus.POSTED
        sent = (
            self.db.query(*self._COLS)
            .filter(Transaction.sender_account_id == account_id, posted)
            .order_by(Transaction.timestamp)
            .all()
        )
        received = (
            self.db.query(*self._COLS)
            .filter(Transaction.receiver_account_id == account_id, posted)
            .order_by(Transaction.timestamp)
            .all()
        )
        return [self._entry(r) for r in list(sent) + list(received)]

    def account(self, account_id: UUID) -> AccountInfo:
        info = self._accounts.get(account_id)
        if info is None:
            row = (
                self.db.query(
                    Account.id, Account.pseudo_id, Account.account_type, Account.bank_id,
                    Bank.code, Bank.name, Bank.is_participating,
                )
                .outerjoin(Bank, Bank.id == Account.bank_id)
                .filter(Account.id == account_id)
                .first()
            )
            if row is None:
                raise LedgerReplayError(f"Account {account_id} not found.")
            acc_type = row[2].value if hasattr(row[2], "value") else str(row[2])
            info = AccountInfo(
                id=row[0], pseudo_id=row[1], account_type=acc_type, bank_id=row[3],
                bank_code=row[4], bank_name=row[5], bank_participating=bool(row[6]) if row[6] is not None else True,
            )
            self._accounts[account_id] = info
        return info
