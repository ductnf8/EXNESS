import gc
import os
import re
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

DB_PATH = BASE_DIR / "data" / "market.db"
TURSO_REPLICA_PATH = BASE_DIR / "data" / "market_turso.db"

TURSO_DATABASE_URL = os.getenv("TURSO_DATABASE_URL", "").strip()
TURSO_AUTH_TOKEN = os.getenv("TURSO_AUTH_TOKEN", "").strip()

try:
    import libsql  # type: ignore
    LIBSQL_AVAILABLE = True
except Exception:
    libsql = None
    LIBSQL_AVAILABLE = False

# NOTE: libsql embedded replica on Windows can corrupt local WAL during concurrent writes.
# Default to fast, rock-solid LOCAL_SQLITE unless TURSO_EMBEDDED_REPLICA=1 is explicitly enabled.
USE_TURSO = bool(
    os.getenv("TURSO_EMBEDDED_REPLICA", "0").strip() == "1"
    and TURSO_DATABASE_URL
    and TURSO_AUTH_TOKEN
    and LIBSQL_AVAILABLE
)

_turso_lock = threading.RLock()
_turso_raw_conn: Any = None
_turso_last_sync: float = 0.0
_turso_last_error: str = ""


class CompatRow(dict):
    """Row object compatible with sqlite3.Row: supports row['col'], row[0], dict(row), row.keys()."""

    __slots__ = ("_values",)

    def __init__(self, columns: Sequence[str], values: Sequence[Any]) -> None:
        super().__init__(zip(columns, values))
        self._values = tuple(values)

    def __getitem__(self, key: Any) -> Any:
        if isinstance(key, int):
            return self._values[key]
        return super().__getitem__(key)


