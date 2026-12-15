import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx
import pandas as pd

from app.bot_db import (
    add_bot_log,
    close_trade_record,
    compute_source_performance_stats,
    get_bot,
    get_equity_history,
    hours_in_slot,
    insert_trade,
    list_bot_logs,
    list_bots,
    list_trades,
    update_bot_balance,
    update_bot_scan_meta,
    update_trade_sl_breakeven,
)
from app.config import SYMBOL_MAP, TOP_SYMBOLS
from app.database import query_bot_heartbeats, upsert_bot_heartbeat
from app.services.ai_analyst import ai_analyst
from app.services.market_data import market_service
from app.services.mt5_broker import mt5_broker
from app.services.news_intel import news_service

VN_TZ = timezone(timedelta(hours=7))

# Simulated Exness-like spread (in price units or ratio)
FIXED_SPREADS: Dict[str, float] = {
    "USOIL": 0.03,
    "XAU/USD": 0.20,
    "XAG/USD": 0.02,
    "NAS100": 1.20,
}

ENTRY_SCORE_THRESHOLD = 24.0
RR_RATIO = 1.67
MAX_BOTS_PER_SYMBOL = 2           # At most 2 bots concurrently on the same market
MAX_SAME_USD_DIRECTION = 2        # At most 2 open trades betting the same USD direction (Correlation Guard)
MAX_SINGLE_TRADE_RISK_PCT = 5.0   # Hard cap per single trade (% of total account equity)
MAX_PORTFOLIO_HEAT_PCT = 10.0     # Max total open risk across all 5 bots (% of total equity)
MAX_SPREAD_TO_SL_RATIO = 0.25     # Skip if live MT5 spread > 25% of SL distance
SL_COOLDOWN_SEC = 3600            # 60-minute cooldown on a symbol after a losing SL_HIT
SHADOW_LAB_MAX_CONCURRENT = 5     # Up to 5 concurrent multi-market Shadow Lab trades (0 extra Gemini calls)
SHADOW_LAB_RISK_USD = 50.0        # Standardized virtual risk per Shadow Lab trade for fair source comparison

PRE_NEWS_PROTECTED_SYMBOLS = {"EUR/USD", "GBP/USD", "USD/JPY", "XAU/USD", "XAG/USD", "NAS100", "USOIL"}
CRYPTO_SYMBOLS = {"BTC/USD", "ETH/USD", "SOL/USD"}
FOREX_SYMBOLS = {"EUR/USD", "GBP/USD", "USD/JPY"}
AUTO_EXCLUDED_SYMBOLS = {"USD/JPY"}  # Excluded from AUTO scan (2-year Backtest PF 0.61, 0W/4L live)
CRYPTO_BINANCE_FUTURES_MAP = {"BTC/USD": "BTCUSDT", "ETH/USD": "ETHUSDT", "SOL/USD": "SOLUSDT"}
CRYPTO_MACRO_EXIT_KEYWORDS = ("fomc", "federal funds", "interest rate", "rate decision", "cpi", "powell")
MAJOR_NEWS_KEYWORDS = (
    "non-farm", "nonfarm", "nfp", "payroll", "cpi", "inflation",
    "fomc", "federal funds", "interest rate", "rate decision", "gdp", "powell",
)
FUNDING_EXTREME_THRESHOLD = 0.0005  # 0.05% per 8h funding rate = crowded side (block chasing)


def _usd_exposure_direction(symbol: str, side: str) -> Optional[str]:
    """Map USD-correlated Forex/Metals trades to net USD direction (USD_LONG / USD_SHORT)."""
    if symbol in ("EUR/USD", "GBP/USD", "XAU/USD", "XAG/USD"):
        return "USD_SHORT" if side == "BUY" else "USD_LONG"
    if symbol == "USD/JPY":
        return "USD_LONG" if side == "BUY" else "USD_SHORT"
    return None


def _estimate_spread(symbol: str, price: float) -> float:
    if symbol in FIXED_SPREADS:
        return FIXED_SPREADS[symbol]
    if symbol in ("BTC/USD", "ETH/USD", "SOL/USD"):
        return price * 0.0004
    return price * 0.00012


def _current_vn_hour() -> int:
    return datetime.now(VN_TZ).hour


def _is_in_session(bot: Dict[str, Any], vn_hour: Optional[int] = None) -> bool:
    h = _current_vn_hour() if vn_hour is None else vn_hour
    return h in hours_in_slot(int(bot["start_hour"]), int(bot["end_hour"]))


