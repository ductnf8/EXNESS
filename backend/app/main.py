import asyncio
import os
import time
from contextlib import asynccontextmanager
from typing import List, Optional, Set

import httpx
from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.bot_db import (
    reset_bot_account,
    seed_default_bots,
    set_all_bots_enabled,
    update_bot_config,
)
from app.config import SUPPORTED_TIMEFRAMES, SYMBOL_MAP
from app.database import USE_TURSO, create_bookmark, delete_bookmark, init_db, list_bookmarks, sync_turso
from app.services.ai_analyst import ai_analyst
from app.services.bot_engine import bot_engine
from app.services.market_data import market_service
from app.services.mt5_broker import mt5_broker
from app.services.news_intel import news_service

connected_clients: Set[WebSocket] = set()
subscribed_symbols: dict[WebSocket, str] = {}


async def broadcast_prices() -> None:
    if not connected_clients:
        return
    payload = {
        "type": "tickers",
        "data": market_service.get_all_tickers(),
    }
    dead: List[WebSocket] = []
    for ws in list(connected_clients):
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        connected_clients.discard(ws)
        subscribed_symbols.pop(ws, None)


async def price_poller_loop() -> None:
    tick = 0
    while True:
        try:
            # Fast live crypto ticks every 2s
            await market_service.refresh_binance_tickers()

            # Fast live tick every 4s for actively viewed Yahoo symbols AND symbols with open bot trades
            if tick % 2 == 0 and connected_clients:
                active_syms = set(subscribed_symbols.values())
                # Also keep symbols with open bot trades streaming for real-time Dashboard PnL
                from app.bot_db import list_trades
                for t in list_trades(status="OPEN", limit=20):
                    active_syms.add(t["symbol"])
                for sym in active_syms:
                    cfg = SYMBOL_MAP.get(sym)
                    if cfg and cfg.provider == "yahoo":
                        await market_service.refresh_single_live(sym)

            # Full batch refresh of all 7 Yahoo tickers every 45s (tick % 22 == 0)
            if tick % 22 == 0:
                await market_service.refresh_yahoo_tickers()

            await broadcast_prices()
        except Exception as exc:
            print(f"[Poller] Error: {exc}")
        tick += 1
        await asyncio.sleep(2)


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    seed_default_bots()
    poller_task = asyncio.create_task(price_poller_loop())
    news_task = asyncio.create_task(news_poller_loop())
    bot_task = asyncio.create_task(bot_engine_loop())
    turso_task = asyncio.create_task(turso_sync_loop()) if USE_TURSO else None
    hc_url = os.getenv("HEALTHCHECK_PING_URL", "").strip()
    hc_task = asyncio.create_task(healthcheck_ping_loop(hc_url)) if hc_url else None
    try:
        yield
    finally:
        poller_task.cancel()
        news_task.cancel()
        bot_task.cancel()
        if turso_task:
            turso_task.cancel()
        if hc_task:
            hc_task.cancel()


async def healthcheck_ping_loop(ping_url: str) -> None:
    """Ping external dead-man's switch (e.g. Healthchecks.io) every 3 minutes."""
    async with httpx.AsyncClient(timeout=10.0) as client:
        while True:
            try:
                await client.get(ping_url)
            except Exception as exc:
                print(f"[Healthcheck] Ping error: {exc}")
            await asyncio.sleep(180)


async def turso_sync_loop() -> None:
    while True:
        await asyncio.sleep(15)
        try:
            await asyncio.to_thread(sync_turso)
        except Exception as exc:
            print(f"[TursoSync] Error: {exc}")


async def bot_engine_loop() -> None:
    await asyncio.sleep(5)  # allow initial market prices to populate
    loop_tick = 0
    while True:
        try:
            # Fast 5s open-trade & 2-tier Trailing Stop monitor
            await bot_engine.evaluate_open_trades()
            # Full bot scan & heartbeat every 15s (3 * 5s)
            if loop_tick % 3 == 0:
                await bot_engine.scan_all_bots()
        except Exception as exc:
            print(f"[BotLoop] Error: {exc}")
        loop_tick += 1
        await asyncio.sleep(5)


