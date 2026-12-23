"""Database engine, session, and base model configuration.

Supports PostgreSQL and SQLite seamlessly. Engine is lazily created
to allow test overrides before first use.
"""

from typing import Generator, Optional
from sqlalchemy import Engine, create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import settings


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""
    pass


# Module-level singletons, lazily initialized
_engine: Optional[Engine] = None
_SessionLocal: Optional[sessionmaker] = None


def _get_connect_args(url: str) -> dict:
    if "sqlite" in url:
        return {"check_same_thread": False}
    return {}


def _make_url(url: str) -> str:
    """Normalize async driver URLs to sync equivalents."""
    if url.startswith("postgresql+asyncpg://"):
        return url.replace("postgresql+asyncpg://", "postgresql://")
    return url


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        db_url = _make_url(settings.DATABASE_URL)
        _engine = create_engine(
            db_url,
            echo=False,
            connect_args=_get_connect_args(db_url),
            pool_pre_ping=True,
        )
    return _engine


def get_session_factory() -> sessionmaker:
    global _SessionLocal
    if _SessionLocal is None:
        _SessionLocal = sessionmaker(
            autocommit=False, autoflush=False, bind=get_engine()
        )
    return _SessionLocal


def set_engine(eng: Engine) -> None:
    """Allow tests to inject a custom engine before app start."""
    global _engine, _SessionLocal
    _engine = eng
    _SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=eng)


# Convenience aliases
@property
def engine():
    return get_engine()


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a database session."""
    factory = get_session_factory()
    db = factory()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    """Create all tables in the database, then add columns newer than the database."""
    from app import models  # noqa: F401
    engine = get_engine()
    Base.metadata.create_all(bind=engine)
    _add_missing_columns(engine)


# create_all() never alters existing tables, and the project has no migrations yet, so
# columns added after a database was first created are added here, as nullable columns
# with no constraint. Each entry maps a column to its (SQLite, PostgreSQL) type. Lots
# created before trace_run_id existed keep NULL and drop out of trace views; lots created
# before hash-linked blocks keep NULL hashes and read as unhashed legacy blocks.
_LATE_COLUMNS = {
    "fund_lots": {
        "trace_run_id": ("CHAR(32)", "UUID"),
        "lot_kind": ("VARCHAR(16)", "VARCHAR(16)"),
        "event_at": ("DATETIME", "TIMESTAMP WITH TIME ZONE"),
        "block_hash": ("VARCHAR(64)", "VARCHAR(64)"),
        "parent_hash": ("VARCHAR(64)", "VARCHAR(64)"),
    },
    "cases": {
        "suspicion_formed_at": ("DATETIME", "TIMESTAMP WITH TIME ZONE"),
        "principal_officer": ("VARCHAR(128)", "VARCHAR(128)"),
        "str_decision": ("VARCHAR(16)", "VARCHAR(16)"),
        "str_decision_reason": ("TEXT", "TEXT"),
        "str_filed_at": ("DATETIME", "TIMESTAMP WITH TIME ZONE"),
        "fiu_ack_ref": ("VARCHAR(64)", "VARCHAR(64)"),
    },
    "trace_runs": {
        "min_amount": ("NUMERIC(18, 2)", "NUMERIC(18, 2)"),
        "merkle_root": ("VARCHAR(64)", "VARCHAR(64)"),
        "hash_version": ("INTEGER", "INTEGER"),
    },
}

# Indexes that create_all() only builds for new tables.
_LATE_INDEXES = {
    "ix_tx_sender_ts": ("transactions", "sender_account_id, timestamp"),
    "ix_tx_receiver_ts": ("transactions", "receiver_account_id, timestamp"),
    "ix_fund_lots_trace_run_id": ("fund_lots", "trace_run_id"),
}

# Enum values added after the first release. SQLite stores enums as VARCHAR; PostgreSQL
# has a native type that needs the new labels.
_LATE_ENUM_VALUES = {
    "allocationpolicy": ("LIFO", "LIBR"),
}


def _add_missing_columns(engine: Engine) -> None:
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    is_pg = engine.dialect.name == "postgresql"
    with engine.begin() as conn:
        for table, columns in _LATE_COLUMNS.items():
            if table not in tables:
                continue
            existing = {c["name"] for c in inspector.get_columns(table)}
            for name, (sqlite_type, pg_type) in columns.items():
                if name not in existing:
                    sql_type = pg_type if is_pg else sqlite_type
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {sql_type}"))
        for index, (table, cols) in _LATE_INDEXES.items():
            if table in tables:
                conn.execute(text(f"CREATE INDEX IF NOT EXISTS {index} ON {table} ({cols})"))
    if is_pg:
        # ALTER TYPE ... ADD VALUE cannot run inside a transaction block on older servers.
        with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            for enum_name, values in _LATE_ENUM_VALUES.items():
                for value in values:
                    conn.execute(text(f"ALTER TYPE {enum_name} ADD VALUE IF NOT EXISTS '{value}'"))
