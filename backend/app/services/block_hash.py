"""Hash-linked lot blocks and Merkle roots (hash version 1).

Pure functions only: no database access. Every fund lot of a trace run is a block whose
hash covers its immutable fields and its parent's hash, so changing any stored block (or
re-parenting it) breaks the chain from that block down. The run's leaves (its endpoint
lots) are committed to by one Merkle root, so a single trail can be proven against the
root without the rest of the tree.

Canonical encoding: JSON with sort_keys=True, separators=(",", ":"), UTF-8, ensure_ascii.
Amounts are 2 dp strings ("40000.00"); timestamps are UTC ISO-8601 at seconds precision
with a trailing Z.
"""

import hashlib
import json
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Callable, Dict, Hashable, List, Mapping, Optional, Sequence

from app.services.timeutil import as_utc

HASH_VERSION = 1

# Values of the "tx" field for blocks that do not record a transfer.
TX_SEED = "SEED"
TX_RETAINED = "RETAINED"
TX_HOP_LIMIT = "HOP_LIMIT"
TX_CYCLE = "CYCLE"


def fmt_amount(value: Any) -> str:
    """Format an amount as a 2 dp decimal string, e.g. Decimal('40000') -> '40000.00'."""
    if not isinstance(value, Decimal):
        value = Decimal(str(value))
    return str(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def fmt_ts(value: datetime) -> str:
    """Format a timestamp as UTC ISO-8601 at seconds precision with a Z suffix."""
    return as_utc(value).replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


def canonical_json(payload: Mapping[str, Any]) -> bytes:
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def seed_payload(
    origin_ref: str,
    seed_tx_ref: str,
    from_pseudo: Optional[str],
    to_pseudo: str,
    amount: Any,
    ts: datetime,
) -> Dict[str, Any]:
    """Canonical payload of the seed event; its hash is the root block's parent_hash."""
    return {
        "v": HASH_VERSION,
        "origin": origin_ref,
        "seed_tx": seed_tx_ref,
        "from": from_pseudo,
        "to": to_pseudo,
        "amount": fmt_amount(amount),
        "ts": fmt_ts(ts),
    }


def seed_hash(*args: Any, **kwargs: Any) -> str:
    return sha256_hex(canonical_json(seed_payload(*args, **kwargs)))


def block_payload(
    run_id: Optional[Any],
    lot_ref: str,
    parent_hash: Optional[str],
    tx: str,
    from_pseudo: Optional[str],
    to_pseudo: str,
    amount: Any,
    hop: int,
    ts: datetime,
    policy: Optional[str],
) -> Dict[str, Any]:
    """Canonical payload of one lot block.

    tx is the transfer's transaction_ref, or SEED / RETAINED / HOP_LIMIT / CYCLE for blocks
    that do not record a transfer. run_id and policy are None only for an origin's
    untraced root lot.
    """
    return {
        "v": HASH_VERSION,
        "run": str(run_id) if run_id is not None else None,
        "lot": lot_ref,
        "parent": parent_hash,
        "tx": tx,
        "from": from_pseudo,
        "to": to_pseudo,
        "amount": fmt_amount(amount),
        "hop": int(hop),
        "ts": fmt_ts(ts),
        "policy": policy,
    }


def block_hash(*args: Any, **kwargs: Any) -> str:
    return sha256_hex(canonical_json(block_payload(*args, **kwargs)))


# ---------------------------------------------------------------- Merkle tree

def _pair(left: bytes, right: bytes) -> bytes:
    return hashlib.sha256(left + right).digest()


def _next_level(level: List[bytes]) -> List[bytes]:
    if len(level) % 2 == 1:
        level = level + [level[-1]]  # Bitcoin style: an odd node is paired with itself
    return [_pair(level[i], level[i + 1]) for i in range(0, len(level), 2)]


def merkle_root(leaf_hashes: Sequence[str]) -> Optional[str]:
    """Merkle root (hex) over leaf block hashes in the given order. None for no leaves.

    A single leaf is its own root; parent = sha256(left || right) over raw bytes.
    """
    if not leaf_hashes:
        return None
    level = [bytes.fromhex(h) for h in leaf_hashes]
    while len(level) > 1:
        level = _next_level(level)
    return level[0].hex()


def merkle_proof(leaf_hashes: Sequence[str], index: int) -> List[Dict[str, str]]:
    """Sibling path from leaf `index` up to the root.

    Each step is {"hash": sibling hex, "position": "L" | "R"}, the side the sibling sits on.
    """
    if not 0 <= index < len(leaf_hashes):
        raise IndexError("leaf index out of range")
    level = [bytes.fromhex(h) for h in leaf_hashes]
    proof: List[Dict[str, str]] = []
    while len(level) > 1:
        if len(level) % 2 == 1:
            level = level + [level[-1]]
        if index % 2 == 0:
            proof.append({"hash": level[index + 1].hex(), "position": "R"})
        else:
            proof.append({"hash": level[index - 1].hex(), "position": "L"})
        level = [_pair(level[i], level[i + 1]) for i in range(0, len(level), 2)]
        index //= 2
    return proof


def verify_proof(leaf_hash: str, proof: Sequence[Mapping[str, str]], root: str) -> bool:
    """True when leaf_hash and the sibling path hash up to root."""
    try:
        node = bytes.fromhex(leaf_hash)
        for step in proof:
            sibling = bytes.fromhex(step["hash"])
            if step["position"] == "L":
                node = _pair(sibling, node)
            elif step["position"] == "R":
                node = _pair(node, sibling)
            else:
                return False
        return node.hex() == root
    except (ValueError, KeyError, TypeError):
        return False


def leaf_order(
    root: Hashable,
    children: Mapping[Hashable, Sequence[Hashable]],
    amount_of: Callable[[Hashable], Any],
    ref_of: Callable[[Hashable], str],
) -> List[Hashable]:
    """Leaves of a lot tree in Merkle order.

    Depth-first from the root; siblings sorted by amount descending, then lot_ref
    ascending. Iterative, so deep chains cannot hit the recursion limit.
    """
    def sort_key(node: Hashable):
        return (-Decimal(str(amount_of(node))), ref_of(node))

    leaves: List[Hashable] = []
    seen = set()
    stack = [root]
    while stack:
        node = stack.pop()
        if node in seen:
            raise ValueError("Cyclic children map: a lot was reached twice.")
        seen.add(node)
        kids = list(children.get(node, ()))
        if not kids:
            leaves.append(node)
            continue
        kids.sort(key=sort_key)
        stack.extend(reversed(kids))
    return leaves