async def news_poller_loop() -> None:
    while True:
        try:
            # Pull 13 RSS sources every 4 minutes (safe 3-5m zone, avoids IP rate-limit)
            await news_service.refresh_news(force=True)
            # Calendar (15m TTL) & Fear/Greed (30m TTL) respect internal caches
            await news_service.get_economic_calendar(force=False)
            await news_service.get_fear_greed(force=False)
        except Exception as exc:
            print(f"[NewsPoller] Error: {exc}")
        await asyncio.sleep(240)  # every 4 minutes


app = FastAPI(
    title="EXNESS Algo-Trading & Market Intelligence API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class BookmarkCreate(BaseModel):
    symbol: str
    target_timestamp: int
    timeframe: str
    price_open: Optional[float] = None
    price_high: Optional[float] = None
    price_low: Optional[float] = None
    price_close: Optional[float] = None
    note: str = ""


class AIConfigUpdate(BaseModel):
    api_key: str
    model: Optional[str] = "gemini-3.1-flash-lite"


class BotConfigUpdate(BaseModel):
    name: Optional[str] = None
    symbol: Optional[str] = None
    start_hour: Optional[int] = None
    end_hour: Optional[int] = None
    enabled: Optional[bool] = None
    risk_pct: Optional[float] = None
    account_mode: Optional[str] = None
    close_on_session_end: Optional[bool] = None
    daily_max_loss_pct: Optional[float] = None
    timeframe: Optional[str] = None
    strategy_note: Optional[str] = None
    strategy_mode: Optional[str] = None
    shadow_mode: Optional[bool] = None
    max_hold_hours: Optional[int] = None


class BotResetBody(BaseModel):
    initial_balance: Optional[float] = 20.0


@app.get("/api/health")
async def health():
    return {"status": "ok", "timestamp": int(time.time())}


@app.get("/api/symbols")
async def get_symbols():
    return {"symbols": market_service.get_all_tickers()}


@app.get("/api/candles")
async def get_candles(
    symbol: str = Query(..., description="Symbol, e.g. USOIL, XAU/USD, BTC/USD"),
    timeframe: str = Query("15m", description="1m, 5m, 15m, 1h, 4h, 1d"),
    limit: int = Query(250, ge=20, le=3000),
):
    if symbol not in SYMBOL_MAP:
        raise HTTPException(status_code=400, detail=f"Mã không hỗ trợ: {symbol}")
    if timeframe not in SUPPORTED_TIMEFRAMES:
        raise HTTPException(status_code=400, detail=f"Khung thời gian không hỗ trợ: {timeframe}")

    candles = await market_service.get_candles(symbol, timeframe, limit=limit)
    cfg = SYMBOL_MAP[symbol]
    return {
        "symbol": cfg.symbol,
        "name": cfg.name,
        "category": cfg.category,
        "decimals": cfg.decimals,
        "timeframe": timeframe,
        "candles": candles,
    }


@app.get("/api/market/weekend-gaps")
async def get_weekend_gaps(weeks: int = Query(8, ge=1, le=12), force: bool = Query(False)):
    return await market_service.get_weekend_gaps(weeks=weeks, force=force)


@app.get("/api/lookup")
async def lookup_historical(
    symbol: str = Query(..., description="Symbol, e.g. USOIL"),
    datetime_vn: str = Query(..., description="Vietnam time ISO format YYYY-MM-DDTHH:MM"),
    timeframe: Optional[str] = Query(None, description="Optional timeframe preference"),
):
    try:
        return await market_service.lookup_historical(symbol, datetime_vn, requested_tf=timeframe)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Lỗi tra cứu dữ liệu lịch sử: {exc}")


@app.get("/api/bookmarks")
async def get_bookmarks():
    return {"bookmarks": list_bookmarks()}


@app.post("/api/bookmarks")
async def add_bookmark(body: BookmarkCreate):
    if body.symbol not in SYMBOL_MAP:
        raise HTTPException(status_code=400, detail=f"Mã không hỗ trợ: {body.symbol}")
    created = create_bookmark(
        symbol=body.symbol,
        target_timestamp=body.target_timestamp,
        timeframe=body.timeframe,
        price_open=body.price_open,
        price_high=body.price_high,
        price_low=body.price_low,
        price_close=body.price_close,
        note=body.note.strip(),
        created_at=int(time.time()),
    )
    return {"bookmark": created}


@app.delete("/api/bookmarks/{bookmark_id}")
async def remove_bookmark(bookmark_id: int):
    deleted = delete_bookmark(bookmark_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Không tìm thấy mốc lưu")
    return {"deleted": True, "id": bookmark_id}


# ---------------- Phase 2: News, Economic Calendar & AI Intelligence ----------------

@app.get("/api/intel/news")
async def get_intel_news(
    symbol: Optional[str] = Query("ALL", description="Symbol filter or ALL"),
    limit: int = Query(40, ge=5, le=100),
    refresh: bool = Query(False),
):
    if refresh:
        await news_service.refresh_news(force=True)
    items = await news_service.get_news(symbol=symbol, limit=limit)
    return {"symbol": symbol, "count": len(items), "news": items}


@app.get("/api/intel/calendar")
async def get_intel_calendar(
    impact: str = Query("ALL", description="ALL, High, Medium, Low"),
    refresh: bool = Query(False),
):
    events = await news_service.get_economic_calendar(force=refresh)
    if impact != "ALL":
        events = [e for e in events if e.get("impact", "").lower() == impact.lower()]
    return {"count": len(events), "events": events}


@app.get("/api/intel/fear-greed")
async def get_intel_fear_greed():
    data = await news_service.get_fear_greed()
    return {"data": data}


@app.get("/api/intel/analysis")
async def get_intel_analysis(
    symbol: str = Query("USOIL"),
    force: bool = Query(False),
):
    if symbol not in SYMBOL_MAP:
        raise HTTPException(status_code=400, detail=f"Mã không hỗ trợ: {symbol}")
    try:
        latest = await ai_analyst.analyze_symbol(symbol, force=force)
        history = ai_analyst.get_history(symbol, limit=30)
        return {
            "latest": latest,
            "history": history,
            "ai_status": ai_analyst.get_status(),
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Lỗi phân tích AI: {exc}")


@app.get("/api/intel/ai-config")
async def get_ai_config():
    return ai_analyst.get_status()


@app.post("/api/intel/ai-config")
async def update_ai_config(body: AIConfigUpdate):
    ai_analyst.save_config(body.api_key, body.model)
    return {"saved": True, "status": ai_analyst.get_status()}


# ---------------- Phase 3: 5-Bot Auto-Trading & Performance Dashboard ----------------

@app.get("/api/bots/overview")
async def get_bots_overview():
    return await bot_engine.get_dashboard_overview()


@app.patch("/api/bots/{bot_id}")
async def patch_bot(bot_id: int, body: BotConfigUpdate):
    updates = body.model_dump(exclude_none=True)
    if "symbol" in updates and updates["symbol"] != "AUTO" and updates["symbol"] not in SYMBOL_MAP:
        raise HTTPException(status_code=400, detail=f"Mã không hỗ trợ: {updates['symbol']}")
    if "timeframe" in updates and updates["timeframe"] not in SUPPORTED_TIMEFRAMES:
        raise HTTPException(status_code=400, detail=f"Khung thời gian không hỗ trợ: {updates['timeframe']}")
    if "strategy_mode" in updates and updates["strategy_mode"] not in ("HYBRID_NEWS", "MOMENTUM_BREAKOUT"):
        raise HTTPException(status_code=400, detail="Chế độ chiến lược không hợp lệ (HYBRID_NEWS hoặc MOMENTUM_BREAKOUT)")
    try:
        updated = update_bot_config(bot_id, updates)
        return {"bot": updated}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/bots/ai-review")
async def post_trade_ai_review():
    from app.bot_db import list_trades
    closed = list_trades(status="CLOSED", limit=30)
    return await ai_analyst.review_closed_trades(closed)


@app.get("/api/bots/opportunities")
async def get_bot_opportunities():
    items = await bot_engine.get_market_opportunities()
    return {"opportunities": items}


@app.post("/api/bots/set-all-auto")
async def set_bots_auto():
    from app.bot_db import set_all_bots_auto
    set_all_bots_auto()
    return {"updated": True}


# ---------------- Exness MetaTrader 5 Bridge ----------------

@app.get("/api/mt5/status")
async def get_mt5_status():
    return mt5_broker.get_status()


@app.post("/api/mt5/mode")
async def set_mt5_mode(mode: str = Query(..., description="PAPER or MT5_DEMO")):
    try:
        active = mt5_broker.set_execution_mode(mode)
        return {"execution_mode": active, "status": mt5_broker.get_status()}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.get("/api/mt5/positions")
async def get_mt5_positions():
    return {"positions": mt5_broker.get_open_positions()}


@app.post("/api/bots/toggle-all")
async def toggle_all_bots(enabled: bool = Query(...)):
    bots = set_all_bots_enabled(enabled)
    return {"enabled": enabled, "bots": bots}


@app.get("/api/bots/trades/{trade_id}/chart")
async def get_trade_replay_chart(trade_id: int):
    from app.bot_db import get_connection, _parse_trade
    from app.database import query_candles

    conn = get_connection()
    try:
        cur = conn.cursor()
        cur.execute("SELECT * FROM bot_trades WHERE id = ?", (trade_id,))
        row = cur.fetchone()
    finally:
        conn.close()

    if not row:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy lệnh #{trade_id}")

    trade = _parse_trade(dict(row))
    sym = trade["symbol"]
    cfg = SYMBOL_MAP.get(sym)
    decimals = cfg.decimals if cfg else 2

    opened_at = int(trade.get("opened_at") or time.time())
    closed_at = int(trade.get("closed_at") or time.time())
    # Default 1-day view (5m candles, same as /market "1 ngày" preset) with padding around the trade
    start_ts = opened_at - 12 * 3600
    end_ts = max(closed_at, opened_at + 2 * 3600) + 12 * 3600

    tf_used = "5m"
    await market_service.get_candles(sym, "5m", limit=1500)
    candles = query_candles(sym, "5m", start_ts=start_ts, end_ts=end_ts)
    if len(candles) < 15:
        tf_used = "15m"
        await market_service.get_candles(sym, "15m", limit=1000)
        candles = query_candles(sym, "15m", start_ts=start_ts, end_ts=end_ts)
        if len(candles) < 10:
            candles = await market_service.get_candles(sym, "15m", limit=250)

    return {
        "trade": trade,
        "symbol": sym,
        "decimals": decimals,
        "timeframe": tf_used,
        "candles": candles,
    }


@app.get("/api/bots/{bot_id}/uptime")
async def get_bot_uptime(bot_id: int, hours: int = Query(24, ge=4, le=72)):
    try:
        return bot_engine.get_bot_uptime(bot_id, lookback_hours=hours)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.post("/api/bots/{bot_id}/scan-now")
async def scan_bot_now(
    bot_id: int,
    ignore_schedule: bool = Query(True, description="Allow immediate test scan outside session hours"),
):
    try:
        return await bot_engine.scan_bot(bot_id, ignore_schedule=ignore_schedule)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Lỗi quét tín hiệu Bot #{bot_id}: {exc}")


@app.post("/api/bots/{bot_id}/reset")
async def reset_bot(bot_id: int, body: BotResetBody):
    try:
        bot = reset_bot_account(bot_id, body.initial_balance)
        return {"bot": bot}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.websocket("/ws/prices")
async def ws_prices(websocket: WebSocket):
    await websocket.accept()
    connected_clients.add(websocket)
    subscribed_symbols[websocket] = "USOIL"
    try:
        # Send immediate snapshot on connect
        await websocket.send_json(
            {"type": "tickers", "data": market_service.get_all_tickers()}
        )
        while True:
            raw = await websocket.receive_text()
            try:
                import json
                msg = json.loads(raw)
                sym = msg.get("subscribe")
                if sym in SYMBOL_MAP:
                    subscribed_symbols[websocket] = sym
            except Exception:
                pass
    except WebSocketDisconnect:
        connected_clients.discard(websocket)
        subscribed_symbols.pop(websocket, None)
    except Exception:
        connected_clients.discard(websocket)
        subscribed_symbols.pop(websocket, None)
