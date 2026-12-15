import asyncio
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx
import pandas as pd
import yfinance as yf

from app.config import SYMBOL_MAP, TOP_SYMBOLS, SymbolConfig
from app.database import query_candles, query_weekend_gaps, upsert_candles, upsert_weekend_gaps
from app.services.mt5_broker import mt5_broker

BINANCE_BASE = "https://api.binance.com"
VN_TZ = timezone(timedelta(hours=7))

# Mapping standard timeframe to yfinance (interval, default period)
YF_TIMEFRAME_MAP: Dict[str, Tuple[str, str]] = {
    "1m": ("1m", "5d"),
    "5m": ("5m", "30d"),
    "15m": ("15m", "60d"),
    "1h": ("60m", "365d"),
    "4h": ("60m", "700d"),  # resampled to 4h (~2 years)
    "1d": ("1d", "5y"),
}

TIMEFRAME_SECONDS: Dict[str, int] = {
    "1m": 60,
    "5m": 300,
    "15m": 900,
    "1h": 3600,
    "4h": 14400,
    "1d": 86400,
}


class MarketDataService:
    def __init__(self) -> None:
        self.live_tickers: Dict[str, Dict[str, Any]] = {}
        self._candle_cache_ts: Dict[Tuple[str, str], float] = {}
        self._lock = asyncio.Lock()

    def _df_to_candles(self, df: pd.DataFrame) -> List[Dict[str, Any]]:
        if df is None or df.empty:
            return []
        candles: List[Dict[str, Any]] = []
        for idx, row in df.iterrows():
            ts = int(pd.Timestamp(idx).tz_convert("UTC").timestamp()) if pd.Timestamp(idx).tzinfo else int(pd.Timestamp(idx, tz="UTC").timestamp())
            o = float(row["Open"])
            h = float(row["High"])
            l = float(row["Low"])
            c = float(row["Close"])
            v = float(row.get("Volume", 0.0) or 0.0)
            if pd.isna(o) or pd.isna(h) or pd.isna(l) or pd.isna(c):
                continue
            candles.append(
                {
                    "time": ts,
                    "open": o,
                    "high": h,
                    "low": l,
                    "close": c,
                    "volume": v,
                }
            )
        return candles

    def _resample_4h(self, df: pd.DataFrame) -> pd.DataFrame:
        if df.empty:
            return df
        return (
            df.resample("4h")
            .agg(
                {
                    "Open": "first",
                    "High": "max",
                    "Low": "min",
                    "Close": "last",
                    "Volume": "sum",
                }
            )
            .dropna(subset=["Open", "High", "Low", "Close"])
        )

    async def _fetch_binance_klines(
        self,
        cfg: SymbolConfig,
        timeframe: str,
        limit: int = 300,
        start_ms: Optional[int] = None,
        end_ms: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        params: Dict[str, Any] = {
            "symbol": cfg.provider_symbol,
            "interval": timeframe,
            "limit": min(limit, 1000),
        }
        if start_ms is not None:
            params["startTime"] = start_ms
        if end_ms is not None:
            params["endTime"] = end_ms

        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.get(f"{BINANCE_BASE}/api/v3/klines", params=params)
            resp.raise_for_status()
            raw = resp.json()

        candles: List[Dict[str, Any]] = []
        for item in raw:
            candles.append(
                {
                    "time": int(item[0] // 1000),
                    "open": float(item[1]),
                    "high": float(item[2]),
                    "low": float(item[3]),
                    "close": float(item[4]),
                    "volume": float(item[5]),
                }
            )
        return candles

    def _fetch_yahoo_klines_sync(
        self,
        cfg: SymbolConfig,
        timeframe: str,
        start_dt: Optional[datetime] = None,
        end_dt: Optional[datetime] = None,
    ) -> List[Dict[str, Any]]:
        interval, default_period = YF_TIMEFRAME_MAP.get(timeframe, ("15m", "14d"))
        ticker = yf.Ticker(cfg.provider_symbol)
        if start_dt is not None and end_dt is not None:
            df = ticker.history(
                start=start_dt,
                end=end_dt,
                interval=interval,
                auto_adjust=False,
                prepost=True,
            )
        else:
            df = ticker.history(
                period=default_period,
                interval=interval,
                auto_adjust=False,
                prepost=True,
            )
            if (df is None or df.empty) and timeframe in ("5m", "15m"):
                fallback_period = "5d" if timeframe == "5m" else "14d"
                df = ticker.history(
                    period=fallback_period,
                    interval=interval,
                    auto_adjust=False,
                    prepost=True,
                )
        if df is None or df.empty:
            return []
        if timeframe == "4h":
            df = self._resample_4h(df)
        return self._df_to_candles(df)

    async def get_candles(
        self, symbol: str, timeframe: str = "15m", limit: int = 250, force_refresh: bool = False
    ) -> List[Dict[str, Any]]:
        cfg = SYMBOL_MAP.get(symbol)
        if not cfg:
            raise ValueError(f"Unsupported symbol: {symbol}")

        cache_key = (symbol, timeframe)
        now = time.time()
        use_mt5_live = mt5_broker.ensure_connected() and limit <= 1000
        if use_mt5_live:
            ttl = 5.0 if timeframe in ("1m", "5m", "15m") else 30.0
        elif cfg.provider == "binance":
            ttl = 10.0 if timeframe in ("1m", "5m", "15m") else 60.0
        else:
            ttl = 45.0 if timeframe in ("1m", "5m", "15m") else 300.0

        if force_refresh or (now - self._candle_cache_ts.get(cache_key, 0.0) > ttl):
            try:
                candles: List[Dict[str, Any]] = []
                # Prefer 100% real-time Exness MT5 candles when connected (eliminates Yahoo cash/futures price lag!)
                if use_mt5_live:
                    candles = mt5_broker.get_candles(symbol, timeframe, limit=min(max(limit, 250), 1000))

                if not candles:
                    if cfg.provider == "binance":
                        candles = await self._fetch_binance_klines(cfg, timeframe, limit=min(max(limit, 500), 1000))
                        # Fetch one extra page backwards when deeper history (>1000 bars) is requested
                        if limit > 1000 and candles:
                            earliest_ms = candles[0]["time"] * 1000 - 1
                            older = await self._fetch_binance_klines(
                                cfg, timeframe, limit=min(limit - len(candles), 1000), end_ms=earliest_ms
                            )
                            if older:
                                candles = older + candles
                    else:
                        candles = await asyncio.to_thread(self._fetch_yahoo_klines_sync, cfg, timeframe)
                if candles:
                    upsert_candles(symbol, timeframe, candles)
                    self._candle_cache_ts[cache_key] = now
                    # Also keep live ticker warm
                    last = candles[-1]
                    if symbol not in self.live_tickers:
                        first = candles[0]
                        change_pct = ((last["close"] - first["open"]) / first["open"] * 100.0) if first["open"] else 0.0
                        self.live_tickers[symbol] = self._build_ticker_payload(cfg, last["close"], change_pct, last["high"], last["low"])
            except Exception as exc:
                print(f"[MarketData] Failed fetching {symbol} {timeframe}: {exc}")

        return query_candles(symbol, timeframe, limit=limit)

    def _build_ticker_payload(
        self,
        cfg: SymbolConfig,
        price: float,
        change_pct: float,
        high_24h: float,
        low_24h: float,
    ) -> Dict[str, Any]:
        return {
            "symbol": cfg.symbol,
            "name": cfg.name,
            "category": cfg.category,
            "provider": cfg.provider,
            "decimals": cfg.decimals,
            "price": round(price, cfg.decimals),
            "change_pct": round(change_pct, 2),
            "high_24h": round(high_24h, cfg.decimals),
            "low_24h": round(low_24h, cfg.decimals),
            "updated_at": int(time.time()),
        }

    async def refresh_binance_tickers(self) -> None:
        binance_cfgs = [s for s in TOP_SYMBOLS if s.provider == "binance"]
        if not binance_cfgs:
            return
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                for cfg in binance_cfgs:
                    resp = await client.get(
                        f"{BINANCE_BASE}/api/v3/ticker/24hr",
                        params={"symbol": cfg.provider_symbol},
                    )
                    if resp.status_code == 200:
                        d = resp.json()
                        self.live_tickers[cfg.symbol] = self._build_ticker_payload(
                            cfg,
                            float(d["lastPrice"]),
                            float(d["priceChangePercent"]),
                            float(d["highPrice"]),
                            float(d["lowPrice"]),
                        )
        except Exception as exc:
            print(f"[MarketData] Binance ticker refresh error: {exc}")

    def _refresh_yahoo_tickers_sync(self) -> List[Dict[str, Any]]:
        yahoo_cfgs = [s for s in TOP_SYMBOLS if s.provider == "yahoo"]
        if not yahoo_cfgs:
            return []
        results: List[Dict[str, Any]] = []
        tickers_str = " ".join(cfg.provider_symbol for cfg in yahoo_cfgs)
        try:
            batch_df = yf.download(
                tickers=tickers_str,
                period="5d",
                interval="15m",
                group_by="ticker",
                auto_adjust=False,
                prepost=True,
                progress=False,
                threads=False,
            )
            if batch_df is None or batch_df.empty:
                return []

            for cfg in yahoo_cfgs:
                try:
                    if isinstance(batch_df.columns, pd.MultiIndex):
                        if cfg.provider_symbol not in batch_df.columns.get_level_values(0):
                            continue
                        df = batch_df[cfg.provider_symbol].dropna(subset=["Open", "High", "Low", "Close"])
                    else:
                        df = batch_df.dropna(subset=["Open", "High", "Low", "Close"])

                    if df.empty:
                        continue
                    last_close = float(df["Close"].iloc[-1])
                    ref_idx = max(0, len(df) - 96)
                    ref_open = float(df["Open"].iloc[ref_idx])
                    change_pct = ((last_close - ref_open) / ref_open * 100.0) if ref_open else 0.0
                    recent = df.iloc[ref_idx:]
                    high_24h = float(recent["High"].max())
                    low_24h = float(recent["Low"].min())
                    results.append(self._build_ticker_payload(cfg, last_close, change_pct, high_24h, low_24h))

                    candles = self._df_to_candles(df.tail(200))
                    if candles:
                        upsert_candles(cfg.symbol, "15m", candles)
                except Exception as exc:
                    print(f"[MarketData] Yahoo parse error ({cfg.symbol}): {exc}")
        except Exception as exc:
            print(f"[MarketData] Yahoo batch refresh error: {exc}")
        return results

    async def refresh_yahoo_tickers(self) -> None:
        results = await asyncio.to_thread(self._refresh_yahoo_tickers_sync)
        for item in results:
            self.live_tickers[item["symbol"]] = item

    def _fetch_yahoo_single_live_sync(self, cfg: SymbolConfig) -> Optional[Dict[str, Any]]:
        try:
            t = yf.Ticker(cfg.provider_symbol)
            price = None
            try:
                fi = t.fast_info
                price = fi.get("lastPrice") or fi.get("last_price")
            except Exception:
                price = None

            if price is None:
                df = t.history(period="1d", interval="1m", auto_adjust=False, prepost=True)
                if df is not None and not df.empty:
                    price = float(df["Close"].iloc[-1])

            if price is None:
                return None

            existing = self.live_tickers.get(cfg.symbol)
            high_24h = max(float(price), float(existing["high_24h"])) if existing and existing.get("high_24h") else float(price)
            low_24h = min(float(price), float(existing["low_24h"])) if existing and existing.get("low_24h") else float(price)
            change_pct = float(existing["change_pct"]) if existing else 0.0
            return self._build_ticker_payload(cfg, float(price), change_pct, high_24h, low_24h)
        except Exception as exc:
            print(f"[MarketData] Yahoo fast live error ({cfg.symbol}): {exc}")
            return None

    async def refresh_single_live(self, symbol: str) -> None:
        cfg = SYMBOL_MAP.get(symbol)
        if not cfg:
            return
        # Prefer direct MT5 Exness tick when MT5 is running & has live quote
        mt5_tick = await asyncio.to_thread(mt5_broker.get_live_tick, symbol)
        if mt5_tick and mt5_tick.get("price"):
            existing = self.live_tickers.get(cfg.symbol)
            p = float(mt5_tick["price"])
            high_24h = max(p, float(existing["high_24h"])) if existing and existing.get("high_24h") else p
            low_24h = min(p, float(existing["low_24h"])) if existing and existing.get("low_24h") else p
            change_pct = float(existing["change_pct"]) if existing else 0.0
            payload = self._build_ticker_payload(cfg, p, change_pct, high_24h, low_24h)
            payload["provider"] = "exness-mt5"
            self.live_tickers[cfg.symbol] = payload
            return

        if cfg.provider == "binance":
            await self.refresh_binance_tickers()
        else:
            item = await asyncio.to_thread(self._fetch_yahoo_single_live_sync, cfg)
            if item:
                self.live_tickers[cfg.symbol] = item

    def get_all_tickers(self) -> List[Dict[str, Any]]:
        output: List[Dict[str, Any]] = []
        for cfg in TOP_SYMBOLS:
            if cfg.symbol in self.live_tickers:
                output.append(self.live_tickers[cfg.symbol])
            else:
                output.append(
                    {
                        "symbol": cfg.symbol,
                        "name": cfg.name,
                        "category": cfg.category,
                        "provider": cfg.provider,
                        "decimals": cfg.decimals,
                        "price": None,
                        "change_pct": 0.0,
                        "high_24h": None,
                        "low_24h": None,
                        "updated_at": 0,
                    }
                )
        return output

    async def lookup_historical(
        self,
        symbol: str,
        datetime_vn: str,
        requested_tf: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Look up historical chart & exact/closest candle around a Vietnam time (UTC+7).
        datetime_vn format: 'YYYY-MM-DDTHH:MM'
        """
        cfg = SYMBOL_MAP.get(symbol)
        if not cfg:
            raise ValueError(f"Unsupported symbol: {symbol}")

        # Parse Vietnam local time -> UTC
        naive_dt = datetime.fromisoformat(datetime_vn)
        vn_dt = naive_dt.replace(tzinfo=VN_TZ)
        utc_dt = vn_dt.astimezone(timezone.utc)
        target_ts = int(utc_dt.timestamp())

        now_utc = datetime.now(timezone.utc)
        age_days = (now_utc - utc_dt).total_seconds() / 86400.0

        note: Optional[str] = None
        if age_days < -0.01:
            raise ValueError("Thời điểm tra cứu nằm ở tương lai. Vui lòng chọn thời điểm trong quá khứ.")

        # Determine optimal timeframe & window based on provider limits
        if cfg.provider == "binance":
            tf = requested_tf if requested_tf in ("1m", "5m", "15m", "1h", "4h", "1d") else "5m"
            window_map = {"1m": 2, "5m": 6, "15m": 18, "1h": 48, "4h": 168, "1d": 720}
            window_hours = window_map[tf]
        else:
            # Yahoo Finance free historical retention rules
            if age_days <= 6.5:
                tf = requested_tf if requested_tf in ("1m", "5m", "15m", "1h") else "5m"
                window_hours = 6 if tf in ("1m", "5m") else (18 if tf == "15m" else 48)
            elif age_days <= 58:
                tf = requested_tf if requested_tf in ("5m", "15m", "1h") else "15m"
                if requested_tf == "1m":
                    note = "Nguồn miễn phí chỉ giữ nến 1m trong 7 ngày gần nhất — tự động chuyển sang nến 15m."
                    tf = "15m"
                window_hours = 18 if tf in ("5m", "15m") else 48
            elif age_days <= 720:
                tf = "1h"
                if requested_tf in ("1m", "5m", "15m"):
                    note = "Nguồn miễn phí chỉ giữ nến 5m/15m trong 60 ngày gần nhất — tự động chuyển sang nến 1h."
                window_hours = 72
            else:
                tf = "1d"
                if requested_tf and requested_tf != "1d":
                    note = "Thời điểm cách hiện tại trên 2 năm — tự động chuyển sang nến Ngày (1d)."
                window_hours = 24 * 30

        start_dt = utc_dt - timedelta(hours=window_hours)
        end_dt = min(now_utc, utc_dt + timedelta(hours=window_hours))
        start_ts = int(start_dt.timestamp())
        end_ts = int(end_dt.timestamp())

        # Check SQLite first; fetch from provider if insufficient data
        candles = query_candles(symbol, tf, start_ts=start_ts, end_ts=end_ts)
        if len(candles) < 10:
            if cfg.provider == "binance":
                fetched = await self._fetch_binance_klines(
                    cfg,
                    tf,
                    limit=500,
                    start_ms=start_ts * 1000,
                    end_ms=end_ts * 1000,
                )
            else:
                # For Yahoo, expand slightly to ensure weekend gaps still have surrounding candles
                yf_start = start_dt - timedelta(days=2)
                yf_end = min(now_utc, end_dt + timedelta(days=2))
                fetched = await asyncio.to_thread(
                    self._fetch_yahoo_klines_sync, cfg, tf, yf_start, yf_end
                )
            if fetched:
                upsert_candles(symbol, tf, fetched)
            candles = query_candles(symbol, tf, start_ts=start_ts, end_ts=end_ts)
            if not candles and fetched:
                # Weekend/holiday case: return the fetched surrounding candles
                candles = fetched

        # Find the exact or closest candle to target_ts
        closest: Optional[Dict[str, Any]] = None
        min_diff = float("inf")
        tf_sec = TIMEFRAME_SECONDS.get(tf, 900)
        for c in candles:
            diff = abs(c["time"] - target_ts)
            if diff < min_diff:
                min_diff = diff
                closest = c

        market_closed = False
        if closest and min_diff > max(tf_sec * 2, 3600):
            market_closed = True
            closed_msg = "Thị trường có thể đang đóng cửa tại đúng khung giờ này (cuối tuần/ngày lễ) — đang hiển thị cây nến giao dịch gần nhất."
            note = f"{note} {closed_msg}".strip() if note else closed_msg

        return {
            "symbol": cfg.symbol,
            "name": cfg.name,
            "decimals": cfg.decimals,
            "target_timestamp": target_ts,
            "target_datetime_vn": vn_dt.strftime("%Y-%m-%d %H:%M (UTC+7)"),
            "timeframe": tf,
            "market_closed": market_closed,
            "note": note,
            "closest_candle": closest,
            "candles": candles,
        }

    @staticmethod
    def _format_short_week_label(dt_fri_vn: datetime, dt_mon_vn: datetime) -> str:
        if dt_fri_vn.month == dt_mon_vn.month:
            return f"{dt_fri_vn.day}→{dt_mon_vn.day}/{dt_mon_vn.month}"
        return f"{dt_fri_vn.day}/{dt_fri_vn.month}→{dt_mon_vn.day}/{dt_mon_vn.month}"

    async def get_weekend_gaps(self, weeks: int = 8, force: bool = False) -> Dict[str, Any]:
        """
        Compare Friday closing price vs Monday opening price across recent weeks.
        Historical completed weeks are immutable and persisted permanently in SQLite `weekend_gaps`.
        """
        # 1. Instant read from SQLite if we already have up-to-date completed Monday data
        cached_rows = query_weekend_gaps(weeks=weeks)
        now_vn = datetime.now(VN_TZ)
        # Most recent Monday that has already opened (Mon >= 05:00 VN)
        days_since_mon = now_vn.weekday()
        latest_mon_dt = now_vn - timedelta(days=days_since_mon)
        if days_since_mon == 0 and now_vn.hour < 6:
            latest_mon_dt -= timedelta(days=7)
        expected_latest_key = latest_mon_dt.strftime("%Y-%m-%d")

        if (
            not force
            and cached_rows
            and any(r["week_key"] >= expected_latest_key for r in cached_rows)
            and len({r["week_key"] for r in cached_rows}) >= min(weeks, 4)
        ):
            return self._group_weekend_gap_rows(cached_rows, weeks)

        # 2. Compute & permanently persist into SQLite
        weekend_symbols = [c for c in TOP_SYMBOLS if c.provider != "binance"]
        to_save: List[Dict[str, Any]] = []

        for cfg in weekend_symbols:
            try:
                candles = await self.get_candles(cfg.symbol, "1h", limit=1500)
                if len(candles) < 10:
                    continue

                transitions: List[Dict[str, Any]] = []
                for idx in range(len(candles) - 1):
                    c_fri = candles[idx]
                    c_mon = candles[idx + 1]
                    gap_sec = int(c_mon["time"]) - int(c_fri["time"])
                    if gap_sec < 24 * 3600:
                        continue
                    dt_fri_vn = datetime.fromtimestamp(int(c_fri["time"]), VN_TZ)
                    dt_mon_vn = datetime.fromtimestamp(int(c_mon["time"]), VN_TZ)
                    if dt_fri_vn.weekday() not in (4, 5) or dt_mon_vn.weekday() not in (0, 6):
                        continue
                    fri_close = float(c_fri["close"])
                    mon_open = float(c_mon["open"])
                    diff = round(mon_open - fri_close, cfg.decimals)
                    diff_pct = round((diff / fri_close) * 100.0, 3) if fri_close else 0.0
                    week_key = dt_mon_vn.strftime("%Y-%m-%d")
                    transitions.append(
                        {
                            "week_key": week_key,
                            "week_label": self._format_short_week_label(dt_fri_vn, dt_mon_vn),
                            "symbol": cfg.symbol,
                            "name": cfg.name,
                            "decimals": cfg.decimals,
                            "friday_close": round(fri_close, cfg.decimals),
                            "friday_time_vn": dt_fri_vn.strftime("%d/%m %H:%M"),
                            "monday_open": round(mon_open, cfg.decimals),
                            "monday_time_vn": dt_mon_vn.strftime("%d/%m %H:%M"),
                            "gap_diff": diff,
                            "gap_pct": diff_pct,
                        }
                    )

                to_save.extend(transitions[-weeks:])
            except Exception as exc:
                print(f"[MarketData] Weekend gap error for {cfg.symbol}: {exc}")

        if to_save:
            upsert_weekend_gaps(to_save)

        final_rows = query_weekend_gaps(weeks=weeks)
        return self._group_weekend_gap_rows(final_rows, weeks)

    def _group_weekend_gap_rows(self, rows: List[Dict[str, Any]], weeks: int) -> Dict[str, Any]:
        symbol_order = {c.symbol: idx for idx, c in enumerate(TOP_SYMBOLS)}
        week_buckets: Dict[str, List[Dict[str, Any]]] = {}
        for r in rows:
            wk = r["week_key"]
            week_buckets.setdefault(wk, []).append(r)

        sorted_keys = sorted(week_buckets.keys(), reverse=True)[:weeks]
        week_list = []
        for wk in sorted_keys:
            items = sorted(week_buckets[wk], key=lambda x: symbol_order.get(x["symbol"], 99))
            label = items[0]["week_label"] if items else wk
            week_list.append({"week_key": wk, "week_label": label, "items": items})
        return {"weeks": week_list}


market_service = MarketDataService()
