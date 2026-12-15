import json
import time
from typing import Any, Dict, List, Optional, Set

from app.database import get_connection

DEFAULT_BOTS = [
    {
        "id": 1,
        "name": "Bot 1 — Phiên Á",
        "symbol": "AUTO",
        "start_hour": 7,
        "end_hour": 11,
        "enabled": 0,
        "initial_balance": 20.0,
        "balance": 20.0,
        "risk_pct": 3.0,
        "account_mode": "CENT",
        "close_on_session_end": 0,
        "daily_max_loss_pct": 10.0,
        "timeframe": "15m",
        "strategy_note": "Phiên Á (07–11h VN): Quét Top 10, vào mã có đồng thuận tin tức mạnh nhất.",
    },
    {
        "id": 2,
        "name": "Bot 2 — Á → Âu",
        "symbol": "AUTO",
        "start_hour": 11,
        "end_hour": 14,
        "enabled": 0,
        "initial_balance": 20.0,
        "balance": 20.0,
        "risk_pct": 3.0,
        "account_mode": "CENT",
        "close_on_session_end": 0,
        "daily_max_loss_pct": 10.0,
        "timeframe": "15m",
        "strategy_note": "Chuyển giao Á–Âu (11–14h VN): Quét Top 10 theo đồng thuận tin tức.",
    },
    {
        "id": 3,
        "name": "Bot 3 — Phiên Âu",
        "symbol": "AUTO",
        "start_hour": 14,
        "end_hour": 18,
        "enabled": 0,
        "initial_balance": 20.0,
        "balance": 20.0,
        "risk_pct": 3.0,
        "account_mode": "CENT",
        "close_on_session_end": 0,
        "daily_max_loss_pct": 10.0,
        "timeframe": "15m",
        "strategy_note": "Phiên Âu (14–18h VN): Quét Top 10, ưu tiên mã đồng thuận tin tức rõ nhất.",
    },
    {
        "id": 4,
        "name": "Bot 4 — Giao thoa Âu–Mỹ",
        "symbol": "AUTO",
        "start_hour": 19,
        "end_hour": 23,
        "enabled": 0,
        "initial_balance": 20.0,
        "balance": 20.0,
        "risk_pct": 3.0,
        "account_mode": "CENT",
        "close_on_session_end": 0,
        "daily_max_loss_pct": 10.0,
        "timeframe": "15m",
        "strategy_note": "Giờ vàng Âu–Mỹ (19–23h VN): Quét Top 10 theo tin tức & News Guard.",
    },
    {
        "id": 5,
        "name": "Bot 5 — Cuối phiên Mỹ",
        "symbol": "AUTO",
        "start_hour": 23,
        "end_hour": 3,
        "enabled": 0,
        "initial_balance": 20.0,
        "balance": 20.0,
        "risk_pct": 3.0,
        "account_mode": "CENT",
        "close_on_session_end": 0,
        "daily_max_loss_pct": 10.0,
        "timeframe": "15m",
        "strategy_note": "Cuối phiên Mỹ (23–03h VN): Quét Top 10, bắt nhịp phản ứng sau tin.",
    },
]


def hours_in_slot(start_hour: int, end_hour: int) -> Set[int]:
    """Return the set of active integer hours [start_hour, end_hour) supporting overnight wrap."""
    s = start_hour % 24
    e = end_hour % 24
    if s == e:
        return set(range(24))
    if s < e:
        return set(range(s, e))
    return set(range(s, 24)) | set(range(0, e))