def _filter_aligned_candles(candles: List[Dict[str, Any]], timeframe: str) -> List[Dict[str, Any]]:
    """Keep only clean candles aligned to the timeframe grid (drops stray off-grid flat ticks like 22:56 O=H=L=C)."""
    step_map = {"1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400}
    step = step_map.get(timeframe, 900)
    cleaned = [c for c in candles if int(c.get("time", 0)) % step == 0]
    return cleaned if len(cleaned) >= 36 else candles


def _compute_ta_signal(candles: List[Dict[str, Any]], timeframe: str = "15m") -> Dict[str, Any]:
    candles = _filter_aligned_candles(candles, timeframe)
    if len(candles) < 36:
        return {
            "ok": False,
            "ta_score": 0.0,
            "atr": 0.0,
            "price": candles[-1]["close"] if candles else 0.0,
            "summary": "Chưa đủ dữ liệu nến để tính chỉ báo kỹ thuật",
        }

    # Anti-Repaint: exclude the latest in-progress candle so all indicators (EMA, RSI, MACD, ADX, Donchian)
    # are computed strictly on COMPLETED closed candles.
    df = pd.DataFrame(candles[:-1])
    open_s = df["open"].astype(float)
    close = df["close"].astype(float)
    high = df["high"].astype(float)
    low = df["low"].astype(float)
    volume = df["volume"].astype(float) if "volume" in df.columns else pd.Series([0.0] * len(df))

    ema9 = close.ewm(span=9, adjust=False).mean()
    ema21 = close.ewm(span=21, adjust=False).mean()
    ema50 = close.ewm(span=50, adjust=False).mean()

    # RSI 14
    delta = close.diff()
    gain = delta.clip(lower=0).ewm(alpha=1 / 14, adjust=False).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1 / 14, adjust=False).mean()
    rs = gain / loss.replace(0, 1e-9)
    rsi = 100.0 - (100.0 / (1.0 + rs))

    # MACD (12, 26, 9)
    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    macd_line = ema12 - ema26
    signal_line = macd_line.ewm(span=9, adjust=False).mean()
    macd_hist = macd_line - signal_line

    # ATR 14
    prev_close = close.shift(1)
    tr = pd.concat(
        [
            high - low,
            (high - prev_close).abs(),
            (low - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    atr14 = tr.ewm(alpha=1 / 14, adjust=False).mean()

    # ADX(14) — Wilder's directional movement index (filters range/choppy markets)
    up_move = high.diff()
    down_move = -low.diff()
    plus_dm = up_move.where((up_move > down_move) & (up_move > 0), 0.0)
    minus_dm = down_move.where((down_move > up_move) & (down_move > 0), 0.0)
    tr_safe = atr14.replace(0, 1e-9)
    plus_di = 100.0 * (plus_dm.ewm(alpha=1 / 14, adjust=False).mean() / tr_safe)
    minus_di = 100.0 * (minus_dm.ewm(alpha=1 / 14, adjust=False).mean() / tr_safe)
    dx = 100.0 * ((plus_di - minus_di).abs() / (plus_di + minus_di).replace(0, 1e-9))
    adx14 = dx.ewm(alpha=1 / 14, adjust=False).mean()

    # Donchian(20) breakout levels (previous 20 candles excluding latest bar)
    donchian_high_20 = float(high.iloc[-21:-1].max()) if len(df) >= 22 else float(high.iloc[:-1].max())
    donchian_low_20 = float(low.iloc[-21:-1].min()) if len(df) >= 22 else float(low.iloc[:-1].min())

    c_open = float(open_s.iloc[-1])
    c_now = float(close.iloc[-1])
    e9 = float(ema9.iloc[-1])
    e21 = float(ema21.iloc[-1])
    e50 = float(ema50.iloc[-1])
    r_now = float(rsi.iloc[-1])
    mh_now = float(macd_hist.iloc[-1])
    mh_prev = float(macd_hist.iloc[-2])
    atr_now = float(atr14.iloc[-1])
    adx_now = float(adx14.iloc[-1])
    body_ratio = abs(c_now - c_open) / max(atr_now, 1e-9)
    avg_vol_20 = float(volume.iloc[-21:-1].mean()) if len(df) >= 22 else float(volume.mean())
    cur_vol = float(volume.iloc[-1])
    vol_ratio = (cur_vol / avg_vol_20) if avg_vol_20 > 0 else 0.0

    # Pure Momentum Breakout signal (Donchian 20 + ADX >= 22 + strong candle body + volume confirm when available)
    vol_ok = True if avg_vol_20 <= 0 else (vol_ratio >= 1.2)
    breakout_dir = 0
    if c_now > donchian_high_20 and c_now > c_open and body_ratio >= 0.45 and adx_now >= 22.0 and vol_ok:
        breakout_dir = 1
    elif c_now < donchian_low_20 and c_now < c_open and body_ratio >= 0.45 and adx_now >= 22.0 and vol_ok:
        breakout_dir = -1

    score = 0.0
    notes: List[str] = []

    if e9 > e21:
        score += 30.0
        notes.append("EMA9 > EMA21")
    else:
        score -= 30.0
        notes.append("EMA9 < EMA21")

    if c_now > e50:
        score += 20.0
        notes.append("Giá trên EMA50")
    else:
        score -= 20.0
        notes.append("Giá dưới EMA50")

    macd_accel_dir = 0
    if mh_now > 0 and mh_now >= mh_prev:
        score += 25.0
        macd_accel_dir = 1
        notes.append("MACD dương tăng")
    elif mh_now > 0:
        score += 12.0
        notes.append("MACD dương")
    elif mh_now < 0 and mh_now <= mh_prev:
        score -= 25.0
        macd_accel_dir = -1
        notes.append("MACD âm giảm")
    else:
        score -= 12.0
        notes.append("MACD âm")

    if 52 <= r_now <= 68:
        score += 20.0
    elif 32 <= r_now <= 48:
        score -= 20.0
    elif r_now > 75:
        score -= 15.0
    elif r_now < 25:
        score += 15.0
    notes.append(f"RSI {r_now:.1f}")

    score = max(-100.0, min(100.0, round(score, 1)))
    return {
        "ok": True,
        "ta_score": score,
        "atr": atr_now,
        "price": c_now,
        "rsi": round(r_now, 1),
        "adx": round(adx_now, 1),
        "body_ratio": round(body_ratio, 2),
        "vol_ratio": round(vol_ratio, 2),
        "breakout_dir": breakout_dir,
        "macd_accel_dir": macd_accel_dir,
        "summary": ", ".join(notes),
    }


class BotEngineService:
    def __init__(self) -> None:
        self._last_shadow_lab_scan: float = 0.0
        self._funding_cache: Dict[str, Tuple[float, float]] = {}  # symbol -> (fetched_ts, funding_rate)

    async def _get_crypto_funding_rate(self, symbol: str) -> Optional[float]:
        """Fetch live Binance Futures Funding Rate (100% free public API, 5m cache) for BTC/ETH/SOL."""
        fut_sym = CRYPTO_BINANCE_FUTURES_MAP.get(symbol)
        if not fut_sym:
            return None
        now = time.time()
        cached = self._funding_cache.get(symbol)
        if cached and (now - cached[0]) < 300:
            return cached[1]
        try:
            async with httpx.AsyncClient(timeout=6.0) as client:
                resp = await client.get(
                    "https://fapi.binance.com/fapi/v1/premiumIndex",
                    params={"symbol": fut_sym},
                )
                resp.raise_for_status()
                rate = float(resp.json().get("lastFundingRate", 0.0))
                self._funding_cache[symbol] = (now, rate)
                return rate
        except Exception:
            return cached[1] if cached else None

    async def _get_live_price(self, symbol: str) -> Optional[float]:
        ticker = market_service.live_tickers.get(symbol)
        if ticker and ticker.get("price") is not None:
            return float(ticker["price"])
        candles = await market_service.get_candles(symbol, "15m", limit=5)
        if candles:
            return float(candles[-1]["close"])
        return None

    async def _has_imminent_high_news(self) -> Optional[str]:
        now = time.time()
        events = await news_service.get_economic_calendar(force=False)
        for ev in events:
            if ev.get("impact") == "High":
                diff = abs(int(ev.get("timestamp", 0)) - now)
                if diff <= 900:  # within ±15 minutes
                    return f"{ev['title']} ({ev['country']} - {ev['datetime_vn']})"
        return None

    async def _get_imminent_major_news_for_symbol(self, symbol: str) -> Optional[str]:
        """Return major High-Impact event occurring within the next 15 minutes (0 < dt <= 900s).
        Includes Crypto (BTC/ETH/SOL) for ultra-macro USD events (FOMC, CPI, Interest Rate, Powell)."""
        is_crypto = symbol in CRYPTO_SYMBOLS
        if symbol not in PRE_NEWS_PROTECTED_SYMBOLS and not is_crypto:
            return None
        now = time.time()
        events = await news_service.get_economic_calendar(force=False)
        for ev in events:
            if ev.get("impact") != "High":
                continue
            dt = int(ev.get("timestamp", 0)) - now
            if 0 < dt <= 900:  # 0 to 15 minutes BEFORE release
                country = str(ev.get("country", "")).upper()
                title_l = str(ev.get("title", "")).lower()
                if is_crypto:
                    if country == "USD" and any(kw in title_l for kw in CRYPTO_MACRO_EXIT_KEYWORDS):
                        return f"{ev['title']} ({country} - {ev['datetime_vn']})"
                else:
                    is_major_title = any(kw in title_l for kw in MAJOR_NEWS_KEYWORDS)
                    if country == "USD" or (is_major_title and country in ("EUR", "GBP", "JPY")):
                        return f"{ev['title']} ({country} - {ev['datetime_vn']})"
        return None

    def _calc_daily_closed_pnl(self, bot_id: int) -> float:
        now_vn = datetime.now(VN_TZ)
        start_of_day_vn = now_vn.replace(hour=0, minute=0, second=0, microsecond=0)
        start_ts = int(start_of_day_vn.astimezone(timezone.utc).timestamp())
        closed = list_trades(status="CLOSED", bot_id=bot_id, limit=50)
        return sum(
            float(t.get("pnl_usd", 0.0))
            for t in closed
            if (t.get("closed_at") or 0) >= start_ts
        )

    def _get_symbol_sl_cooldown_remaining_min(self, symbol: str) -> int:
        """Return remaining cooldown minutes (>0) if this symbol suffered a losing SL_HIT within SL_COOLDOWN_SEC."""
        now = int(time.time())
        recent_closed = list_trades(status="CLOSED", limit=40)
        for t in recent_closed:
            if t.get("symbol") != symbol:
                continue
            if t.get("close_reason") == "SL_HIT" and float(t.get("pnl_usd", 0.0)) < 0:
                closed_at = int(t.get("closed_at") or 0)
                elapsed = now - closed_at
                if 0 <= elapsed < SL_COOLDOWN_SEC:
                    return max(1, int((SL_COOLDOWN_SEC - elapsed) // 60) + 1)
        return 0

    def _compute_floating_pnl(self, trade: Dict[str, Any], current_price: float) -> Tuple[float, float]:
        entry = float(trade["entry_price"])
        size = float(trade["position_size"])
        spread_cost = float(trade.get("spread_cost", 0.0))
        if trade["side"] == "BUY":
            gross = (current_price - entry) * size
        else:
            gross = (entry - current_price) * size
        net_usd = gross - spread_cost
        risk_usd = max(float(trade.get("risk_usd", 0.5)), 0.01)
        pnl_pct = (net_usd / risk_usd) * 100.0
        return round(net_usd, 4), round(pnl_pct, 2)

    async def evaluate_open_trades(self) -> None:
        open_trades = list_trades(status="OPEN", limit=50)
        if not open_trades:
            return

        vn_hour = _current_vn_hour()
        mt5_connected = mt5_broker.ensure_connected()
        mt5_open_map = (
            {int(p["ticket"]): p for p in mt5_broker.get_open_positions()}
            if mt5_connected
            else {}
        )

        for trade in open_trades:
            bid_val = int(trade["bot_id"])
            bot = get_bot(bid_val) if bid_val > 0 else None
            if bid_val > 0 and not bot:
                continue

            ticket = int(trade.get("mt5_ticket") or 0)
            side = trade["side"]
            entry = float(trade["entry_price"])
            sl = float(trade["sl_price"])
            tp = float(trade["tp_price"])

            # --- Real Exness MT5 position tracking ---
            if ticket > 0:
                # Never mark a live MT5 trade closed while MT5 is disconnected/restarting
                if not mt5_connected:
                    continue
                mt5_pos = mt5_open_map.get(ticket)
                if mt5_pos is None:
                    # Only mark closed when MT5 history actually confirms a closing deal!
                    info = mt5_broker.get_position_close_info(ticket)
                    if not info:
                        continue
                    exit_price = info["exit_price"]
                    pnl_usd = info["pnl_usd"]
                    close_reason = info["close_reason"]
                    risk_usd = max(float(trade.get("risk_usd", 0.5)), 0.01)
                    pnl_pct = round((pnl_usd / risk_usd) * 100.0, 2)
                    close_trade_record(int(trade["id"]), exit_price, pnl_usd, pnl_pct, close_reason)
                    new_bal = max(0.0, float(bot["balance"]) + pnl_usd)
                    update_bot_balance(int(bot["id"]), new_bal)
                    add_bot_log(
                        int(bot["id"]),
                        f"CLOSE_{close_reason}",
                        f"[Exness #{ticket}] Đóng {side} {trade['symbol']} @ {exit_price} ({close_reason}) | PnL: {pnl_usd:+.2f}$",
                    )
                    continue

                # Still open on Exness: check Auto-Breakeven at >= 55% progress toward TP (lock +10% TP profit)
                flt_usd = float(mt5_pos["profit"])
                cur_price = float(mt5_pos["price_current"])
                tp_dist = abs(tp - entry)
                progress = (
                    (cur_price - entry) / tp_dist
                    if side == "BUY"
                    else (entry - cur_price) / tp_dist
                ) if tp_dist > 0 else 0.0

                be_level = int(trade.get("breakeven_level") or (1 if trade.get("breakeven_moved") else 0))
                cfg = SYMBOL_MAP.get(trade["symbol"])
                dec = cfg.decimals if cfg else 2

                # 2-Tier Trailing Stop:
                # Tier 2 (>= 75% TP) -> lock +45% TP; Tier 1 (>= 55% TP) -> lock +15% TP
                if be_level < 2 and progress >= 0.75:
                    lock_sl = round(
                        entry + (0.45 * tp_dist if side == "BUY" else -0.45 * tp_dist),
                        dec,
                    )
                    if mt5_broker.modify_sl_tp(ticket, lock_sl, tp):
                        update_trade_sl_breakeven(int(trade["id"]), lock_sl, level=2)
                        add_bot_log(
                            int(bot["id"]),
                            "MOVE_TRAILING_2",
                            f"[Exness #{ticket}] Đạt {progress*100:.0f}% TP (+${flt_usd:.2f}) → Trailing nấc 2 khóa lãi (+45% TP) tại {lock_sl}.",
                        )
                    else:
                        err_sl = f"[Exness #{ticket}] Không dời được SL khóa lãi (+45% TP) cho {trade['symbol']} do nghẽn mạng / MT5."
                        add_bot_log(int(bot["id"]), "MODIFY_SL_FAILED", err_sl)
                        upsert_bot_heartbeat(int(bot["id"]), int(time.time() // 3600) * 3600, "ERROR", err_sl)
                elif be_level < 1 and progress >= 0.55:
                    lock_sl = round(
                        entry + (0.15 * tp_dist if side == "BUY" else -0.15 * tp_dist),
                        dec,
                    )
                    if mt5_broker.modify_sl_tp(ticket, lock_sl, tp):
                        update_trade_sl_breakeven(int(trade["id"]), lock_sl, level=1)
                        add_bot_log(
                            int(bot["id"]),
                            "MOVE_BREAKEVEN",
                            f"[Exness #{ticket}] Đạt {progress*100:.0f}% TP (+${flt_usd:.2f}) → Trailing nấc 1 khóa lãi (+15% TP) tại {lock_sl}.",
                        )
                    else:
                        err_sl = f"[Exness #{ticket}] Không dời được SL khóa lãi (+15% TP) cho {trade['symbol']} do nghẽn mạng / MT5."
                        add_bot_log(int(bot["id"]), "MODIFY_SL_FAILED", err_sl)
                        upsert_bot_heartbeat(int(bot["id"]), int(time.time() // 3600) * 3600, "ERROR", err_sl)

                max_hold_hours = int(bot.get("max_hold_hours") or 8)
                held_sec = time.time() - int(trade.get("opened_at") or 0)
                should_close_reason: Optional[str] = None
                pre_news_ev = await self._get_imminent_major_news_for_symbol(trade["symbol"])
                if pre_news_ev:
                    should_close_reason = "PRE_NEWS_EXIT"
                elif max_hold_hours > 0 and held_sec >= max_hold_hours * 3600:
                    should_close_reason = "TIME_STOP"
                elif bot["close_on_session_end"] and not _is_in_session(bot, vn_hour):
                    should_close_reason = "SESSION_END"

                if should_close_reason:
                    res = mt5_broker.close_position(ticket, reason=should_close_reason)
                    if res.get("ok"):
                        info = mt5_broker.get_position_close_info(ticket)
                        exit_price = info["exit_price"] if info else float(res.get("price", mt5_pos["price_current"]))
                        pnl_usd = info["pnl_usd"] if info else flt_usd
                        risk_usd = max(float(trade.get("risk_usd", 0.5)), 0.01)
                        pnl_pct = round((pnl_usd / risk_usd) * 100.0, 2)
                        close_trade_record(int(trade["id"]), exit_price, pnl_usd, pnl_pct, should_close_reason)
                        new_bal = max(0.0, float(bot["balance"]) + pnl_usd)
                        update_bot_balance(int(bot["id"]), new_bal)
                        add_bot_log(
                            int(bot["id"]),
                            f"CLOSE_{should_close_reason}",
                            f"[Exness #{ticket}] Đóng {side} {trade['symbol']} ({should_close_reason}) | PnL: {pnl_usd:+.2f}$",
                        )
                    else:
                        err_cl = (
                            f"[Exness #{ticket}] Cần đóng {side} {trade['symbol']} ({should_close_reason}) "
                            f"nhưng thất bại do nghẽn mạng/MT5: {res.get('error', 'unknown')}"
                        )
                        add_bot_log(int(bot["id"]), "CLOSE_FAILED", err_cl)
                        upsert_bot_heartbeat(int(bot["id"]), int(time.time() // 3600) * 3600, "ERROR", err_cl)
                continue

            # --- Paper / Shadow simulation tracking (ticket == 0) using LIVE Exness MT5 tick when available ---
            mt5_tick = mt5_broker.get_live_tick(trade["symbol"])
            if mt5_tick:
                price = float(mt5_tick["bid"]) if side == "BUY" else float(mt5_tick["ask"])
            else:
                price = await self._get_live_price(trade["symbol"])
            if price is None or price <= 0:
                continue

            close_reason: Optional[str] = None
            exit_price = price

            tp_dist = abs(tp - entry)
            progress = (
                (price - entry) / tp_dist
                if side == "BUY"
                else (entry - price) / tp_dist
            ) if tp_dist > 0 else 0.0
            be_level = int(trade.get("breakeven_level") or (1 if trade.get("breakeven_moved") else 0))
            cfg = SYMBOL_MAP.get(trade["symbol"])
            dec = cfg.decimals if cfg else 2
            shadow_prefix = "[SHADOW LAB] " if bid_val == 0 else ("[SHADOW] " if trade.get("is_shadow") else "")
            log_bot_id = bid_val if bid_val > 0 else 0

            if be_level < 2 and progress >= 0.75:
                lock_sl = round(
                    entry + (0.45 * tp_dist if side == "BUY" else -0.45 * tp_dist),
                    dec,
                )
                update_trade_sl_breakeven(int(trade["id"]), lock_sl, level=2)
                sl = lock_sl
                if log_bot_id > 0:
                    add_bot_log(
                        log_bot_id,
                        "MOVE_TRAILING_2",
                        f"{shadow_prefix}Lệnh #{trade['id']} ({side} {trade['symbol']}) đạt {progress*100:.0f}% TP → Trailing nấc 2 (+45% TP) tại {lock_sl}.",
                    )
            elif be_level < 1 and progress >= 0.55:
                lock_sl = round(
                    entry + (0.15 * tp_dist if side == "BUY" else -0.15 * tp_dist),
                    dec,
                )
                update_trade_sl_breakeven(int(trade["id"]), lock_sl, level=1)
                sl = lock_sl
                if log_bot_id > 0:
                    add_bot_log(
                        log_bot_id,
                        "MOVE_BREAKEVEN",
                        f"{shadow_prefix}Lệnh #{trade['id']} ({side} {trade['symbol']}) đạt {progress*100:.0f}% TP → Trailing nấc 1 (+15% TP) tại {lock_sl}.",
                    )

            if side == "BUY":
                if price >= tp:
                    close_reason = "TP_HIT"
                    exit_price = tp
                elif price <= sl:
                    close_reason = "BREAKEVEN_EXIT" if be_level > 0 else "SL_HIT"
                    exit_price = sl
            else:
                if price <= tp:
                    close_reason = "TP_HIT"
                    exit_price = tp
                elif price >= sl:
                    close_reason = "BREAKEVEN_EXIT" if be_level > 0 else "SL_HIT"
                    exit_price = sl

            if not close_reason:
                pre_news_ev = await self._get_imminent_major_news_for_symbol(trade["symbol"])
                if pre_news_ev:
                    close_reason = "PRE_NEWS_EXIT"
                    exit_price = price

            max_hold_hours = int((bot or {}).get("max_hold_hours") or 8)
            if not close_reason and max_hold_hours > 0:
                held_sec = time.time() - int(trade.get("opened_at") or 0)
                if held_sec >= max_hold_hours * 3600:
                    close_reason = "TIME_STOP"
                    exit_price = price

            if not close_reason and bot and bot["close_on_session_end"] and not _is_in_session(bot, vn_hour):
                close_reason = "SESSION_END"
                exit_price = price

            if close_reason:
                pnl_usd, pnl_pct = self._compute_floating_pnl(trade, exit_price)
                close_trade_record(int(trade["id"]), exit_price, pnl_usd, pnl_pct, close_reason)
                if bot and not trade.get("is_shadow"):
                    new_bal = max(0.0, float(bot["balance"]) + pnl_usd)
                    update_bot_balance(int(bot["id"]), new_bal)
                if log_bot_id > 0:
                    add_bot_log(
                        log_bot_id,
                        f"CLOSE_{close_reason}",
                        f"{shadow_prefix}Đóng lệnh {side} {trade['symbol']} @ {exit_price} ({close_reason}) | PnL: {pnl_usd:+.2f}$",
                    )

    async def _evaluate_candidate(
        self, symbol: str, timeframe: str, strategy_mode: str = "HYBRID_NEWS"
    ) -> Optional[Dict[str, Any]]:
        """
        Evaluate a single market according to the bot's strategy_mode:
        - HYBRID_NEWS: 70% News/AI Consensus + 30% Technical confirmation + Direct News Guard
        - MOMENTUM_BREAKOUT: Donchian(20) + ADX(14)>=22 + Candle Body + Volume Spike + 1H MTF; AI acts as Veto only
        """
        ai_snap = await ai_analyst.analyze_symbol(symbol, force=False)
        ai_score = float(ai_snap.get("score", 0.0))
        sources = ai_snap.get("source_breakdown", [])
        all_sources = [s["source"] for s in sources]
        # Fair attribution: credit/penalize ONLY sources that actually agreed with the trade direction
        if ai_score > 0:
            aligned_sources = [s["source"] for s in sources if float(s.get("score", 0)) >= 10]
        elif ai_score < 0:
            aligned_sources = [s["source"] for s in sources if float(s.get("score", 0)) <= -10]
        else:
            aligned_sources = []
        sources_used = aligned_sources if aligned_sources else all_sources

        # Count directional sources (exclude neutral sources with no clear directional signal)
        bull_src = sum(1 for s in sources if float(s.get("score", 0)) >= 10)
        bear_src = sum(1 for s in sources if float(s.get("score", 0)) <= -10)
        active_src = bull_src + bear_src
        bull_pct = int(ai_snap.get("bullish_pct", 33))
        bear_pct = int(ai_snap.get("bearish_pct", 33))

        # News consensus label showing directional sources clearly
        if ai_score > 0:
            consensus_label = (
                f"{bull_src}/{active_src} nguồn (có ttin) tăng ({bull_pct}% Mua)"
                if active_src
                else f"{bull_pct}% Mua"
            )
        elif ai_score < 0:
            consensus_label = (
                f"{bear_src}/{active_src} nguồn (có ttin) giảm ({bear_pct}% Bán)"
                if active_src
                else f"{bear_pct}% Bán"
            )
        else:
            consensus_label = "Trung lập"

        candles = await market_service.get_candles(symbol, timeframe, limit=120)
        ta = _compute_ta_signal(candles, timeframe=timeframe)
        if not ta["ok"]:
            return None

        ta_score = float(ta["ta_score"])
        macd_accel = int(ta.get("macd_accel_dir", 0))

        # 1H Multi-Timeframe Context Filter (EMA20 vs EMA50 on completed aligned 1h candles)
        h1_trend = 0  # +1 bull, -1 bear, 0 neutral
        try:
            candles_1h = _filter_aligned_candles(
                await market_service.get_candles(symbol, "1h", limit=60), "1h"
            )
            if len(candles_1h) >= 31:
                s1h = pd.Series([float(c["close"]) for c in candles_1h[:-1]])
                e20_1h = float(s1h.ewm(span=20, adjust=False).mean().iloc[-1])
                e50_1h = float(s1h.ewm(span=50, adjust=False).mean().iloc[-1])
                c_1h = float(s1h.iloc[-1])
                if c_1h > e20_1h > e50_1h:
                    h1_trend = 1
                elif c_1h < e20_1h < e50_1h:
                    h1_trend = -1
        except Exception:
            pass

        if strategy_mode == "MOMENTUM_BREAKOUT":
            b_dir = int(ta.get("breakout_dir", 0))
            adx_val = float(ta.get("adx", 0.0))
            vol_r = float(ta.get("vol_ratio", 0.0))
            body_r = float(ta.get("body_ratio", 0.0))

            # Breakout entry: strong price breakout + ADX>=22 + TA alignment + Elder Impulse + 1H not strongly opposing + AI Veto only
            h1_ok = (b_dir == 1 and h1_trend != -1) or (b_dir == -1 and h1_trend != 1)
            ta_ok = (b_dir == 1 and ta_score >= 50.0 and macd_accel != -1) or (
                b_dir == -1 and ta_score <= -50.0 and macd_accel != 1
            )
            ai_veto_ok = (b_dir == 1 and ai_score > -25.0) or (b_dir == -1 and ai_score < 25.0)
            news_clear = bool(b_dir != 0 and h1_ok and ta_ok and ai_veto_ok)

            if b_dir != 0:
                h1_bonus = 10.0 if h1_trend == b_dir else 0.0
                mag = min(100.0, 0.70 * abs(ta_score) + 0.30 * min(adx_val * 2.0, 100.0) + h1_bonus)
                final_score = round(b_dir * mag, 1)
                vol_txt = f", Vol {vol_r:.1f}x" if vol_r > 0 else ""
                ta["summary"] = (
                    f"[Breakout {'Tăng' if b_dir > 0 else 'Giảm'}] Donchian20, ADX {adx_val:.1f}, "
                    f"Thân {body_r:.2f}×ATR{vol_txt}, {ta['summary']}"
                )
                consensus_label = f"Breakout {'MUA' if b_dir > 0 else 'BÁN'} (ADX {adx_val:.0f} | AI {ai_score:+.0f})"
            else:
                final_score = round(0.5 * ta_score, 1)
                ta["summary"] = f"[Chờ Breakout] ADX {adx_val:.1f}, {ta['summary']}"

            return {
                "symbol": symbol,
                "strategy_mode": strategy_mode,
                "ai_score": ai_score,
                "ta_score": ta_score,
                "final_score": final_score,
                "news_clear": news_clear,
                "stance": ai_snap.get("stance", "NEUTRAL"),
                "confidence": int(ai_snap.get("confidence", 50)),
                "bullish_pct": bull_pct,
                "bearish_pct": bear_pct,
                "consensus_label": consensus_label,
                "sources_used": sources_used,
                "summary_vi": ai_snap.get("summary_vi", ""),
                "ta": ta,
            }

        # --- Default: HYBRID_NEWS (70% News/AI + 30% TA + 1H MTF + Direct News Guard) ---
        raw_final = 0.70 * ai_score + 0.30 * ta_score
        h1_note = ""
        if h1_trend == 1:
            if ai_score > 0:
                raw_final += 10.0
                h1_note = ", Thuận 1H (+10)"
            elif ai_score < 0:
                raw_final += 15.0  # penalize SELL against 1H uptrend
                h1_note = ", Ngược 1H (-15)"
        elif h1_trend == -1:
            if ai_score < 0:
                raw_final -= 10.0
                h1_note = ", Thuận 1H (-10)"
            elif ai_score > 0:
                raw_final -= 15.0  # penalize BUY against 1H downtrend
                h1_note = ", Ngược 1H (-15)"

        final_score = round(max(-100.0, min(100.0, raw_final)), 1)
        if h1_note:
            ta["summary"] = f"{ta['summary']}{h1_note}"

        # Elder Impulse MACD Guard: forbid BUY when MACD is accelerating down (-1),
        # and forbid SELL when MACD is accelerating up (+1) — historically 0W/7L (-$36.93)!
        elder_ok = (ai_score > 0 and macd_accel != -1) or (ai_score < 0 and macd_accel != 1)

        # Anti-Chasing RSI Guard: forbid buying overbought (RSI > 72) or selling oversold (RSI < 30)
        rsi_val = float(ta.get("rsi", 50.0))
        rsi_not_chasing = (ai_score > 0 and rsi_val <= 72.0) or (ai_score < 0 and rsi_val >= 30.0)

        # Binance Futures Funding Rate Guard for Crypto (prevent Long/Short Squeeze chasing)
        funding_ok = True
        if symbol in CRYPTO_SYMBOLS:
            fr = await self._get_crypto_funding_rate(symbol)
            if fr is not None:
                ta["summary"] = f"{ta['summary']}, Funding {fr*100:+.3f}%"
                if ai_score > 0 and fr >= FUNDING_EXTREME_THRESHOLD:
                    funding_ok = False
                elif ai_score < 0 and fr <= -FUNDING_EXTREME_THRESHOLD:
                    funding_ok = False

        # Direct News Guard: require at least 1 recent article directly mentioning this symbol
        recent_sym_articles = await news_service.get_news(symbol=symbol, limit=15)
        cutoff_24h = int(time.time()) - 24 * 3600
        direct_news_count = sum(
            1
            for a in recent_sym_articles
            if symbol in (a.get("symbols") or []) and int(a.get("published_at") or 0) >= cutoff_24h
        )
        has_direct_news = direct_news_count >= 1

        # AI-TA Alignment Gate + Elder Impulse + Anti-Chasing RSI + Funding Guard + Direct News Guard
        news_clear = (
            has_direct_news
            and elder_ok
            and rsi_not_chasing
            and funding_ok
            and (
                (ai_score >= 15.0 and ta_score >= 0.0)
                or (ai_score <= -15.0 and ta_score <= 0.0)
            )
        )

        return {
            "symbol": symbol,
            "strategy_mode": strategy_mode,
            "ai_score": ai_score,
            "ta_score": ta_score,
            "final_score": final_score,
            "news_clear": news_clear,
            "stance": ai_snap.get("stance", "NEUTRAL"),
            "confidence": int(ai_snap.get("confidence", 50)),
            "bullish_pct": bull_pct,
            "bearish_pct": bear_pct,
            "consensus_label": consensus_label,
            "sources_used": sources_used,
            "summary_vi": ai_snap.get("summary_vi", ""),
            "ta": ta,
        }

    async def get_market_opportunities(self, timeframe: str = "15m") -> List[Dict[str, Any]]:
        """Rank all Top 10 markets by news consensus strength."""
        ranked: List[Dict[str, Any]] = []
        for cfg in TOP_SYMBOLS:
            try:
                ai_snap = await ai_analyst.analyze_symbol(cfg.symbol, force=False)
                ai_score = float(ai_snap.get("score", 0.0))
                sources = ai_snap.get("source_breakdown", [])
                bull_src = sum(1 for s in sources if float(s.get("score", 0)) >= 10)
                bear_src = sum(1 for s in sources if float(s.get("score", 0)) <= -10)
                active_src = bull_src + bear_src
                ranked.append(
                    {
                        "symbol": cfg.symbol,
                        "name": cfg.name,
                        "category": cfg.category,
                        "ai_score": ai_score,
                        "stance": ai_snap.get("stance", "NEUTRAL"),
                        "confidence": int(ai_snap.get("confidence", 50)),
                        "bullish_pct": int(ai_snap.get("bullish_pct", 33)),
                        "bearish_pct": int(ai_snap.get("bearish_pct", 33)),
                        "sources_agree": (
                            f"{bull_src}/{active_src} nguồn (có ttin) tăng"
                            if ai_score > 0 and active_src
                            else (
                                f"{bear_src}/{active_src} nguồn (có ttin) giảm"
                                if ai_score < 0 and active_src
                                else "Trung lập"
                            )
                        ),
                        "used_gemini": bool(ai_snap.get("used_gemini")),
                        "summary_vi": ai_snap.get("summary_vi", ""),
                        "key_drivers": ai_snap.get("key_drivers", [])[:3],
                    }
                )
            except Exception as exc:
                print(f"[Scanner] Error evaluating {cfg.symbol}: {exc}")
        ranked.sort(key=lambda x: abs(x["ai_score"]), reverse=True)
        return ranked

    async def scan_bot(self, bot_id: int, ignore_schedule: bool = False) -> Dict[str, Any]:
        bot = get_bot(bot_id)
        if not bot:
            raise ValueError(f"Không tìm thấy Bot #{bot_id}")

        configured_symbol = bot["symbol"]
        vn_hour = _current_vn_hour()
        in_session = _is_in_session(bot, vn_hour)

        if not ignore_schedule and not in_session:
            msg = f"Ngoài khung giờ ({bot['start_hour']:02d}:00–{bot['end_hour']:02d}:00 VN, hiện tại {vn_hour:02d}:xx)"
            update_bot_scan_meta(bot_id, msg)
            return {"bot_id": bot_id, "action": "SKIP_OUT_OF_HOURS", "message": msg}

        # Check existing open position for this bot
        existing_open = list_trades(status="OPEN", bot_id=bot_id, limit=5)
        if existing_open:
            msg = f"Đang giữ 1 lệnh {existing_open[0]['side']} {existing_open[0]['symbol']} — chờ chạm SL/TP."
            update_bot_scan_meta(bot_id, msg)
            return {"bot_id": bot_id, "action": "HOLD_OPEN", "message": msg}

        # Check balance & daily max loss guard
        balance = float(bot["balance"])
        if balance < 1.0:
            msg = "Số dư quỹ ảo quá thấp (< $1.00). Cần Reset quỹ để tiếp tục."
            update_bot_scan_meta(bot_id, msg)
            return {"bot_id": bot_id, "action": "SKIP_LOW_BALANCE", "message": msg}

        daily_pnl = self._calc_daily_closed_pnl(bot_id)
        max_loss_usd = float(bot["initial_balance"]) * (float(bot["daily_max_loss_pct"]) / 100.0)
        if daily_pnl <= -max_loss_usd:
            msg = f"Chạm giới hạn lỗ ngày ({daily_pnl:.2f}$ / -{max_loss_usd:.2f}$). Bot tạm nghỉ đến ngày mai."
            update_bot_scan_meta(bot_id, msg)
            add_bot_log(bot_id, "SKIP_DAILY_LIMIT", msg)
            return {"bot_id": bot_id, "action": "SKIP_DAILY_LIMIT", "message": msg}

        # News Guard check
        imminent_news = await self._has_imminent_high_news()
        if imminent_news:
            msg = f"News Guard kích hoạt — tạm tránh vào lệnh sát tin đỏ: {imminent_news}"
            update_bot_scan_meta(bot_id, msg)
            add_bot_log(bot_id, "SKIP_NEWS_GUARD", msg)
            return {"bot_id": bot_id, "action": "SKIP_NEWS_GUARD", "message": msg}

        # Determine candidate markets: AUTO scans all Top 10, otherwise fixed symbol
        all_open = list_trades(status="OPEN", limit=50)
        open_count_by_sym: Dict[str, int] = defaultdict(int)
        for ot in all_open:
            open_count_by_sym[ot["symbol"]] += 1

        if configured_symbol == "AUTO":
            symbols_to_scan = [
                c.symbol
                for c in TOP_SYMBOLS
                if c.symbol not in AUTO_EXCLUDED_SYMBOLS
                and open_count_by_sym[c.symbol] < MAX_BOTS_PER_SYMBOL
                and mt5_broker.is_market_open(c.symbol)
            ]
        else:
            symbols_to_scan = [configured_symbol] if mt5_broker.is_market_open(configured_symbol) else []

        if not symbols_to_scan:
            msg = "Thị trường đang đóng cửa (cuối tuần) hoặc đã đủ giới hạn lệnh mở."
            update_bot_scan_meta(bot_id, msg)
            return {"bot_id": bot_id, "action": "SKIP_MARKET_CLOSED", "message": msg}

        bot_strategy_mode = str(bot.get("strategy_mode") or "HYBRID_NEWS")
        candidates: List[Dict[str, Any]] = []
        for sym in symbols_to_scan:
            try:
                cand = await self._evaluate_candidate(sym, bot["timeframe"], strategy_mode=bot_strategy_mode)
                if cand:
                    candidates.append(cand)
            except Exception as exc:
                print(f"[BotEngine] Scan candidate {sym} failed: {exc}")

        if not candidates:
            msg = "Không có dữ liệu thị trường khả dụng để quét."
            update_bot_scan_meta(bot_id, msg)
            return {"bot_id": bot_id, "action": "SKIP_NO_DATA", "message": msg}

        candidates.sort(key=lambda c: abs(c["final_score"]), reverse=True)
        qualifying = [
            c for c in candidates if c["news_clear"] and abs(c["final_score"]) >= ENTRY_SCORE_THRESHOLD
        ]

        if not qualifying:
            top = candidates[0]
            msg = (
                f"Đã quét {len(symbols_to_scan)} mã — mạnh nhất {top['symbol']} "
                f"(Tổng {top['final_score']:+.1f} | AI/Tin {top['ai_score']:+.1f} [{top['consensus_label']}] | TA {top['ta_score']:+.1f}) "
                f"nhưng chưa đủ ngưỡng đồng thuận (±{ENTRY_SCORE_THRESHOLD:.0f})."
            )
            update_bot_scan_meta(bot_id, msg)
            return {
                "bot_id": bot_id,
                "action": "HOLD",
                "symbol": top["symbol"],
                "ta_score": top["ta_score"],
                "ai_score": top["ai_score"],
                "final_score": top["final_score"],
                "message": msg,
            }

        # Pre-Trade Exact Risk Gate + Spread Guard + Portfolio Heat Cap (auto-fallback to #2, #3...)
        is_mt5_demo = mt5_broker.get_execution_mode() == "MT5_DEMO"
        mt5_st = mt5_broker.get_status() if is_mt5_demo else {}
        if is_mt5_demo and mt5_st.get("connected") and float(mt5_st.get("equity", 0)) > 0:
            total_account_equity = float(mt5_st["equity"])
        else:
            total_account_equity = sum(float(b["balance"]) for b in list_bots()) or 100.0

        max_single_risk_usd = round(total_account_equity * (MAX_SINGLE_TRADE_RISK_PCT / 100.0), 2)
        max_heat_usd = round(total_account_equity * (MAX_PORTFOLIO_HEAT_PCT / 100.0), 2)
        # Trades already moved to breakeven/locked profit or SHADOW trades carry $0 real MT5 risk
        open_heat_usd = round(
            sum(
                float(t.get("risk_usd", 0.0))
                for t in all_open
                if not t.get("breakeven_moved") and not t.get("is_shadow")
            ),
            2,
        )
        open_usd_counts: Dict[str, int] = {"USD_LONG": 0, "USD_SHORT": 0}
        for ot in all_open:
            usd_dir = _usd_exposure_direction(ot["symbol"], ot["side"])
            if usd_dir:
                open_usd_counts[usd_dir] += 1
        target_risk_usd = round(balance * (float(bot["risk_pct"]) / 100.0), 4)

        selected_plan: Optional[Dict[str, Any]] = None
        skipped_notes: List[str] = []

        for cand in qualifying:
            c_sym = cand["symbol"]
            c_cfg = SYMBOL_MAP[c_sym]
            c_ta = cand["ta"]
            c_side = "BUY" if cand["final_score"] > 0 else "SELL"

            # SL Cooldown Guard: prevent machine-gun re-entry on a symbol that just hit SL
            cool_min = self._get_symbol_sl_cooldown_remaining_min(c_sym)
            if cool_min > 0:
                skipped_notes.append(
                    f"{c_sym} đang tạm nghỉ {cool_min}p sau lệnh cắt lỗ (SL Cooldown 60p)"
                )
                continue

            # USD Correlation Guard: prevent stacking >2 open trades betting the same USD direction
            c_usd_dir = _usd_exposure_direction(c_sym, c_side)
            if c_usd_dir and open_usd_counts.get(c_usd_dir, 0) >= MAX_SAME_USD_DIRECTION:
                skipped_notes.append(
                    f"{c_sym} bỏ qua do đã có {open_usd_counts[c_usd_dir]} lệnh mở cùng chiều {c_usd_dir}"
                )
                continue

            # Anchor SL/TP strictly to LIVE Exness MT5 tick price (prevents Yahoo futures/cash vs MT5 CFD price gap!)
            c_entry = float(c_ta["price"])
            if is_mt5_demo:
                live_tick = mt5_broker.get_live_tick(c_sym)
                if not live_tick:
                    skipped_notes.append(f"{c_sym}: không lấy được giá live MT5")
                    continue
                live_p = float(live_tick["ask"]) if c_side == "BUY" else float(live_tick["bid"])
                if live_p > 0:
                    c_entry = live_p

            c_atr = float(c_ta["atr"])
            # Asset-class calibrated SL/TP:
            # - Forex: pure 1.5×ATR SL & 2.2×ATR TP (NO 0.25% floor, which caused 65-70% TIME_STOP!)
            # - Commodities/Crypto/Indices: max(1.5×ATR, 0.25% price) SL & 1.67×SL TP
            if c_sym in FOREX_SYMBOLS:
                c_sl_dist = max(c_atr * 1.5, c_entry * 0.0005)
                c_tp_dist = c_sl_dist * (2.2 / 1.5)
            else:
                c_sl_dist = max(c_atr * 1.5, c_entry * 0.0025)
                c_tp_dist = c_sl_dist * RR_RATIO
            if c_side == "BUY":
                c_sl = round(c_entry - c_sl_dist, c_cfg.decimals)
                c_tp = round(c_entry + c_tp_dist, c_cfg.decimals)
            else:
                c_sl = round(c_entry + c_sl_dist, c_cfg.decimals)
                c_tp = round(c_entry - c_tp_dist, c_cfg.decimals)

            c_spread = _estimate_spread(c_sym, c_entry)
            c_risk_usd = target_risk_usd
            c_volume_override: Optional[float] = None

            if is_mt5_demo:
                est = mt5_broker.estimate_order_risk(
                    symbol=c_sym,
                    side=c_side,
                    sl_price=c_sl,
                    tp_price=c_tp,
                    target_risk_usd=target_risk_usd,
                )
                if not est.get("ok"):
                    skipped_notes.append(f"{c_sym}: {est.get('error')}")
                    continue
                live_spread = float(est["live_spread"])
                est_sl_dist = max(float(est["sl_dist"]), 1e-6)
                actual_risk = float(est["actual_risk_usd"])

                # Hard sanity rail: reject if live MT5 SL distance collapsed (< 80% of intended SL)
                if est_sl_dist < 0.80 * c_sl_dist:
                    skipped_notes.append(
                        f"{c_sym} bỏ qua do lệch giá đột biến khiến khoảng SL co hẹp ({est_sl_dist:.{c_cfg.decimals}f} < 80% chuẩn)"
                    )
                    continue

                if live_spread > MAX_SPREAD_TO_SL_RATIO * est_sl_dist:
                    skipped_notes.append(
                        f"{c_sym} bỏ qua do Spread giãn lớn ({live_spread:.{c_cfg.decimals}f} > 25% SL)"
                    )
                    continue
                if actual_risk > max_single_risk_usd:
                    skipped_notes.append(
                        f"{c_sym} bỏ qua do min_vol ({est['volume']} lot) rủi ro ${actual_risk:.2f} > trần ${max_single_risk_usd:.2f} ({MAX_SINGLE_TRADE_RISK_PCT:.0f}% quỹ)"
                    )
                    continue
                if open_heat_usd + actual_risk > max_heat_usd:
                    skipped_notes.append(
                        f"{c_sym} tạm hoãn do tổng rủi ro đang mở ${open_heat_usd + actual_risk:.2f} > trần ${max_heat_usd:.2f} ({MAX_PORTFOLIO_HEAT_PCT:.0f}% quỹ)"
                    )
                    continue

                c_spread = live_spread
                c_risk_usd = actual_risk
                c_volume_override = float(est["volume"])

            selected_plan = {
                "cand": cand,
                "symbol": c_sym,
                "cfg": c_cfg,
                "ta": c_ta,
                "side": c_side,
                "entry_price": c_entry,
                "atr": c_atr,
                "sl_dist": c_sl_dist,
                "sl_price": c_sl,
                "tp_price": c_tp,
                "spread": c_spread,
                "risk_usd": c_risk_usd,
                "volume_override": c_volume_override,
            }
            break

        if not selected_plan:
            msg = "Cổng quản trị rủi ro chặn mở lệnh: " + " | ".join(skipped_notes[:3])
            update_bot_scan_meta(bot_id, msg)
            add_bot_log(bot_id, "SKIP_RISK_GATE", msg)
            return {"bot_id": bot_id, "action": "SKIP_RISK_GATE", "message": msg}

        best = selected_plan["cand"]
        symbol = selected_plan["symbol"]
        cfg = selected_plan["cfg"]
        ta = selected_plan["ta"]
        ta_score = best["ta_score"]
        ai_score = best["ai_score"]
        final_score = best["final_score"]
        sources_used = best["sources_used"]
        side = selected_plan["side"]
        entry_price = selected_plan["entry_price"]
        spread = selected_plan["spread"]
        atr = selected_plan["atr"]
        sl_dist = selected_plan["sl_dist"]
        sl_price = selected_plan["sl_price"]
        tp_price = selected_plan["tp_price"]
        risk_usd = selected_plan["risk_usd"]
        volume_override = selected_plan["volume_override"]

        if bot["account_mode"] == "STANDARD":
            position_size = round(max(risk_usd / max(sl_dist, 1e-6), 0.01), 6)
        else:
            position_size = round(risk_usd / max(sl_dist, 1e-6), 6)

        spread_cost = round(spread * position_size, 4)
        fallback_note = (
            f" (Đã tự động bỏ qua mã rủi ro cao: {'; '.join(skipped_notes[:2])})"
            if skipped_notes
            else ""
        )
        mode_tag = "[Momentum Breakout]" if bot_strategy_mode == "MOMENTUM_BREAKOUT" else "[Hybrid AI+TA]"
        reason_summary = (
            f"{mode_tag} Chọn {symbol} (tối ưu trong {len(symbols_to_scan)} mã, {best['consensus_label']}) → "
            f"Điểm tổng {final_score:+.1f} (Tin tức/AI: {ai_score:+.1f} | Kỹ thuật: {ta_score:+.1f} — {ta['summary']}). "
            f"SL = 1.5×ATR ({sl_price}), TP = 2.5×ATR ({tp_price}), R:R = 1:{RR_RATIO}, rủi ro thực tế ≈ ${risk_usd:.2f}.{fallback_note}"
        )

        # Capture exact news articles & URLs as pre-trade audit evidence
        recent_articles = await news_service.get_news(symbol=symbol, limit=5)
        news_evidence = [
            {
                "title": a["title"],
                "source": a["source"],
                "url": a["url"],
                "published_at": a["published_at"],
                "sentiment_score": a.get("sentiment_score", 0.0),
                "sentiment_label": a.get("sentiment_label", "NEUTRAL"),
            }
            for a in recent_articles
        ]

        # In MT5_DEMO mode, require real execution on Exness MT5 Demo unless bot is in SHADOW mode
        is_shadow_bot = bool(bot.get("shadow_mode"))
        mt5_ticket = 0
        mt5_note = " [SHADOW - Chạy nháp]" if is_shadow_bot else ""
        if is_mt5_demo and not is_shadow_bot:
            mt5_res = mt5_broker.place_order(
                bot_id=bot_id,
                symbol=symbol,
                side=side,
                sl_price=sl_price,
                tp_price=tp_price,
                risk_usd=risk_usd,
                volume_override=volume_override,
            )
            if not mt5_res.get("ok"):
                err_msg = f"Exness MT5 không khớp lệnh {side} {symbol}: {mt5_res.get('error')}"
                update_bot_scan_meta(bot_id, err_msg)
                add_bot_log(bot_id, "MT5_REJECTED", err_msg)
                upsert_bot_heartbeat(bot_id, int(time.time() // 3600) * 3600, "ERROR", err_msg)
                return {"bot_id": bot_id, "action": "MT5_REJECTED", "message": err_msg}
            mt5_ticket = int(mt5_res["ticket"])
            entry_price = float(mt5_res["price"])
            position_size = float(mt5_res["volume"])
            mt5_note = f" [Exness #{mt5_ticket} | {position_size} lot]"

        trade = insert_trade(
            {
                "bot_id": bot_id,
                "symbol": symbol,
                "side": side,
                "entry_price": round(entry_price, cfg.decimals),
                "sl_price": sl_price,
                "tp_price": tp_price,
                "position_size": position_size,
                "risk_usd": risk_usd,
                "spread_cost": spread_cost,
                "ta_score": ta_score,
                "ai_score": ai_score,
                "final_score": final_score,
                "reason_summary": reason_summary + mt5_note,
                "sources_used": sources_used,
                "news_evidence": news_evidence,
                "mt5_ticket": mt5_ticket,
                "strategy_mode": bot_strategy_mode,
                "is_shadow": is_shadow_bot,
                "opened_at": int(time.time()),
            }
        )

        log_msg = (
            f"Chọn {symbol} (từ {len(symbols_to_scan)} mã) → Mở {side} @ {round(entry_price, cfg.decimals)} | "
            f"SL: {sl_price} | TP: {tp_price} | {best['consensus_label']}{mt5_note}"
        )
        update_bot_scan_meta(bot_id, log_msg)
        add_bot_log(bot_id, f"OPEN_{side}", log_msg)

        return {
            "bot_id": bot_id,
            "action": f"OPEN_{side}",
            "trade": trade,
            "ta_score": ta_score,
            "ai_score": ai_score,
            "final_score": final_score,
            "message": log_msg,
        }

    async def scan_all_bots(self) -> None:
        """Scan enabled bots & record hourly heartbeats (called every 15s)."""
        bots = list_bots()
        now = time.time()
        hour_ts = int(now // 3600) * 3600
        vn_hour = _current_vn_hour()
        mt5_ok = mt5_broker.ensure_connected() if mt5_broker.get_execution_mode() == "MT5_DEMO" else True

        for b in bots:
            if not b["enabled"]:
                continue
            bid = int(b["id"])
            if _is_in_session(b, vn_hour):
                if mt5_ok:
                    upsert_bot_heartbeat(bid, hour_ts, "OK", "Hoạt động bình thường")
                else:
                    upsert_bot_heartbeat(bid, hour_ts, "ERROR", "Mất kết nối Exness MT5 / Nghẽn mạng")

            # Scan each enabled bot at most once per 60 seconds
            if now - int(b.get("last_scan_at") or 0) < 60:
                continue
            try:
                await self.scan_bot(bid, ignore_schedule=False)
            except Exception as exc:
                upsert_bot_heartbeat(bid, hour_ts, "ERROR", f"Lỗi quét: {exc}")
                print(f"[BotEngine] Error scanning bot #{bid}: {exc}")

        # Background Shadow Lab: test up to 5 markets concurrently (0 extra Gemini calls)
        if now - self._last_shadow_lab_scan >= 120:
            self._last_shadow_lab_scan = now
            try:
                await self.run_shadow_lab()
            except Exception as exc:
                print(f"[ShadowLab] Error: {exc}")

    async def run_shadow_lab(self) -> None:
        """
        Independent Shadow Lab (bot_id=0, is_shadow=True):
        Reuses cached Gemini + TA signals (0 extra Gemini requests) to open up to 5 concurrent
        multi-market Shadow trades, rapidly collecting per-market source accuracy data with $0 real risk.
        """
        if await self._has_imminent_high_news():
            return

        all_open = list_trades(status="OPEN", limit=60)
        lab_open = [t for t in all_open if int(t.get("bot_id", -1)) == 0]
        slots_left = SHADOW_LAB_MAX_CONCURRENT - len(lab_open)
        if slots_left <= 0:
            return

        open_lab_syms = {t["symbol"] for t in lab_open}
        symbols_to_check = [
            c.symbol
            for c in TOP_SYMBOLS
            if c.symbol not in AUTO_EXCLUDED_SYMBOLS
            and c.symbol not in open_lab_syms
            and mt5_broker.is_market_open(c.symbol)
        ]
        if not symbols_to_check:
            return

        qualifying: List[Dict[str, Any]] = []
        for sym in symbols_to_check:
            try:
                cand = await self._evaluate_candidate(sym, "15m", strategy_mode="HYBRID_NEWS")
                if cand and cand["news_clear"] and abs(cand["final_score"]) >= ENTRY_SCORE_THRESHOLD:
                    qualifying.append(cand)
            except Exception:
                continue

        qualifying.sort(key=lambda c: abs(c["final_score"]), reverse=True)
        opened = 0
        for cand in qualifying:
            if opened >= slots_left:
                break
            c_sym = cand["symbol"]
            if self._get_symbol_sl_cooldown_remaining_min(c_sym) > 0:
                continue

            c_cfg = SYMBOL_MAP[c_sym]
            c_ta = cand["ta"]
            c_side = "BUY" if cand["final_score"] > 0 else "SELL"

            c_entry = float(c_ta["price"])
            live_tick = mt5_broker.get_live_tick(c_sym)
            if live_tick:
                lp = float(live_tick["ask"]) if c_side == "BUY" else float(live_tick["bid"])
                if lp > 0:
                    c_entry = lp

            c_atr = float(c_ta["atr"])
            # Asset-class calibrated SL/TP:
            # - Forex: pure 1.5×ATR SL & 2.2×ATR TP (NO 0.25% floor, which caused 65-70% TIME_STOP!)
            # - Commodities/Crypto/Indices: max(1.5×ATR, 0.25% price) SL & 1.67×SL TP
            if c_sym in FOREX_SYMBOLS:
                c_sl_dist = max(c_atr * 1.5, c_entry * 0.0005)
                c_tp_dist = c_sl_dist * (2.2 / 1.5)
            else:
                c_sl_dist = max(c_atr * 1.5, c_entry * 0.0025)
                c_tp_dist = c_sl_dist * RR_RATIO
            if c_side == "BUY":
                c_sl = round(c_entry - c_sl_dist, c_cfg.decimals)
                c_tp = round(c_entry + c_tp_dist, c_cfg.decimals)
            else:
                c_sl = round(c_entry + c_sl_dist, c_cfg.decimals)
                c_tp = round(c_entry - c_tp_dist, c_cfg.decimals)

            c_spread = _estimate_spread(c_sym, c_entry)
            if live_tick:
                live_sp = max(0.0, float(live_tick["ask"]) - float(live_tick["bid"]))
                if live_sp > MAX_SPREAD_TO_SL_RATIO * c_sl_dist:
                    continue
                if live_sp > 0:
                    c_spread = live_sp

            position_size = round(SHADOW_LAB_RISK_USD / max(c_sl_dist, 1e-6), 6)
            spread_cost = round(c_spread * position_size, 4)

            recent_articles = await news_service.get_news(symbol=c_sym, limit=5)
            news_evidence = [
                {
                    "title": a["title"],
                    "source": a["source"],
                    "url": a["url"],
                    "published_at": a["published_at"],
                    "sentiment_score": a.get("sentiment_score", 0.0),
                    "sentiment_label": a.get("sentiment_label", "NEUTRAL"),
                }
                for a in recent_articles
            ]

            reason_summary = (
                f"[Hybrid AI+TA] Chọn {c_sym} (Shadow Lab đa thị trường, {cand['consensus_label']}) → "
                f"Điểm tổng {cand['final_score']:+.1f} (Tin tức/AI: {cand['ai_score']:+.1f} | Kỹ thuật: {cand['ta_score']:+.1f} — {c_ta['summary']}). "
                f"SL = 1.5×ATR ({c_sl}), TP = 2.5×ATR ({c_tp}), R:R = 1:{RR_RATIO}, rủi ro giả lập ≈ ${SHADOW_LAB_RISK_USD:.2f}. [SHADOW - Shadow Lab]"
            )

            insert_trade(
                {
                    "bot_id": 0,
                    "symbol": c_sym,
                    "side": c_side,
                    "entry_price": round(c_entry, c_cfg.decimals),
                    "sl_price": c_sl,
                    "tp_price": c_tp,
                    "position_size": position_size,
                    "risk_usd": SHADOW_LAB_RISK_USD,
                    "spread_cost": spread_cost,
                    "ta_score": cand["ta_score"],
                    "ai_score": cand["ai_score"],
                    "final_score": cand["final_score"],
                    "reason_summary": reason_summary,
                    "sources_used": cand["sources_used"],
                    "news_evidence": news_evidence,
                    "mt5_ticket": 0,
                    "strategy_mode": "HYBRID_NEWS",
                    "is_shadow": True,
                    "opened_at": int(time.time()),
                }
            )
            opened += 1

    async def tick(self) -> None:
        """Legacy combined tick (evaluates open trades + scans bots)."""
        await self.evaluate_open_trades()
        await self.scan_all_bots()

    def get_bot_uptime(self, bot_id: int, lookback_hours: int = 24) -> Dict[str, Any]:
        """
        Return hourly health slots for the bot's scheduled session over the last `lookback_hours`.
        Detects: OK (green), ERROR (red - network/MT5 error), OFFLINE (red - laptop off/sleep/backend down).
        """
        bot = get_bot(bot_id)
        if not bot:
            raise ValueError(f"Không tìm thấy Bot #{bot_id}")

        now = int(time.time())
        cur_hour_ts = (now // 3600) * 3600
        start_ts = cur_hour_ts - (lookback_hours - 1) * 3600

        hbs = {int(h["hour_ts"]): h for h in query_bot_heartbeats(bot_id, start_ts)}
        logs = list_bot_logs(bot_id=bot_id, limit=150)
        logs_by_hour: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
        for lg in logs:
            lts = int(lg.get("timestamp") or 0)
            if lts >= start_ts:
                logs_by_hour[(lts // 3600) * 3600].append(lg)

        session_hours = set(hours_in_slot(int(bot["start_hour"]), int(bot["end_hour"])))
        slots: List[Dict[str, Any]] = []

        for h_ts in range(start_ts, cur_hour_ts + 1, 3600):
            dt_vn = datetime.fromtimestamp(h_ts, VN_TZ)
            if dt_vn.hour not in session_hours:
                continue
            next_h = (dt_vn.hour + 1) % 24
            label = f"{dt_vn.hour:02d}–{next_h:02d}h"
            date_str = f"{dt_vn.day}/{dt_vn.month}/{dt_vn.year}"

            hb = hbs.get(h_ts)
            h_logs = logs_by_hour.get(h_ts, [])
            err_log = next(
                (l for l in h_logs if l.get("action") in ("MT5_REJECTED", "ERROR")),
                None,
            )

            if hb:
                status = hb["status"]
                note = hb.get("note") or ("Hoạt động bình thường" if status == "OK" else "Lỗi kết nối")
            elif err_log:
                status = "ERROR"
                note = err_log.get("message") or "Lỗi mạng / MT5"
            elif h_logs:
                status = "OK"
                note = h_logs[0].get("message") or "Hoạt động bình thường"
            else:
                status = "OFFLINE"
                note = "Mất tín hiệu — Laptop tắt / Sleep hoặc nghẽn mạng trong khung giờ này"

            slots.append(
                {
                    "hour_ts": h_ts,
                    "label": label,
                    "date": date_str,
                    "status": status,
                    "note": note,
                    "is_current": h_ts == cur_hour_ts,
                }
            )

        return {
            "bot_id": bot_id,
            "session": f"{int(bot['start_hour']):02d}:00–{int(bot['end_hour']):02d}:00 VN",
            "slots": slots,
        }

    async def get_dashboard_overview(self) -> Dict[str, Any]:
        bots = list_bots()
        open_trades = list_trades(status="OPEN", limit=50)
        closed_trades = list_trades(status="CLOSED", limit=1000)
        vn_hour = _current_vn_hour()

        # Enrich open trades with real Exness MT5 profit when available
        mt5_st = mt5_broker.get_status()
        mt5_open_map = {
            int(p["ticket"]): p for p in mt5_broker.get_open_positions()
        } if mt5_st.get("connected") else {}

        open_by_bot: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
        real_open: List[Dict[str, Any]] = []
        shadow_open: List[Dict[str, Any]] = []
        for t in open_trades:
            ticket = int(t.get("mt5_ticket") or 0)
            mt5_pos = mt5_open_map.get(ticket) if ticket > 0 else None
            if mt5_pos:
                flt_usd = round(float(mt5_pos["profit"]), 2)
                risk_usd = max(float(t.get("risk_usd", 0.5)), 0.01)
                t["current_price"] = float(mt5_pos["price_current"])
                t["floating_pnl_usd"] = flt_usd
                t["floating_pnl_pct"] = round((flt_usd / risk_usd) * 100.0, 2)
            else:
                mt5_tick = mt5_broker.get_live_tick(t["symbol"])
                if mt5_tick:
                    price = float(mt5_tick["bid"]) if t["side"] == "BUY" else float(mt5_tick["ask"])
                else:
                    price = await self._get_live_price(t["symbol"])
                if price is not None and price > 0:
                    flt_usd, flt_pct = self._compute_floating_pnl(t, price)
                    t["current_price"] = price
                    t["floating_pnl_usd"] = flt_usd
                    t["floating_pnl_pct"] = flt_pct
                else:
                    t["current_price"] = t["entry_price"]
                    t["floating_pnl_usd"] = 0.0
                    t["floating_pnl_pct"] = 0.0
            if t.get("is_shadow"):
                shadow_open.append(t)
            else:
                open_by_bot[int(t["bot_id"])].append(t)
                real_open.append(t)

        # Stats per bot & overall (separate REAL trades from SHADOW trades cleanly)
        closed_by_bot: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
        real_closed_list: List[Dict[str, Any]] = []
        shadow_closed_list: List[Dict[str, Any]] = []
        all_valid_for_sources: List[Dict[str, Any]] = []
        for t in closed_trades:
            if t.get("close_reason") != "MANUAL_RESET":
                all_valid_for_sources.append(t)
            if t.get("is_shadow"):
                shadow_closed_list.append(t)
            else:
                real_closed_list.append(t)
                if t.get("close_reason") != "MANUAL_RESET":
                    closed_by_bot[int(t["bot_id"])].append(t)

        enriched_bots: List[Dict[str, Any]] = []
        total_initial = 0.0
        total_balance = 0.0
        total_floating = 0.0
        all_valid_closed: List[Dict[str, Any]] = []

        for b in bots:
            bid = int(b["id"])
            b_closed = closed_by_bot[bid]
            all_valid_closed.extend(b_closed)
            b_open = open_by_bot[bid]
            flt = sum(float(x.get("floating_pnl_usd", 0.0)) for x in b_open)
            wins = sum(1 for x in b_closed if float(x.get("pnl_usd", 0.0)) > 0)
            losses = sum(1 for x in b_closed if float(x.get("pnl_usd", 0.0)) < 0)
            gross_win = sum(float(x["pnl_usd"]) for x in b_closed if float(x["pnl_usd"]) > 0)
            gross_loss = abs(sum(float(x["pnl_usd"]) for x in b_closed if float(x["pnl_usd"]) < 0))
            win_rate = round((wins / len(b_closed) * 100.0), 1) if b_closed else 0.0
            pf = round(gross_win / gross_loss, 2) if gross_loss > 0 else (round(gross_win, 2) if gross_win > 0 else 0.0)

            init_bal = float(b["initial_balance"])
            bal = float(b["balance"])
            equity = round(bal + flt, 4)
            pnl_usd = round(equity - init_bal, 4)
            pnl_pct = round((pnl_usd / init_bal) * 100.0, 2) if init_bal > 0 else 0.0

            total_initial += init_bal
            total_balance += bal
            total_floating += flt

            enriched_bots.append(
                {
                    **b,
                    "in_session": _is_in_session(b, vn_hour),
                    "open_positions": len(b_open),
                    "floating_pnl_usd": round(flt, 4),
                    "equity": equity,
                    "total_pnl_usd": pnl_usd,
                    "total_pnl_pct": pnl_pct,
                    "closed_trades": len(b_closed),
                    "wins": wins,
                    "losses": losses,
                    "win_rate": win_rate,
                    "profit_factor": pf,
                }
            )

        # Overall KPIs (REAL trades only)
        total_wins = sum(1 for x in all_valid_closed if float(x["pnl_usd"]) > 0)
        total_closed = len(all_valid_closed)
        overall_win_rate = round(total_wins / total_closed * 100.0, 1) if total_closed else 0.0
        g_win = sum(float(x["pnl_usd"]) for x in all_valid_closed if float(x["pnl_usd"]) > 0)
        g_loss = abs(sum(float(x["pnl_usd"]) for x in all_valid_closed if float(x["pnl_usd"]) < 0))
        overall_pf = round(g_win / g_loss, 2) if g_loss > 0 else (round(g_win, 2) if g_win > 0 else 0.0)
        total_equity = round(total_balance + total_floating, 4)
        total_pnl_usd = round(total_equity - total_initial, 4)
        total_pnl_pct = round((total_pnl_usd / total_initial) * 100.0, 2) if total_initial > 0 else 0.0

        # Source accuracy tracking uses BOTH real + Shadow Lab trades to build per-market stats 5x faster
        source_accuracy = compute_source_performance_stats(all_valid_for_sources)

        # Aggregated equity curve across timestamps
        raw_eq = get_equity_history(limit=250)
        latest_by_bot: Dict[int, float] = {int(b["id"]): float(b["initial_balance"]) for b in bots}
        equity_curve: List[Dict[str, Any]] = []
        for row in raw_eq:
            latest_by_bot[int(row["bot_id"])] = float(row["balance"])
            equity_curve.append(
                {
                    "timestamp": int(row["timestamp"]),
                    "total_balance": round(sum(latest_by_bot.values()), 2),
                }
            )

        # When connected to Exness MT5 Demo, sync both total and per-bot share to real Exness balance
        if mt5_st.get("connected") and mt5_st.get("execution_mode") == "MT5_DEMO":
            real_balance = float(mt5_st.get("balance", total_balance))
            real_equity = float(mt5_st.get("equity", total_equity))
            real_floating = round(real_equity - real_balance, 2)

            # Base share per bot so sum(bot.equity) always equals Exness real equity (exclude shadow PnL)
            sum_closed_pnl = sum(float(t["pnl_usd"]) for t in all_valid_closed if not t.get("is_shadow"))
            base_per_bot = (real_balance - sum_closed_pnl) / max(len(enriched_bots), 1)
            for b in enriched_bots:
                bid = int(b["id"])
                b_closed_pnl = sum(float(x["pnl_usd"]) for x in closed_by_bot[bid] if not x.get("is_shadow"))
                b_flt = sum(float(x.get("floating_pnl_usd", 0.0)) for x in open_by_bot[bid] if not x.get("is_shadow"))
                b_bal = round(base_per_bot + b_closed_pnl, 2)
                b_eq = round(b_bal + b_flt, 2)
                b_pnl = round(b_closed_pnl + b_flt, 2)
                b["initial_balance"] = round(base_per_bot, 2)
                b["balance"] = b_bal
                b["equity"] = b_eq
                b["total_pnl_usd"] = b_pnl
                b["total_pnl_pct"] = round((b_pnl / base_per_bot) * 100.0, 2) if base_per_bot > 0 else 0.0

            total_initial = round(real_balance - sum_closed_pnl, 2)
            total_balance = round(real_balance, 2)
            total_equity = round(real_equity, 2)
            total_floating = real_floating
            total_pnl_usd = round(total_equity - total_initial, 2)
            total_pnl_pct = round((total_pnl_usd / total_initial) * 100.0, 2) if total_initial > 0 else 0.0

        return {
            "vn_time_str": datetime.now(VN_TZ).strftime("%d/%m/%Y %H:%M:%S (UTC+7)"),
            "vn_hour": vn_hour,
            "mt5_account": mt5_st,
            "summary": {
                "total_initial": round(total_initial, 2),
                "total_balance": round(total_balance, 2),
                "total_floating": round(total_floating, 4),
                "total_equity": total_equity,
                "total_pnl_usd": total_pnl_usd,
                "total_pnl_pct": total_pnl_pct,
                "open_positions": len(real_open),
                "closed_trades": total_closed,
                "win_rate": overall_win_rate,
                "profit_factor": overall_pf,
                "active_bots": sum(1 for b in bots if b["enabled"]),
            },
            "bots": enriched_bots,
            "open_trades": real_open,
            "closed_trades": real_closed_list[:500],
            "shadow_open_trades": shadow_open,
            "shadow_closed_trades": shadow_closed_list[:500],
            "logs": list_bot_logs(limit=60),
            "source_accuracy": source_accuracy,
            "equity_curve": equity_curve[-60:],
        }


bot_engine = BotEngineService()
