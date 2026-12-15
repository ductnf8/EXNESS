import sqlite3
from pathlib import Path
from typing import Any, Dict, List, Optional

DB_PATH = Path(__file__).resolve().parent.parent / "data" / "market.db"


def get_connection() -> sqlite3.Connection:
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
            except sqlite3.OperationalError:
                pass
        conn.commit()
    finally:
        conn.close()


def upsert_candles(symbol: str, timeframe: str, candles: List[Dict[str, Any]]) -> None:
    if not candles:
        return
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.executemany(
            """
            INSERT OR REPLACE INTO candles (symbol, timeframe, timestamp, open, high, low, close, volume)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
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
            ],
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