def seed_default_bots() -> None:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT COUNT(*) FROM bots")
        count = cur.fetchone()[0]
        if count == 0:
            now = int(time.time())
            for b in DEFAULT_BOTS:
                cur.execute(
                    """
                    INSERT INTO bots (
                        id, name, symbol, start_hour, end_hour, enabled,
                        initial_balance, balance, risk_pct, account_mode,
                        close_on_session_end, daily_max_loss_pct, timeframe, strategy_note
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        b["id"],
                        b["name"],
                        b["symbol"],
                        b["start_hour"],
                        b["end_hour"],
                        b["enabled"],
                        b["initial_balance"],
                        b["balance"],
                        b["risk_pct"],
                        b["account_mode"],
                        b["close_on_session_end"],
                        b["daily_max_loss_pct"],
                        b["timeframe"],
                        b["strategy_note"],
                    ),
                )
                cur.execute(
                    "INSERT INTO equity_history (bot_id, timestamp, balance) VALUES (?, ?, ?)",
                    (b["id"], now, b["balance"]),
                )
            conn.commit()
    finally:
        conn.close()


def list_bots() -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT * FROM bots ORDER BY id ASC")
        rows = [dict(r) for r in cur.fetchall()]
        for r in rows:
            r["enabled"] = bool(r["enabled"])
            r["close_on_session_end"] = bool(r["close_on_session_end"])
            r["shadow_mode"] = bool(r.get("shadow_mode", 0))
        return rows
    finally:
        conn.close()


def get_bot(bot_id: int) -> Optional[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT * FROM bots WHERE id = ?", (bot_id,))
        row = cur.fetchone()
        if not row:
            return None
        d = dict(row)
        d["enabled"] = bool(d["enabled"])
        d["close_on_session_end"] = bool(d["close_on_session_end"])
        d["shadow_mode"] = bool(d.get("shadow_mode", 0))
        return d
    finally:
        conn.close()


def check_time_overlap(
    bot_id: int, symbol: str, start_hour: int, end_hour: int
) -> Optional[Dict[str, Any]]:
    """
    Anti-Overlap rule: two bots trading the same symbol (or both AUTO / one AUTO)
    cannot share active hours.
    """
    target_hours = hours_in_slot(start_hour, end_hour)
    for other in list_bots():
        if other["id"] == bot_id:
            continue
        same_market = (
            other["symbol"] == symbol
            or symbol == "AUTO"
            or other["symbol"] == "AUTO"
        )
        if not same_market:
            continue
        other_hours = hours_in_slot(other["start_hour"], other["end_hour"])
        if target_hours & other_hours:
            return other
    return None


def set_all_bots_auto() -> None:
    """Migrate existing default bots from fixed USOIL to AUTO (Top 10 scanner)."""
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("UPDATE bots SET symbol = 'AUTO'")
        conn.commit()
    finally:
        conn.close()


def update_bot_config(bot_id: int, updates: Dict[str, Any]) -> Dict[str, Any]:
    bot = get_bot(bot_id)
    if not bot:
        raise ValueError(f"Không tìm thấy Bot #{bot_id}")

    new_symbol = updates.get("symbol", bot["symbol"])
    new_start = int(updates.get("start_hour", bot["start_hour"]))
    new_end = int(updates.get("end_hour", bot["end_hour"]))

    if not (0 <= new_start <= 23 and 0 <= new_end <= 23) or new_start == new_end:
        raise ValueError("Khung giờ không hợp lệ (giờ bắt đầu và kết thúc phải từ 0–23 và khác nhau).")

    conflict = check_time_overlap(bot_id, new_symbol, new_start, new_end)
    if conflict:
        raise ValueError(
            f"Trùng khung giờ với {conflict['name']} ({conflict['start_hour']:02d}:00–{conflict['end_hour']:02d}:00) "
            f"đang đánh cùng mã {new_symbol}. Hãy chọn giờ khác hoặc mã khác!"
        )

    allowed = {
        "name",
        "symbol",
        "start_hour",
        "end_hour",
        "enabled",
        "risk_pct",
        "account_mode",
        "close_on_session_end",
        "daily_max_loss_pct",
        "timeframe",
        "strategy_note",
        "strategy_mode",
        "shadow_mode",
        "max_hold_hours",
    }
    fields: List[str] = []
    values: List[Any] = []
    for k, v in updates.items():
        if k in allowed and v is not None:
            if k in ("enabled", "close_on_session_end", "shadow_mode"):
                v = 1 if v else 0
            fields.append(f"{k} = ?")
            values.append(v)

    if fields:
        values.append(bot_id)
        conn = get_connection()
        try:
            cur = conn.cursor()
            cur.execute(f"UPDATE bots SET {', '.join(fields)} WHERE id = ?", values)
            conn.commit()
        finally:
            conn.close()

    return get_bot(bot_id) or bot


def set_all_bots_enabled(enabled: bool) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("UPDATE bots SET enabled = ?", (1 if enabled else 0,))
        conn.commit()
    finally:
        conn.close()
    return list_bots()


def update_bot_scan_meta(bot_id: int, summary: str) -> None:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            "UPDATE bots SET last_scan_at = ?, last_signal_summary = ? WHERE id = ?",
            (int(time.time()), summary, bot_id),
        )
        conn.commit()
    finally:
        conn.close()


def update_bot_balance(bot_id: int, new_balance: float) -> None:
    now = int(time.time())
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("UPDATE bots SET balance = ? WHERE id = ?", (round(new_balance, 4), bot_id))
        cur.execute(
            "INSERT INTO equity_history (bot_id, timestamp, balance) VALUES (?, ?, ?)",
            (bot_id, now, round(new_balance, 4)),
        )
        conn.commit()
    finally:
        conn.close()


def reset_bot_account(bot_id: int, new_initial_balance: Optional[float] = None) -> Dict[str, Any]:
    bot = get_bot(bot_id)
    if not bot:
        raise ValueError(f"Không tìm thấy Bot #{bot_id}")
    init_bal = float(new_initial_balance) if new_initial_balance is not None else float(bot["initial_balance"])
    now = int(time.time())
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            "UPDATE bot_trades SET status = 'CLOSED', close_reason = 'MANUAL_RESET', closed_at = ? WHERE bot_id = ? AND status = 'OPEN'",
            (now, bot_id),
        )
        cur.execute(
            "UPDATE bots SET initial_balance = ?, balance = ? WHERE id = ?",
            (init_bal, init_bal, bot_id),
        )
        cur.execute(
            "INSERT INTO equity_history (bot_id, timestamp, balance) VALUES (?, ?, ?)",
            (bot_id, now, init_bal),
        )
        conn.commit()
    finally:
        conn.close()
    add_bot_log(bot_id, "RESET", f"Đã đặt lại quỹ ảo về ${init_bal:.2f}")
    return get_bot(bot_id) or bot


def add_bot_log(bot_id: int, action: str, message: str) -> None:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            "INSERT INTO bot_logs (bot_id, timestamp, action, message) VALUES (?, ?, ?, ?)",
            (bot_id, int(time.time()), action, message),
        )
        conn.commit()
    finally:
        conn.close()


def list_bot_logs(bot_id: Optional[int] = None, limit: int = 80) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        if bot_id:
            cur.execute(
                "SELECT * FROM bot_logs WHERE bot_id = ? ORDER BY timestamp DESC, id DESC LIMIT ?",
                (bot_id, limit),
            )
        else:
            cur.execute(
                "SELECT * FROM bot_logs ORDER BY timestamp DESC, id DESC LIMIT ?",
                (limit,),
            )
        return [dict(r) for r in cur.fetchall()]
    finally:
        conn.close()


def insert_trade(trade: Dict[str, Any]) -> Dict[str, Any]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO bot_trades (
                bot_id, symbol, side, status, entry_price, sl_price, tp_price,
                position_size, risk_usd, spread_cost, pnl_usd, pnl_pct,
                ta_score, ai_score, final_score, reason_summary, sources_used, news_evidence, mt5_ticket, strategy_mode, is_shadow, opened_at
            )
            VALUES (?, ?, ?, 'OPEN', ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                trade["bot_id"],
                trade["symbol"],
                trade["side"],
                trade["entry_price"],
                trade["sl_price"],
                trade["tp_price"],
                trade["position_size"],
                trade["risk_usd"],
                trade["spread_cost"],
                trade["ta_score"],
                trade["ai_score"],
                trade["final_score"],
                trade["reason_summary"],
                json.dumps(trade.get("sources_used", []), ensure_ascii=False),
                json.dumps(trade.get("news_evidence", []), ensure_ascii=False),
                int(trade.get("mt5_ticket", 0)),
                str(trade.get("strategy_mode") or "HYBRID_NEWS"),
                1 if trade.get("is_shadow") else 0,
                int(trade["opened_at"]),
            ),
        )
        conn.commit()
        trade_id = cur.lastrowid
        cur.execute("SELECT * FROM bot_trades WHERE id = ?", (trade_id,))
        row = cur.fetchone()
        return _parse_trade(dict(row)) if row else trade
    finally:
        conn.close()


def _parse_trade(d: Dict[str, Any]) -> Dict[str, Any]:
    for field in ("sources_used", "news_evidence"):
        try:
            d[field] = json.loads(d.get(field) or "[]")
        except Exception:
            d[field] = []
    be_lvl = int(d.get("breakeven_moved") or 0)
    d["breakeven_level"] = be_lvl
    d["breakeven_moved"] = bool(be_lvl > 0)
    d["is_shadow"] = bool(d.get("is_shadow", 0))
    return d


def update_trade_sl_breakeven(trade_id: int, new_sl: float, level: int = 1) -> None:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            "UPDATE bot_trades SET sl_price = ?, breakeven_moved = ? WHERE id = ?",
            (new_sl, int(level), trade_id),
        )
        conn.commit()
    finally:
        conn.close()


def list_trades(
    status: Optional[str] = None, bot_id: Optional[int] = None, limit: int = 100
) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        clauses = []
        params: List[Any] = []
        if status:
            clauses.append("status = ?")
            params.append(status)
        if bot_id:
            clauses.append("bot_id = ?")
            params.append(bot_id)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(limit)
        cur.execute(
            f"SELECT * FROM bot_trades {where} ORDER BY opened_at DESC, id DESC LIMIT ?",
            params,
        )
        return [_parse_trade(dict(r)) for r in cur.fetchall()]
    finally:
        conn.close()


def close_trade_record(
    trade_id: int, exit_price: float, pnl_usd: float, pnl_pct: float, close_reason: str
) -> None:
    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            UPDATE bot_trades
            SET status = 'CLOSED',
                exit_price = ?,
                pnl_usd = ?,
                pnl_pct = ?,
                close_reason = ?,
                closed_at = ?
            WHERE id = ?
            """,
            (
                exit_price,
                round(pnl_usd, 4),
                round(pnl_pct, 2),
                close_reason,
                int(time.time()),
                trade_id,
            ),
        )
        conn.commit()
    finally:
        conn.close()


