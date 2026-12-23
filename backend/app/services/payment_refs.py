"""Synthetic Indian payment-rail references (the identifiers bank nodal officers search by).

Formats (synthetic; they follow the published shapes, not any bank's live numbering):
- UPI and IMPS: 12-digit numeric RRN, YDDDHHNNNNNN (last digit of the year, day of the
  year, hour in UTC, 6-digit sequence).
- NEFT: 16-character UTR, BBBBNYYDDDNNNNNN (4-letter bank code, "N", 2-digit year, day
  of the year, 6-digit sequence).
- RTGS: 22-character UTR, BBBBRCYYYYMMDDNNNNNNNN (4-letter bank code, "R", channel digit
  6, date, 8-digit sequence).
- ATM: "ATM/<8-character terminal id>/<12-digit RRN>".
- Merchant POS: "POS/<8-character terminal id>/<12-digit RRN>".
- Wallet and internal transfers: "<channel>/<12-digit RRN>".
"""

import re
from datetime import datetime
from typing import Optional

from app.models.transaction import PaymentChannel
from app.services.timeutil import as_utc

RRN_RE = re.compile(r"^\d{12}$")
NEFT_UTR_RE = re.compile(r"^[A-Z]{4}N\d{11}$")
RTGS_UTR_RE = re.compile(r"^[A-Z]{4}R6\d{16}$")
TERMINAL_RE = re.compile(r"^[A-Z0-9]{8}$")


def _bank4(bank_code: Optional[str]) -> str:
    code = re.sub(r"[^A-Z]", "", (bank_code or "").upper())
    return (code + "XXXX")[:4]


def rrn(ts: datetime, seq: int) -> str:
    """12-digit retrieval reference number for UPI, IMPS, ATM and POS."""
    t = as_utc(ts)
    return f"{t.year % 10}{t.timetuple().tm_yday:03d}{t.hour:02d}{seq % 1_000_000:06d}"


def neft_utr(bank_code: Optional[str], ts: datetime, seq: int) -> str:
    t = as_utc(ts)
    return f"{_bank4(bank_code)}N{t.year % 100:02d}{t.timetuple().tm_yday:03d}{seq % 1_000_000:06d}"


def rtgs_utr(bank_code: Optional[str], ts: datetime, seq: int) -> str:
    t = as_utc(ts)
    return f"{_bank4(bank_code)}R6{t:%Y%m%d}{seq % 100_000_000:08d}"


def terminal_id(bank_code: Optional[str], seq: int) -> str:
    """8-character ATM or POS terminal id, e.g. DELT4012."""
    return f"{_bank4(bank_code)}{seq % 10_000:04d}"


def payment_reference(
    channel: PaymentChannel,
    bank_code: Optional[str],
    ts: datetime,
    seq: int,
    terminal: Optional[str] = None,
) -> str:
    """Synthetic payment reference for a transaction on the given rail.

    bank_code is the sender's bank (the remitting bank issues NEFT and RTGS UTRs; for
    ATM and POS it is the acquiring bank of the terminal when no terminal id is given).
    """
    channel = PaymentChannel(channel)
    if channel in (PaymentChannel.UPI, PaymentChannel.IMPS):
        return rrn(ts, seq)
    if channel == PaymentChannel.NEFT:
        return neft_utr(bank_code, ts, seq)
    if channel == PaymentChannel.RTGS:
        return rtgs_utr(bank_code, ts, seq)
    if channel == PaymentChannel.ATM:
        return f"ATM/{terminal or terminal_id(bank_code, seq)}/{rrn(ts, seq)}"
    if channel == PaymentChannel.MERCHANT_POS:
        return f"POS/{terminal or terminal_id(bank_code, seq)}/{rrn(ts, seq)}"
    return f"{channel.value}/{rrn(ts, seq)}"


def matches_channel(channel: PaymentChannel, reference: Optional[str]) -> bool:
    """True when reference has the shape payment_reference() produces for channel."""
    if not reference:
        return False
    channel = PaymentChannel(channel)
    if channel in (PaymentChannel.UPI, PaymentChannel.IMPS):
        return bool(RRN_RE.match(reference))
    if channel == PaymentChannel.NEFT:
        return len(reference) == 16 and bool(NEFT_UTR_RE.match(reference))
    if channel == PaymentChannel.RTGS:
        return len(reference) == 22 and bool(RTGS_UTR_RE.match(reference))
    if channel in (PaymentChannel.ATM, PaymentChannel.MERCHANT_POS):
        parts = reference.split("/")
        prefix = "ATM" if channel == PaymentChannel.ATM else "POS"
        return (
            len(parts) == 3 and parts[0] == prefix
            and bool(TERMINAL_RE.match(parts[1])) and bool(RRN_RE.match(parts[2]))
        )
    parts = reference.split("/")
    return len(parts) == 2 and parts[0] == channel.value and bool(RRN_RE.match(parts[1]))
