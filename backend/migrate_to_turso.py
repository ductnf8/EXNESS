"""
Fast one-time migration script: copies existing data from local
backend/data/market.db into Turso Cloud SQLite using batched transactions.

Safe to run even while the local backend is running (uses SQLite online backup API).
"""
import os
import sqlite3
import tempfile
import time
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

from app.database import DB_PATH, USE_TURSO, get_connection, init_db, sync_turso  # noqa: E402

# Full migration for core business tables; trimmed window for high-volume cache/log tables
TABLES = [
    ("app_settings", None),
    ("bots", None),
    ("bot_trades", None),
    ("equity_history", None),
    ("bot_heartbeats", None),
    ("bookmarks", None),
    ("weekend_gaps", None),
    ("news_items", None),
    ("sentiment_snapshots", None),
    ("bot_logs", "ORDER BY timestamp DESC LIMIT 2000"),
    ("candles", f"WHERE timestamp >= {int(time.time()) - 14 * 86400}"),
]


def migrate() -> None:
    if not USE_TURSO:
        raise SystemExit(
            "Chua cau hinh TURSO_DATABASE_URL va TURSO_AUTH_TOKEN trong backend/.env!"
        )
    if not DB_PATH.exists():
        raise SystemExit(f"Khong tim thay file SQLite cuc bo: {DB_PATH}")

    t0 = time.time()
    print("[1/3] Khoi tao schema tren Turso Cloud...", flush=True)
    init_db()

    with tempfile.TemporaryDirectory() as td:
        snap_path = os.path.join(td, "market_snapshot.db")
        print("[2/3] Chup ban backup an toan tu market.db...", flush=True)
        src_live = sqlite3.connect(str(DB_PATH), timeout=30)
        dst_snap = sqlite3.connect(snap_path)
        src_live.backup(dst_snap)
        dst_snap.close()
        src_live.close()

        src = sqlite3.connect(snap_path)
        src.row_factory = sqlite3.Row

        print("[3/3] Dang day du lieu len Turso Cloud...", flush=True)
        dst = get_connection()
        try:
            dcur = dst.cursor()
            for table, clause in TABLES:
                try:
                    cols_info = src.execute(f"PRAGMA table_info({table})").fetchall()
                except Exception:
                    continue
                if not cols_info:
                    continue
                cols = [c[1] for c in cols_info]
                num_cols = len(cols)
                col_list = ", ".join(cols)
                row_ph = "(" + ", ".join(["?"] * num_cols) + ")"

                query = f"SELECT {col_list} FROM {table}"
                if clause:
                    query += f" {clause}"
                rows = src.execute(query).fetchall()
                total = len(rows)
                if total == 0:
                    print(f"  - {table}: 0 rows (bo qua)", flush=True)
                    continue

                batch_size = max(1, min(250, 2000 // num_cols))
                commit_every = 2500
                since_commit = 0
                for i in range(0, total, batch_size):
                    chunk = rows[i : i + batch_size]
                    sql = (
                        f"INSERT OR REPLACE INTO {table} ({col_list}) VALUES "
                        + ", ".join([row_ph] * len(chunk))
                    )
                    flat_params = []
                    for r in chunk:
                        flat_params.extend(tuple(r))
                    dcur.execute(sql, flat_params)
                    since_commit += len(chunk)
                    if since_commit >= commit_every:
                        dst.commit()
                        since_commit = 0
                if since_commit > 0:
                    dst.commit()
                print(f"  - {table}: da day {total} rows", flush=True)
        finally:
            dst.close()
            src.close()

    sync_turso()
    print(
        f"HOAN TAT trong {time.time() - t0:.1f}s! Toan bo du lieu da len Turso Cloud thanh cong.",
        flush=True,
    )


if __name__ == "__main__":
    migrate()