class _LibSQLCursor:
    def __init__(self, raw_cursor: Any) -> None:
        self._cur = raw_cursor

    def _cols(self) -> List[str]:
        desc = self._cur.description
        return [d[0] for d in desc] if desc else []

    def execute(self, sql: str, params: Any = None) -> "_LibSQLCursor":
        try:
            if params is None:
                self._cur.execute(sql)
            else:
                self._cur.execute(sql, tuple(params))
            return self
        except Exception as exc:
            msg = str(exc).lower()
            if "duplicate column" not in msg and any(
                k in msg for k in ("locked", "wal_insert", "unexpected eof", "connection closed", "timeout")
            ):
                _reset_turso_conn()
            raise

    def executemany(self, sql: str, seq_of_params: Any) -> "_LibSQLCursor":
        rows = [tuple(p) for p in seq_of_params]
        if not rows:
            return self
        # Automatically rewrite INSERT ... VALUES (?, ?, ...) into fast multi-row batches
        m = re.match(
            r"^\s*(INSERT(?:\s+OR\s+\w+)?\s+INTO\s+.+?\s+VALUES\s*)(\(\s*\?(?:\s*,\s*\?)*\s*\))\s*;?\s*$",
            sql,
            flags=re.IGNORECASE | re.DOTALL,
        )
        if m and len(rows) > 1:
            prefix, row_ph = m.group(1), m.group(2)
            num_cols = max(1, len(rows[0]))
            batch_size = max(1, min(200, 1800 // num_cols))
            for i in range(0, len(rows), batch_size):
                chunk = rows[i : i + batch_size]
                batch_sql = prefix + ", ".join([row_ph] * len(chunk))
                flat: List[Any] = []
                for r in chunk:
                    flat.extend(r)
                self._cur.execute(batch_sql, tuple(flat))
            return self
        self._cur.executemany(sql, rows)
        return self

    def executescript(self, sql: str) -> "_LibSQLCursor":
        self._cur.executescript(sql)
        return self

    def fetchone(self) -> Optional[CompatRow]:
        row = self._cur.fetchone()
        if row is None:
            return None
        return CompatRow(self._cols(), row)

    def fetchall(self) -> List[CompatRow]:
        rows = self._cur.fetchall()
        if not rows:
            return []
        cols = self._cols()
        return [CompatRow(cols, r) for r in rows]

    def fetchmany(self, size: int = 1) -> List[CompatRow]:
        rows = self._cur.fetchmany(size)
        if not rows:
            return []
        cols = self._cols()
        return [CompatRow(cols, r) for r in rows]

    @property
    def lastrowid(self) -> int:
        return self._cur.lastrowid

    @property
    def rowcount(self) -> int:
        return self._cur.rowcount

    @property
    def description(self) -> Any:
        return self._cur.description

    def close(self) -> None:
        try:
            self._cur.close()
        except Exception:
            pass


class _LibSQLConnection:
    """Thread-safe wrapper around a shared libsql embedded-replica connection."""

    def __init__(self, raw_conn: Any, lock: threading.RLock) -> None:
        self._conn = raw_conn
        self._lock = lock
        self._released = False

    def cursor(self) -> _LibSQLCursor:
        return _LibSQLCursor(self._conn.cursor())

    def execute(self, sql: str, params: Any = None) -> _LibSQLCursor:
        cur = self.cursor()
        return cur.execute(sql, params)

    def commit(self) -> None:
        if self._conn is _turso_raw_conn:
            self._conn.commit()

    def rollback(self) -> None:
        try:
            self._conn.rollback()
        except Exception:
            pass

    def close(self) -> None:
        if not self._released:
            self._released = True
            self._lock.release()


def _cleanup_turso_replica_files(target: Path) -> bool:
    """Remove local embedded-replica cache files. Returns True if main db file is gone."""
    for suffix in ("", "-wal", "-shm", "-info", "-journal"):
        p = Path(f"{target}{suffix}")
        try:
            if p.exists():
                p.unlink()
        except Exception:
            pass
    return not target.exists()


def _get_turso_raw_conn() -> Any:
    global _turso_raw_conn, _turso_last_sync, _turso_last_error
    if _turso_raw_conn is None:
        TURSO_REPLICA_PATH.parent.mkdir(parents=True, exist_ok=True)
        # Clean up any leftover rotated replica files from previous runs
        for old in TURSO_REPLICA_PATH.parent.glob("market_turso_*.db*"):
            try:
                old.unlink()
            except Exception:
                pass

        active_path = TURSO_REPLICA_PATH
        for attempt in range(2):
            conn: Any = None
            try:
                conn = libsql.connect(
                    str(active_path),
                    sync_url=TURSO_DATABASE_URL,
                    auth_token=TURSO_AUTH_TOKEN,
                )
                conn.sync()
                _turso_raw_conn = conn
                _turso_last_sync = time.time()
                _turso_last_error = ""
                print(f"[DB] Connected to Turso Cloud SQLite ({TURSO_DATABASE_URL})")
                break
            except Exception as exc:
                _turso_last_error = str(exc)
                print(f"[DB] Turso connect/sync error (attempt {attempt + 1}): {exc}")
                try:
                    if conn is not None:
                        conn.close()
                except Exception:
                    pass
                conn = None
                gc.collect()
                if attempt == 0:
                    print("[DB] Rebuilding stale local Turso replica cache from cloud...")
                    if not _cleanup_turso_replica_files(active_path):
                        # Windows may keep the handle open briefly; use a fresh replica path
                        active_path = TURSO_REPLICA_PATH.parent / f"market_turso_{int(time.time())}.db"
                else:
                    raise
    return _turso_raw_conn


def _reset_turso_conn() -> None:
    """Close and discard a broken shared libsql connection so the next call reconnects cleanly."""
    global _turso_raw_conn
    if _turso_raw_conn is not None:
        try:
            _turso_raw_conn.close()
        except Exception:
            pass
        _turso_raw_conn = None
        gc.collect()


def sync_turso() -> bool:
    """Pull/sync latest changes from Turso Cloud into the local embedded replica."""
    global _turso_last_sync, _turso_last_error
    if not USE_TURSO:
        return False
    with _turso_lock:
        try:
            raw = _get_turso_raw_conn()
            raw.sync()
            _turso_last_sync = time.time()
            _turso_last_error = ""
            return True
        except Exception as exc:
            _turso_last_error = str(exc)
            print(f"[DB] Turso sync error (resetting connection): {exc}")
            _reset_turso_conn()
            return False


def get_db_status() -> Dict[str, Any]:
    return {
        "mode": "TURSO_CLOUD" if USE_TURSO else "LOCAL_SQLITE",
        "turso_url": TURSO_DATABASE_URL if USE_TURSO else "",
        "last_sync": int(_turso_last_sync) if _turso_last_sync else 0,
        "last_error": _turso_last_error,
    }


def get_connection() -> Any:
    if USE_TURSO:
        _turso_lock.acquire()
        try:
            raw = _get_turso_raw_conn()
            return _LibSQLConnection(raw, _turso_lock)
        except Exception:
            _turso_lock.release()
            raise

    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.executescript(
            """
            CREATE TABLE IF NOT EXISTS candles (
                symbol TEXT NOT NULL,
                timeframe TEXT NOT NULL,
                timestamp INTEGER NOT NULL,
                open REAL NOT NULL,
                high REAL NOT NULL,
                low REAL NOT NULL,
                close REAL NOT NULL,
                volume REAL NOT NULL DEFAULT 0,
                PRIMARY KEY (symbol, timeframe, timestamp)
            );

            CREATE INDEX IF NOT EXISTS idx_candles_lookup
            ON candles (symbol, timeframe, timestamp);

            CREATE TABLE IF NOT EXISTS bookmarks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL,
                target_timestamp INTEGER NOT NULL,
                timeframe TEXT NOT NULL,
                price_open REAL,
                price_high REAL,
                price_low REAL,
                price_close REAL,
                note TEXT DEFAULT '',
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS news_items (
                id TEXT PRIMARY KEY,
                source TEXT NOT NULL,
                title TEXT NOT NULL,
                summary TEXT DEFAULT '',
                url TEXT NOT NULL,
                published_at INTEGER NOT NULL,
                symbols TEXT DEFAULT '[]',
                sentiment_score REAL DEFAULT 0,
                sentiment_label TEXT DEFAULT 'NEUTRAL',
                fetched_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_news_published
            ON news_items (published_at DESC);

            CREATE TABLE IF NOT EXISTS sentiment_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL,
                timestamp INTEGER NOT NULL,
                score REAL NOT NULL,
                stance TEXT NOT NULL,
                confidence INTEGER NOT NULL,
                bullish_pct INTEGER NOT NULL,
                bearish_pct INTEGER NOT NULL,
                neutral_pct INTEGER NOT NULL,
                summary_vi TEXT NOT NULL,
                key_drivers TEXT DEFAULT '[]',
                risk_warning TEXT DEFAULT '',
                source_breakdown TEXT DEFAULT '[]',
                used_gemini INTEGER DEFAULT 0,
                model_name TEXT DEFAULT ''
            );

            CREATE INDEX IF NOT EXISTS idx_sentiment_symbol_ts
            ON sentiment_snapshots (symbol, timestamp DESC);

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS weekend_gaps (
                week_key TEXT NOT NULL,
                week_label TEXT NOT NULL,
                symbol TEXT NOT NULL,
                name TEXT NOT NULL,
                decimals INTEGER NOT NULL DEFAULT 2,
                friday_close REAL NOT NULL,
                friday_time_vn TEXT NOT NULL,
                monday_open REAL NOT NULL,
                monday_time_vn TEXT NOT NULL,
                gap_diff REAL NOT NULL,
                gap_pct REAL NOT NULL,
                PRIMARY KEY (week_key, symbol)
            );

            CREATE TABLE IF NOT EXISTS bot_heartbeats (
                bot_id INTEGER NOT NULL,
                hour_ts INTEGER NOT NULL,
                status TEXT NOT NULL,
                note TEXT DEFAULT '',
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (bot_id, hour_ts)
            );

            CREATE TABLE IF NOT EXISTS bots (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                symbol TEXT NOT NULL,
                start_hour INTEGER NOT NULL,
                end_hour INTEGER NOT NULL,
                enabled INTEGER NOT NULL DEFAULT 0,
                initial_balance REAL NOT NULL DEFAULT 20.0,
                balance REAL NOT NULL DEFAULT 20.0,
                risk_pct REAL NOT NULL DEFAULT 3.0,
                account_mode TEXT NOT NULL DEFAULT 'CENT',
                close_on_session_end INTEGER NOT NULL DEFAULT 0,
                daily_max_loss_pct REAL NOT NULL DEFAULT 10.0,
                timeframe TEXT NOT NULL DEFAULT '15m',
                strategy_note TEXT DEFAULT '',
                last_scan_at INTEGER DEFAULT 0,
                last_signal_summary TEXT DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS bot_trades (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bot_id INTEGER NOT NULL,
                symbol TEXT NOT NULL,
                side TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'OPEN',
                entry_price REAL NOT NULL,
                sl_price REAL NOT NULL,
                tp_price REAL NOT NULL,
                exit_price REAL,
                position_size REAL NOT NULL,
                risk_usd REAL NOT NULL,
                spread_cost REAL NOT NULL DEFAULT 0,
                pnl_usd REAL NOT NULL DEFAULT 0,
                pnl_pct REAL NOT NULL DEFAULT 0,
                close_reason TEXT DEFAULT '',
                ta_score REAL DEFAULT 0,
                ai_score REAL DEFAULT 0,
                final_score REAL DEFAULT 0,
                reason_summary TEXT DEFAULT '',
                sources_used TEXT DEFAULT '[]',
                opened_at INTEGER NOT NULL,
                closed_at INTEGER
            );

            CREATE INDEX IF NOT EXISTS idx_trades_bot_status
            ON bot_trades (bot_id, status, opened_at DESC);

            CREATE TABLE IF NOT EXISTS bot_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bot_id INTEGER NOT NULL,
                timestamp INTEGER NOT NULL,
                action TEXT NOT NULL,
                message TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_bot_logs_ts
            ON bot_logs (timestamp DESC);

            CREATE TABLE IF NOT EXISTS equity_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bot_id INTEGER NOT NULL,
                timestamp INTEGER NOT NULL,
                balance REAL NOT NULL
            );
            """
        )
        # Safe migrations for existing databases
        for alter_sql in (
            "ALTER TABLE bots ADD COLUMN max_hold_hours INTEGER NOT NULL DEFAULT 8",
            "ALTER TABLE bots ADD COLUMN strategy_mode TEXT NOT NULL DEFAULT 'HYBRID_NEWS'",
            "ALTER TABLE bots ADD COLUMN shadow_mode INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE bot_trades ADD COLUMN news_evidence TEXT DEFAULT '[]'",
            "ALTER TABLE bot_trades ADD COLUMN breakeven_moved INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE bot_trades ADD COLUMN mt5_ticket INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE bot_trades ADD COLUMN strategy_mode TEXT NOT NULL DEFAULT 'HYBRID_NEWS'",
            "ALTER TABLE bot_trades ADD COLUMN is_shadow INTEGER NOT NULL DEFAULT 0",
        ):
            try:
                cur.execute(alter_sql)
            except Exception:
                pass
        conn.commit()
    finally:
        conn.close()


def upsert_candles(symbol: str, timeframe: str, candles: List[Dict[str, Any]]) -> None:
    if not candles:
        return
    rows = [
        (
            symbol,
            timeframe,
            int(c["time"]),
            float(c["open"]),
            float(c["high"]),
            float(c["low"]),
            float(c["close"]),
            float(c.get("volume", 0.0)),
        )
        for c in candles
    ]
    conn = get_connection()
    try:
        cur = conn.cursor()
        if USE_TURSO:
            # Multi-row INSERT for fast single-roundtrip sync to Turso Cloud
            batch_size = 200
            row_ph = "(?, ?, ?, ?, ?, ?, ?, ?)"
            for i in range(0, len(rows), batch_size):
                chunk = rows[i : i + batch_size]
                sql = (
                    "INSERT OR REPLACE INTO candles "
                    "(symbol, timeframe, timestamp, open, high, low, close, volume) VALUES "
                    + ", ".join([row_ph] * len(chunk))
                )
                flat: List[Any] = []
                for r in chunk:
                    flat.extend(r)
                cur.execute(sql, flat)
        else:
            cur.executemany(
                """
                INSERT OR REPLACE INTO candles (symbol, timeframe, timestamp, open, high, low, close, volume)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                rows,
            )
        conn.commit()
    finally:
        conn.close()


def query_candles(
    symbol: str,
    timeframe: str,
    start_ts: Optional[int] = None,
    end_ts: Optional[int] = None,
    limit: int = 300,
) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        if start_ts is not None and end_ts is not None:
            cur.execute(
                """
                SELECT timestamp AS time, open, high, low, close, volume
                FROM candles
                WHERE symbol = ? AND timeframe = ? AND timestamp >= ? AND timestamp <= ?
                ORDER BY timestamp ASC
                """,
                (symbol, timeframe, start_ts, end_ts),
            )
            rows = cur.fetchall()
        else:
            cur.execute(
                """
                SELECT timestamp AS time, open, high, low, close, volume
                FROM (
                    SELECT timestamp, open, high, low, close, volume
                    FROM candles
                    WHERE symbol = ? AND timeframe = ?
                    ORDER BY timestamp DESC
                    LIMIT ?
                )
                ORDER BY timestamp ASC
                """,
                (symbol, timeframe, limit),
            )
            rows = cur.fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


def create_bookmark(
    symbol: str,
    target_timestamp: int,
    timeframe: str,
    price_open: Optional[float],
    price_high: Optional[float],
    price_low: Optional[float],
    price_close: Optional[float],
    note: str,
    created_at: int,
) -> Dict[str, Any]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO bookmarks (
                symbol, target_timestamp, timeframe,
                price_open, price_high, price_low, price_close,
                note, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                symbol,
                target_timestamp,
                timeframe,
                price_open,
                price_high,
                price_low,
                price_close,
                note,
                created_at,
            ),
        )
        conn.commit()
        bookmark_id = cur.lastrowid
        cur.execute("SELECT * FROM bookmarks WHERE id = ?", (bookmark_id,))
        row = cur.fetchone()
        return dict(row) if row else {}
    finally:
        conn.close()


def list_bookmarks() -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT * FROM bookmarks ORDER BY created_at DESC")
        return [dict(r) for r in cur.fetchall()]
    finally:
        conn.close()


def delete_bookmark(bookmark_id: int) -> bool:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("DELETE FROM bookmarks WHERE id = ?", (bookmark_id,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def upsert_weekend_gaps(rows: List[Dict[str, Any]]) -> None:
    if not rows:
        return
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.executemany(
            """
            INSERT OR REPLACE INTO weekend_gaps (
                week_key, week_label, symbol, name, decimals,
                friday_close, friday_time_vn, monday_open, monday_time_vn,
                gap_diff, gap_pct
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    r["week_key"],
                    r["week_label"],
                    r["symbol"],
                    r["name"],
                    int(r["decimals"]),
                    float(r["friday_close"]),
                    r["friday_time_vn"],
                    float(r["monday_open"]),
                    r["monday_time_vn"],
                    float(r["gap_diff"]),
                    float(r["gap_pct"]),
                )
                for r in rows
            ],
        )
        conn.commit()
    finally:
        conn.close()


def query_weekend_gaps(weeks: int = 8) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT DISTINCT week_key FROM weekend_gaps
            ORDER BY week_key DESC
            LIMIT ?
            """,
            (weeks,),
        )
        keys = [r["week_key"] for r in cur.fetchall()]
        if not keys:
            return []
        placeholders = ",".join("?" for _ in keys)
        cur.execute(
            f"""
            SELECT * FROM weekend_gaps
            WHERE week_key IN ({placeholders})
            ORDER BY week_key DESC, symbol ASC
            """,
            keys,
        )
        return [dict(r) for r in cur.fetchall()]
    finally:
        conn.close()


def upsert_bot_heartbeat(bot_id: int, hour_ts: int, status: str, note: str = "") -> None:
    import time as _time
    conn = get_connection()
    try:
        cur = conn.cursor()
        # Preserve ERROR status if an error already occurred in this hour unless explicitly overwritten by ERROR
        cur.execute(
            "SELECT status FROM bot_heartbeats WHERE bot_id = ? AND hour_ts = ?",
            (bot_id, hour_ts),
        )
        row = cur.fetchone()
        if row and row["status"] == "ERROR" and status == "OK":
            cur.execute(
                "UPDATE bot_heartbeats SET updated_at = ? WHERE bot_id = ? AND hour_ts = ?",
                (int(_time.time()), bot_id, hour_ts),
            )
        else:
            cur.execute(
                """
                INSERT OR REPLACE INTO bot_heartbeats (bot_id, hour_ts, status, note, updated_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (bot_id, hour_ts, status, note[:240], int(_time.time())),
            )
        conn.commit()
    finally:
        conn.close()


def query_bot_heartbeats(bot_id: int, since_ts: int) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT * FROM bot_heartbeats
            WHERE bot_id = ? AND hour_ts >= ?
            ORDER BY hour_ts ASC
            """,
            (bot_id, since_ts),
        )
        return [dict(r) for r in cur.fetchall()]
    finally:
        conn.close()
