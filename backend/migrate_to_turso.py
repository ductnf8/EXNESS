"""
One-time migration script: safely copies all existing data from local
backend/data/market.db into Turso Cloud SQLite (using TURSO_DATABASE_URL & TURSO_AUTH_TOKEN in backend/.env).

Safe to run even while the local backend is running (uses SQLite online backup API).
"""
import os
import sqlite3
import tempfile
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

from app.database import DB_PATH, USE_TURSO, get_connection, init_db, sync_turso  # noqa: E402

TABLES = [
    "app_settings",
    "bots",
    "bot_trades",
    "bot_logs",
    "equity_history",
    "bot_heartbeats",
    "bookmarks",
    "weekend_gaps",
    "news_items",
    "sentiment_snapshots",
    "candles",
]


def migrate() -> None:
    if not USE_TURSO:
        raise SystemExit(
            "Chua cau hinh TURSO_DATABASE_URL va TURSO_AUTH_TOKEN trong backend/.env!"
        )
    if not DB_PATH.exists():
        raise SystemExit(f"Khong tim thay file SQLite cuc bo: {DB_PATH}")

    print("[1/3] Khoi tao schema tren Turso Cloud...")
    init_db()

    with tempfile.TemporaryDirectory() as td:
        snap_path = os.path.join(td, "market_snapshot.db")
        print("[2/3] Chup ban backup an toan tu market.db...")
        src_live = sqlite3.connect(str(DB_PATH), timeout=30)
        dst_snap = sqlite3.connect(snap_path)
        src_live.backup(dst_snap)
        dst_snap.close()
        src_live.close()

        src = sqlite3.connect(snap_path)
        src.row_factory = sqlite3.Row

        print("[3/3] Dang day du lieu len Turso Cloud...")
        dst = get_connection()
        try:
            dcur = dst.cursor()
            for table in TABLES:
                try:
                    cols_info = src.execute(f"PRAGMA table_info({table})").fetchall()
                except Exception:
                    continue
                if not cols_info:
                    continue
                cols = [c[1] for c in cols_info]
                col_list = ", ".join(cols)
                placeholders = ", ".join(["?"] * len(cols))
                insert_sql = f"INSERT OR REPLACE INTO {table} ({col_list}) VALUES ({placeholders})"

                rows = src.execute(f"SELECT {col_list} FROM {table}").fetchall()
                total = len(rows)
                if total == 0:
                    print(f"  - {table}: 0 rows (bo qua)")
                    continue

                batch_size = 500
                for i in range(0, total, batch_size):
                    batch = [tuple(r) for r in rows[i : i + batch_size]]
                    dcur.executemany(insert_sql, batch)
                    dst.commit()
                print(f"  - {table}: da day {total} rows")
        finally:
            dst.close()
            src.close()

    sync_turso()
    print("HOAN TAT! Toan bo du lieu da len Turso Cloud thanh cong.")


if __name__ == "__main__":
    migrate()
