"""UTC helpers.

SQLite gives back naive datetimes for DateTime(timezone=True) columns, while objects
built in Python (seed data, request bodies) are usually aware. Everything that compares
or hashes timestamps goes through as_utc so both forms behave the same.
"""

from datetime import datetime, timezone
from typing import Optional


def as_utc(value: Optional[datetime]) -> Optional[datetime]:
    """Return value as an aware UTC datetime. Naive values are taken to be UTC already."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)
