"""Evidence pack: a ZIP of one trace run's trail, transactions and STR draft, with hashes.

Contents:
    trail.json        every block of the run (root first), the seed hash, the Merkle root,
                      each leaf's Merkle inclusion proof, and a re-verification result
    transactions.csv  the transactions on the trail with their payment references
    report.json       the STR draft (str_report.build_report)
    manifest.json     SHA-256 and size of trail.json, transactions.csv and report.json
                      (schedule.csv is listed under "extra_files")
    schedule.csv      the forensic tracing schedule, one row per fund lot
    certificate_part_a.txt, certificate_part_b.txt   s.63(4) Schedule templates
    hash_report.txt   algorithm and one SHA-256 line per file
    certificate.txt   a Bharatiya Sakshya Adhiniyam 2023 section 63 certificate TEMPLATE
                      carrying the SHA-256 of manifest.json; it certifies the manifest, so
                      it is not listed in it

The manifest hash is what the certificate and the EVIDENCE_EXPORTED audit event record.
"""

import csv
import hashlib
import io
import json
import zipfile
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.models.case import Case
from app.models.trace_run import TraceRun
from app.services import block_hash as bh
from app.services.provenance_view import RunView
from app.services.str_report import DRAFT_LABEL, ReportError, build_report, iso, jsonable, report_json_bytes
from app.services.tracing_schedule import neutralise, schedule_csv

HASHED_FILES = ("trail.json", "transactions.csv", "report.json")
EXTRA_FILES = ("schedule.csv",)
TEMPLATE_BANNER = "TEMPLATE - counsel to verify against the official Schedule before use"

CSV_COLUMNS = (
    "transaction_ref", "payment_reference", "timestamp_utc", "channel", "status",
    "from_pseudo_id", "from_bank_code", "to_pseudo_id", "to_bank_code",
    "currency", "amount", "traced_amount", "layer", "is_seed",
)


@dataclass
class EvidencePack:
    content: bytes
    filename: str
    manifest: Dict[str, Any]
    manifest_sha256: str
    report: Dict[str, Any]


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def build_trail(view: RunView) -> Dict[str, Any]:
    """All blocks, the seed hash, the Merkle root and every leaf's inclusion proof."""
    run = view.run
    hashed = view.is_hashed()
    blocks = [view.block(lot, with_children=False) for lot in view.preorder()]
    leaves: List[Dict[str, Any]] = []
    leaf_lots = view.leaves()
    leaf_hashes = [lot.block_hash for lot in leaf_lots]
    for index, lot in enumerate(leaf_lots):
        ep = view.endpoints.get(lot.id)
        leaves.append({
            "leaf_index": index,
            "lot_id": lot.id,
            "lot_ref": lot.lot_ref,
            "block_hash": lot.block_hash,
            "amount": lot.attributed_amount,
            "endpoint_category": ep.category.value if ep else None,
            "proof": bh.merkle_proof(leaf_hashes, index) if hashed else None,
        })
    seed = view.seed_tx
    verification = view.verify() if hashed else None
    return jsonable({
        "run_id": run.id,
        "allocation_policy": run.allocation_policy.value,
        "hash_algorithm": "SHA-256",
        "hash_version": run.hash_version,
        "canonical_encoding": (
            "JSON with sorted keys and no spaces, UTF-8; amounts as 2 dp strings; "
            "timestamps as UTC ISO-8601 at seconds precision with Z"
        ),
        "merkle_rule": "leaves in depth-first order (children by amount desc, lot_ref asc); "
                       "parent = SHA-256(left || right); an odd level duplicates its last node",
        "seed": {
            "origin_ref": view.origin.origin_ref,
            "seed_transaction_ref": seed.ref if seed else None,
            "seed_hash": view.seed_hash(),
        },
        "merkle_root": run.merkle_root,
        "hashed": hashed,
        "blocks": blocks,
        "leaves": leaves,
        "verification": verification,
    })


