"""UTC helpers.

SQLite gives back naive datetimes for DateTime(timezone=True) columns, while objects
built in Python (seed data, request bodies) are usually aware. Everything that compares
or hashes timestamps goes through as_utc so both forms behave the same.
"""

from datetime import datetime, timedelta, timezone
from typing import Optional


def as_utc(value: Optional[datetime]) -> Optional[datetime]:
    """Return value as an aware UTC datetime. Naive values are taken to be UTC already."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


FIXED_HOLIDAYS = ((1, 26), (8, 15), (10, 2))


def _is_working_day(dt: datetime, holidays) -> bool:
    return dt.weekday() < 5 and (dt.month, dt.day) not in holidays


def add_working_days(dt: datetime, n: int, holidays=FIXED_HOLIDAYS) -> datetime:
    """Move dt forward by n working days, skipping weekends and fixed (month, day)
    holidays. The time of day and tzinfo are kept."""
    current = dt
    remaining = n
    while remaining > 0:
        current += timedelta(days=1)
        if _is_working_day(current, holidays):
            remaining -= 1
    return current


def str_due_status(
    due_at: Optional[datetime],
    now: datetime,
    filed_at: Optional[datetime] = None,
    holidays=FIXED_HOLIDAYS,
) -> str:
    """'filed', 'overdue', 'due_soon' (2 or fewer working days left) or 'on_track'."""
    if filed_at is not None:
        return "filed"
    if due_at is None:
        return "on_track"
    due, cur = as_utc(due_at), as_utc(now)
    if cur > due:
        return "overdue"
    left = 0
    day = cur
    while day.date() < due.date():
        day += timedelta(days=1)
        if _is_working_day(day, holidays):
            left += 1
    return "due_soon" if left <= 2 else "on_track"
