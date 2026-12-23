"""Fixed-vector tests for hash-linked blocks and Merkle proofs (services/block_hash.py).

The expected hex values were computed independently with hashlib over hand-written
canonical JSON, so a change to the encoding or hashing breaks these tests.
"""

from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest

from app.services import block_hash as bh

SEED_HASH = "e1ae77e4e6cd2f1ebce693fe4720f285442bb1ebd93b7a691794ee0bddae84d6"
BLOCK_HASH = "bb848bbcae23973b8939e83c6c94c9a79d1a186c0c36f70f7f7baa62aa65dda7"
LEAF_A = "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb"  # sha256("a")
LEAF_B = "3e23e8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d"  # sha256("b")
LEAF_C = "2e7d2c03a9507ae265ecf5b5356885a53393a2029d241394997265a1a25aefc6"  # sha256("c")
ROOT_AB = "e5a01fee14e0ed5c48714f22180f25ad8365b53f9779f79dc4a3d7e93963f94a"
ROOT_ABC = "d31a37ef6ac14a2db1470c4316beb5592e6afd4465022339adafda76a18ffabe"

SEED_TS = datetime(2026, 11, 4, 9, 0, 0, tzinfo=timezone.utc)


def _seed_kwargs():
    return dict(
        origin_ref="ORG-TEST0001",
        seed_tx_ref="TX-SEED-001",
        from_pseudo="PSEUDO-VIC-01",
        to_pseudo="PSEUDO-MULE-01",
        amount=Decimal("100000"),
        ts=SEED_TS,
    )


def _block_kwargs(**over):
    kw = dict(
        run_id="00000000-0000-0000-0000-000000000001",
        lot_ref="LOT-AAAA",
        parent_hash=SEED_HASH,
        tx="TX-SPLIT-01",
        from_pseudo="PSEUDO-MULE-01",
        to_pseudo="PSEUDO-MULE-02",
        amount=Decimal("45000.00"),
        hop=1,
        ts=SEED_TS + timedelta(minutes=2),
        policy="FIFO",
    )
    kw.update(over)
    return kw


def test_canonical_seed_payload_bytes():
    raw = bh.canonical_json(bh.seed_payload(**_seed_kwargs()))
    assert raw == (
        b'{"amount":"100000.00","from":"PSEUDO-VIC-01","origin":"ORG-TEST0001",'
        b'"seed_tx":"TX-SEED-001","to":"PSEUDO-MULE-01","ts":"2026-11-04T09:00:00Z","v":1}'
    )
    assert bh.seed_hash(**_seed_kwargs()) == SEED_HASH


def test_block_hash_fixed_vector():
    assert bh.block_hash(**_block_kwargs()) == BLOCK_HASH


def test_block_hash_is_stable_across_timestamp_forms():
    # SQLite hands back naive UTC; other zones and sub-second noise must not matter.
    naive = (SEED_TS + timedelta(minutes=2)).replace(tzinfo=None)
    ist = (SEED_TS + timedelta(minutes=2, microseconds=999)).astimezone(timezone(timedelta(hours=5, minutes=30)))
    assert bh.block_hash(**_block_kwargs(ts=naive)) == BLOCK_HASH
    assert bh.block_hash(**_block_kwargs(ts=ist)) == BLOCK_HASH
    assert bh.block_hash(**_block_kwargs(amount="45000")) == BLOCK_HASH


@pytest.mark.parametrize("field,value", [
    ("amount", Decimal("45000.01")),
    ("parent_hash", "0" * 64),
    ("lot_ref", "LOT-AAAB"),
    ("hop", 2),
    ("policy", "LIFO"),
    ("tx", "RETAINED"),
    ("to_pseudo", "PSEUDO-MULE-03"),
])
def test_any_field_change_changes_the_hash(field, value):
    assert bh.block_hash(**_block_kwargs(**{field: value})) != BLOCK_HASH


def test_merkle_roots_fixed_vectors():
    assert bh.merkle_root([]) is None
    assert bh.merkle_root([LEAF_A]) == LEAF_A
    assert bh.merkle_root([LEAF_A, LEAF_B]) == ROOT_AB
    # odd count: the last node is paired with itself
    assert bh.merkle_root([LEAF_A, LEAF_B, LEAF_C]) == ROOT_ABC


def test_merkle_proof_fixed_vector():
    proof = bh.merkle_proof([LEAF_A, LEAF_B, LEAF_C], 2)
    assert proof[0] == {"hash": LEAF_C, "position": "R"}
    assert proof[1] == {"hash": ROOT_AB, "position": "L"}
    assert bh.verify_proof(LEAF_C, proof, ROOT_ABC)


@pytest.mark.parametrize("n", range(1, 10))
def test_merkle_proof_round_trip(n):
    leaves = [bh.sha256_hex(f"leaf-{i}".encode()) for i in range(n)]
    root = bh.merkle_root(leaves)
    for i, leaf in enumerate(leaves):
        proof = bh.merkle_proof(leaves, i)
        assert bh.verify_proof(leaf, proof, root)
        # a different leaf, a wrong root or a flipped side must all fail
        other = bh.sha256_hex(b"intruder")
        assert not bh.verify_proof(other, proof, root)
        assert not bh.verify_proof(leaf, proof, "0" * 64)
        if proof:
            flipped = [dict(proof[0], position="L" if proof[0]["position"] == "R" else "R")] + proof[1:]
            if proof[0]["hash"] != leaf:  # flipping a self-pair changes nothing
                assert not bh.verify_proof(leaf, flipped, root)


def test_leaf_order_is_depth_first_by_amount_then_ref():
    # root -> a(50) -> [a1(20), a2(30)], b(50) leaf, c(10) leaf
    children = {"root": ["c", "b", "a"], "a": ["a1", "a2"]}
    amounts = {"root": 110, "a": 50, "b": 50, "c": 10, "a1": 20, "a2": 30}
    refs = {k: f"LOT-{k.upper()}" for k in amounts}
    order = bh.leaf_order("root", children, amounts.__getitem__, refs.__getitem__)
    assert order == ["a2", "a1", "b", "c"]