def get_equity_history(bot_id: Optional[int] = None, limit: int = 200) -> List[Dict[str, Any]]:
    conn = get_connection()
    try:
        cur = conn.cursor()
        if bot_id:
            cur.execute(
                "SELECT * FROM equity_history WHERE bot_id = ? ORDER BY timestamp ASC LIMIT ?",
                (bot_id, limit),
            )
        else:
            cur.execute(
                "SELECT * FROM equity_history ORDER BY timestamp ASC LIMIT ?",
                (limit,),
            )
        return [dict(r) for r in cur.fetchall()]
    finally:
        conn.close()


def compute_source_performance_stats(
    closed_trades: Optional[List[Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    """
    Professional source evaluation & Bayesian-shrunk adaptive weighting:
    - Evaluates each news source by both Win Rate and Profit Factor (gross_win / gross_loss).
    - Warning threshold: trades >= 20 AND (win_rate < 40% OR profit_factor < 0.8).
    - Adaptive weighting activates only when trades >= 30 (to avoid small-sample overfitting),
      using Bayesian shrinkage toward prior weight 1.0, clamped to [0.40, 1.50].
    """
    trades = closed_trades if closed_trades is not None else list_trades(status="CLOSED", limit=500)
    src_stats: Dict[str, Dict[str, Any]] = {}

    for t in trades:
        if t.get("close_reason") == "USER_RESET":
            continue
        pnl = float(t.get("pnl_usd", 0.0))
        sym = str(t.get("symbol") or "UNKNOWN")
        is_win = pnl > 0
        for src in t.get("sources_used", []) or []:
            if not src:
                continue
            if src not in src_stats:
                src_stats[src] = {
                    "source": src,
                    "trades": 0,
                    "wins": 0,
                    "gross_win": 0.0,
                    "gross_loss": 0.0,
                    "pnl_usd": 0.0,
                    "by_symbol": {},
                }
            st = src_stats[src]
            st["trades"] += 1
            if is_win:
                st["wins"] += 1
                st["gross_win"] += pnl
            elif pnl < 0:
                st["gross_loss"] += abs(pnl)
            st["pnl_usd"] = round(st["pnl_usd"] + pnl, 4)

            sym_map = st["by_symbol"]
            if sym not in sym_map:
                sym_map[sym] = {
                    "symbol": sym,
                    "trades": 0,
                    "wins": 0,
                    "gross_win": 0.0,
                    "gross_loss": 0.0,
                    "pnl_usd": 0.0,
                }
            ss = sym_map[sym]
            ss["trades"] += 1
            if is_win:
                ss["wins"] += 1
                ss["gross_win"] += pnl
            elif pnl < 0:
                ss["gross_loss"] += abs(pnl)
            ss["pnl_usd"] = round(ss["pnl_usd"] + pnl, 4)

    result: List[Dict[str, Any]] = []
    for st in src_stats.values():
        n = int(st["trades"])
        wr = round((st["wins"] / n) * 100.0, 1) if n else 0.0
        g_win = float(st["gross_win"])
        g_loss = float(st["gross_loss"])
        if g_loss > 0:
            pf = round(g_win / g_loss, 2)
        elif g_win > 0:
            pf = 3.0  # capped clean PF when no losses yet
        else:
            pf = 0.0

        # Bayesian-shrunk adaptive weight (only activates at >= 30 trades)
        if n < 30:
            weight = 1.0
        else:
            raw_pf_weight = min(1.5, max(0.4, 0.5 + 0.4 * pf))
            shrink = n / (n + 20.0)
            weight = round(min(1.5, max(0.4, 1.0 * (1.0 - shrink) + raw_pf_weight * shrink)), 2)

        warning_msg = ""
        if n >= 20 and (wr < 40.0 or pf < 0.8):
            status = "WARNING"
            warning_msg = (
                f"Hiệu quả kém sau {n} lệnh (WR {wr}%, PF {pf:.2f}) — cân nhắc giảm/đổi nguồn này."
            )
        elif n >= 30 and pf >= 1.3 and wr >= 50.0:
            status = "STRONG"
        elif n < 20:
            status = "COLLECTING"
        else:
            status = "NORMAL"

        by_symbol_list: List[Dict[str, Any]] = []
        for ss in st["by_symbol"].values():
            sn = int(ss["trades"])
            swr = round((ss["wins"] / sn) * 100.0, 1) if sn else 0.0
            sgw = float(ss["gross_win"])
            sgl = float(ss["gross_loss"])
            spf = round(sgw / sgl, 2) if sgl > 0 else (3.0 if sgw > 0 else 0.0)
            by_symbol_list.append(
                {
                    "symbol": ss["symbol"],
                    "trades": sn,
                    "wins": int(ss["wins"]),
                    "win_rate": swr,
                    "profit_factor": spf,
                    "pnl_usd": round(ss["pnl_usd"], 2),
                }
            )
        by_symbol_list.sort(key=lambda x: (x["trades"], x["win_rate"]), reverse=True)

        result.append(
            {
                "source": st["source"],
                "trades": n,
                "wins": int(st["wins"]),
                "win_rate": wr,
                "profit_factor": pf,
                "pnl_usd": st["pnl_usd"],
                "weight": weight,
                "status": status,
                "warning_msg": warning_msg,
                "by_symbol": by_symbol_list,
            }
        )

    result.sort(key=lambda x: (x["profit_factor"], x["win_rate"], x["trades"]), reverse=True)
    return result


def get_source_weights_map() -> Dict[str, float]:
    """Return {source_name: adaptive_weight} for AI scoring."""
    stats = compute_source_performance_stats()
    return {s["source"]: float(s["weight"]) for s in stats}