def transactions_csv(report: Dict[str, Any]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(CSV_COLUMNS)
    for tx in report["transactions"]:
        to = tx["to"] or {}
        writer.writerow([
            neutralise(v) if isinstance(v, str) else v
            for v in (
                tx["transaction_ref"], tx["payment_reference"] or "", tx["timestamp"], tx["channel"], tx["status"],
                tx["from"]["pseudo_id"], tx["from"]["bank_code"] or "",
                to.get("pseudo_id", "CASH" if tx["cash_withdrawal"] else ""), to.get("bank_code") or "",
            )
        ] + [
            tx["currency"], tx["amount"], tx["traced_amount"],
            tx["layer"] if tx["layer"] is not None else "", "yes" if tx["is_seed"] else "no",
        ])
    return buf.getvalue().encode("utf-8")


def certificate_text(manifest: Dict[str, Any], manifest_sha256: str) -> str:
    """Section 63 (Bharatiya Sakshya Adhiniyam, 2023) certificate template, pre-filled with
    the record description and hashes. It is not a certificate until completed and signed."""
    files = "\n".join(f"    {f['name']:<18} SHA-256 {f['sha256']}  ({f['bytes']} bytes)" for f in manifest["files"])
    return f"""TEMPLATE - TO BE COMPLETED AND SIGNED. NOT A CERTIFICATE AS GENERATED.

CERTIFICATE UNDER SECTION 63(4)(c) OF THE BHARATIYA SAKSHYA ADHINIYAM, 2023
(Format after the Schedule to the Adhiniyam. Check the wording against the Schedule in
force before use. Part A is completed by the party producing the record; Part B by an
expert. Strike out what does not apply.)

Electronic record
    Evidence pack for case {manifest['case_ref']}, trace run {manifest['run_id']}
    Trace allocation policy: {manifest['allocation_policy']}
    Merkle root of the traced fund-lot blocks: {manifest['merkle_root'] or 'not available (unhashed run)'}
    Generated at (UTC): {manifest['generated_at']}

Hash of the record (hash report enclosed as manifest.json)
    Algorithm: SHA-256
    SHA-256 of manifest.json: {manifest_sha256}
    Files covered by manifest.json:
{files}

-----------------------------------------------------------------------------------------
PART A (to be filled by the party)

I, ______________________________ (name), son/daughter/spouse of ______________________,
residing at / employed with ________________________________________________, do hereby
solemnly affirm and sincerely state and submit as follows:

1. I have produced the electronic record described above, being output of a digital
   record taken from the following device or digital record source (tick as applicable):
   [ ] Computer / storage media   [ ] Server   [ ] Cloud   [ ] Other: ________________
   Make and model: ______________________   Serial number / UID / Cloud ID: ____________
   System: Mule Matrix fund provenance system (synthetic demonstration data)

2. The device or digital record source was under lawful control for regularly creating,
   storing or processing information for the purposes of carrying out regular activities,
   and during this period it was working properly and the relevant information was
   regularly fed into it in the ordinary course of business. If at any point it was not
   working properly or was out of operation, that did not affect the electronic record or
   its accuracy.

3. The device or source of the digital record is  [ ] owned  [ ] maintained  [ ] managed
   [ ] operated  by me (tick as applicable).

4. I state that the hash value of the electronic record is
   {manifest_sha256}
   obtained through the following algorithm:  [x] SHA-256  [ ] SHA-1  [ ] MD5  [ ] Other
   (hash report enclosed with this certificate: manifest.json).

Name and signature: ______________________________
Date (DD/MM/YYYY): ____________   Time (IST, 24-hour): ________   Place: ________________

-----------------------------------------------------------------------------------------
PART B (to be filled by the expert)

I, ______________________________ (name), son/daughter/spouse of ______________________,
residing at / employed with ________________________________________________, do hereby
solemnly affirm and sincerely state and submit as follows:

1. The produced electronic record is obtained from the following device or digital record
   source (tick as applicable):
   [ ] Computer / storage media   [ ] Server   [ ] Cloud   [ ] Other: ________________
   Make and model: ______________________   Serial number / UID / Cloud ID: ____________

2. I state that the hash value of the electronic record is
   {manifest_sha256}
   obtained through the following algorithm:  [x] SHA-256  [ ] SHA-1  [ ] MD5  [ ] Other
   (hash report enclosed with this certificate: manifest.json).

Name, designation and signature: ______________________________
Date (DD/MM/YYYY): ____________   Time (IST, 24-hour): ________   Place: ________________

-----------------------------------------------------------------------------------------
Note: report.json in this pack is an STR draft for review, not a filed report.
To check the pack, compute the SHA-256 of each file and compare it with manifest.json,
then compute the SHA-256 of manifest.json and compare it with the value above.
"""


def _file_lines(manifest: Dict[str, Any]) -> str:
    entries = list(manifest["files"]) + list(manifest.get("extra_files", []))
    return "\n".join(f"    {f['name']:<18} SHA-256 {f['sha256']}  ({f['bytes']} bytes)" for f in entries)


def hash_report_text(manifest: Dict[str, Any], manifest_sha256: str) -> str:
    lines = [f"{f['sha256']}  {f['name']}" for f in list(manifest["files"]) + list(manifest.get("extra_files", []))]
    lines.append(f"{manifest_sha256}  manifest.json")
    return "HASH REPORT\nAlgorithm: SHA-256\nFormat: <hex digest>  <file name>\n" + "\n".join(lines) + "\n"


def certificate_part_a_text(manifest: Dict[str, Any], manifest_sha256: str) -> str:
    """Part A of the s.63(4) certificate: by the person in charge of the computer system."""
    return f"""{TEMPLATE_BANNER}

CERTIFICATE UNDER SECTION 63(4) OF THE BHARATIYA SAKSHYA ADHINIYAM, 2023 - PART A
(to be completed and signed by the person in charge of the computer system)

Name: ______________________________   Designation: ______________________________
Organisation: ______________________________

1. System description
   Mule Matrix fund provenance system: a computer system that records account transactions
   and traces fund lots through a hash-linked block tree (synthetic demonstration data).
   Make / model / serial number / UID of the device or server: ______________________

2. How the electronic record was produced
   The evidence pack was generated by the system for case {manifest['case_ref']}, trace run
   {manifest['run_id']}, allocation policy {manifest['allocation_policy']}, at
   {manifest['generated_at']} (UTC). Merkle root: {manifest['merkle_root'] or 'not available'}.
   During the material period the system was used regularly in the ordinary course of
   activities and was operating properly; if not, the lapse did not affect the record or
   its accuracy: [ ] confirmed.

3. Files produced (SHA-256, algorithm SHA-256)
{_file_lines(manifest)}
    manifest.json      SHA-256 {manifest_sha256}

Name and signature: ______________________________
Date (DD/MM/YYYY): ____________   Time (IST): ________   Place: ________________
"""


def certificate_part_b_text(manifest: Dict[str, Any], manifest_sha256: str) -> str:
    """Part B of the s.63(4) certificate: by the expert."""
    return f"""{TEMPLATE_BANNER}

CERTIFICATE UNDER SECTION 63(4) OF THE BHARATIYA SAKSHYA ADHINIYAM, 2023 - PART B
(to be completed and signed by the expert)

Name: ______________________________   Designation: ______________________________
Organisation: ______________________________

1. Hash algorithm: SHA-256

2. Hash of each file of the electronic record
{_file_lines(manifest)}
    manifest.json      SHA-256 {manifest_sha256}

3. Hash recomputed at (date and time, IST): ______________________________
   Recomputed values match those above: [ ] yes  [ ] no

Name, designation and signature: ______________________________
Date (DD/MM/YYYY): ____________   Time (IST): ________   Place: ________________
"""


def _zip(files: List[tuple], when: datetime) -> bytes:
    buf = io.BytesIO()
    stamp = when.timetuple()[:6]
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, data in files:
            info = zipfile.ZipInfo(name, date_time=stamp)
            info.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(info, data)
    return buf.getvalue()


def build_evidence_pack(
    db: Session,
    case: Case,
    run: TraceRun,
    requester: Optional[str] = None,
) -> EvidencePack:
    """Build the evidence pack ZIP for one run. Raises ReportError for runs with no lot tree."""
    case_ref, run_id, policy, merkle_root = case.case_ref, run.id, run.allocation_policy.value, run.merkle_root
    view = RunView(db, run)
    if view.root is None:
        raise ReportError(f"Trace run is {run.status.value} and has no lot tree to export.")
    generated = datetime.now(timezone.utc)

    trail = build_trail(view)
    report = build_report(db, case, run, requester=requester, view=view)

    contents = {
        "trail.json": json.dumps(trail, indent=2, ensure_ascii=False).encode("utf-8"),
        "transactions.csv": transactions_csv(report),
        "report.json": report_json_bytes(report),
        "schedule.csv": schedule_csv(view),
    }
    manifest = {
        "case_ref": case_ref,
        "run_id": str(run_id),
        "allocation_policy": policy,
        "merkle_root": merkle_root,
        "generated_at": iso(generated),
        "generated_by": requester or "investigator",
        "hash_algorithm": "SHA-256",
        "files": [
            {"name": name, "sha256": sha256_hex(contents[name]), "bytes": len(contents[name])}
            for name in HASHED_FILES
        ],
        "extra_files": [
            {"name": name, "sha256": sha256_hex(contents[name]), "bytes": len(contents[name])}
            for name in EXTRA_FILES
        ],
        "identity_disclosure": report["identity_disclosure"]["mode"],
        "note": (
            f"certificate.txt is not listed: it certifies this manifest by its SHA-256. "
            f"report.json is an STR draft ({DRAFT_LABEL.lower()})."
        ),
    }
    manifest_bytes = json.dumps(manifest, indent=2, ensure_ascii=False).encode("utf-8")
    manifest_sha256 = sha256_hex(manifest_bytes)
    certificate = certificate_text(manifest, manifest_sha256).encode("utf-8")
    part_a = certificate_part_a_text(manifest, manifest_sha256).encode("utf-8")
    part_b = certificate_part_b_text(manifest, manifest_sha256).encode("utf-8")
    hash_report = hash_report_text(manifest, manifest_sha256).encode("utf-8")

    content = _zip(
        [("manifest.json", manifest_bytes)]
        + [(name, contents[name]) for name in HASHED_FILES]
        + [(name, contents[name]) for name in EXTRA_FILES]
        + [
            ("certificate.txt", certificate),
            ("certificate_part_a.txt", part_a),
            ("certificate_part_b.txt", part_b),
            ("hash_report.txt", hash_report),
        ],
        generated,
    )
    return EvidencePack(
        content=content,
        filename=f"evidence-{case_ref}-{str(run_id)[:8]}.zip",
        manifest=manifest,
        manifest_sha256=manifest_sha256,
        report=report,
    )
