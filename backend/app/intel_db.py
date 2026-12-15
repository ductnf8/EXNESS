import json
import sqlite3
from typing import Any, Dict, List, Optional

from app.database import get_connection


def upsert_news_items(items: List[Dict[str, Any]]) -> None:
    if not items:
        return
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.executemany(
            """
            INSERT OR REPLACE INTO news_items (
                id, source, title, summary, url, published_at,
                symbols, sentiment_score, sentiment_label, fetched_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    item["id"],
                    item["source"],
                    item["title"],
                    item.get("summary", ""),
                    item["url"],
                    int(item["published_at"]),
                    json.dumps(item.get("symbols", []), ensure_ascii=False),
                    float(item.get("sentiment_score", 0.0)),
                    item.get("sentiment_label", "NEUTRAL"),
                    int(item["fetched_at"]),
                )
                for item in items
            ],
        )
        conn.commit()
    finally:
        conn.close()


def query_news_items(symbol: Optional[str] = None, limit: int = 50) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT * FROM news_items
            ORDER BY published_at DESC
            LIMIT 250
            """
        )
        rows = [dict(r) for r in cur.fetchall()]
        result: List[Dict[str, Any]] = []
        for r in rows:
            try:
                syms = json.loads(r.get("symbols") or "[]")
            except Exception:
                syms = []
            r["symbols"] = syms
            if symbol and symbol != "ALL":
                if symbol not in syms and "MACRO" not in syms:
                    continue
            result.append(r)
            if len(result) >= limit:
                break
        return result
    finally:
        conn.close()


def save_sentiment_snapshot(snapshot: Dict[str, Any]) -> Dict[str, Any]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO sentiment_snapshots (
                symbol, timestamp, score, stance, confidence,
                bullish_pct, bearish_pct, neutral_pct,
                summary_vi, key_drivers, risk_warning, source_breakdown,
                used_gemini, model_name
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                snapshot["symbol"],
                int(snapshot["timestamp"]),
                float(snapshot["score"]),
                snapshot["stance"],
                int(snapshot["confidence"]),
                int(snapshot["bullish_pct"]),
                int(snapshot["bearish_pct"]),
                int(snapshot["neutral_pct"]),
                snapshot["summary_vi"],
                json.dumps(snapshot.get("key_drivers", []), ensure_ascii=False),
                snapshot.get("risk_warning", ""),
                json.dumps(snapshot.get("source_breakdown", []), ensure_ascii=False),
                1 if snapshot.get("used_gemini") else 0,
                snapshot.get("model_name", ""),
            ),
        )
        conn.commit()
        snapshot["id"] = cur.lastrowid
        return snapshot
    finally:
        conn.close()


def _parse_snapshot_row(row: sqlite3.Row) -> Dict[str, Any]:
    d = dict(row)
    for field in ("key_drivers", "source_breakdown"):
        try:
            d[field] = json.loads(d.get(field) or "[]")
        except Exception:
            d[field] = []
    d["used_gemini"] = bool(d.get("used_gemini"))
    return d


def get_latest_sentiment(symbol: str) -> Optional[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT * FROM sentiment_snapshots
            WHERE symbol = ?
            ORDER BY timestamp DESC
            LIMIT 1
            """,
            (symbol,),
        )
        row = cur.fetchone()
        return _parse_snapshot_row(row) if row else None
    finally:
        conn.close()


def get_sentiment_history(symbol: str, limit: int = 30) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT * FROM (
                SELECT * FROM sentiment_snapshots
                WHERE symbol = ?
                ORDER BY timestamp DESC
                LIMIT ?
            )
            ORDER BY timestamp ASC
            """,
            (symbol, limit),
        )
        return [_parse_snapshot_row(r) for r in cur.fetchall()]
    finally:
        conn.close()


def get_setting(key: str) -> Optional[str]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT value FROM app_settings WHERE key = ?", (key,))
        row = cur.fetchone()
        return str(row["value"]) if row else None
    finally:
        conn.close()


def set_setting(key: str, value: str) -> None:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)",
            (key, value),
        )
        conn.commit()
    finally:
        conn.close()
