import subprocess
import sys
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.intel_db import get_setting, set_setting

try:
    import MetaTrader5 as mt5
    MT5_AVAILABLE = True
except Exception:
    mt5 = None
    MT5_AVAILABLE = False

# Exact symbol mapping verified on Exness-MT5Trial6
EXNESS_SYMBOL_MAP: Dict[str, str] = {
    "USOIL": "USOILm",
    "XAU/USD": "XAUUSDm",
    "BTC/USD": "BTCUSDm",
    "ETH/USD": "ETHUSDm",
    "EUR/USD": "EURUSDm",
    "GBP/USD": "GBPUSDm",
    "USD/JPY": "USDJPYm",
    "NAS100": "USTECm",
    "XAG/USD": "XAGUSDm",
    "SOL/USD": "SOLUSDm",
}

MAGIC_BASE = 1000  # Bot 1 -> 1001 .. Bot 5 -> 1005


class MT5BrokerService:
    def __init__(self) -> None:
        self._initialized = False
        self._last_init_try = 0.0

    def _probe_mt5_ipc(self) -> bool:
        """
        Safely test MT5 IPC in an isolated subprocess with a hard 3s timeout.
        Prevents MetaTrader5's C++ DLL from locking uvicorn's GIL if terminal64.exe hangs.
        """
        try:
            proc = subprocess.run(
                [
                    sys.executable,
                    "-c",
                    "import MetaTrader5 as m; ok = m.initialize(timeout=2000); m.shutdown(); raise SystemExit(0 if ok else 1)",
                ],
                timeout=3.5,
                capture_output=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            return proc.returncode == 0
        except Exception:
            return False

    def get_execution_mode(self) -> str:
        mode = get_setting("execution_mode")
        return mode if mode in ("PAPER", "MT5_DEMO") else "MT5_DEMO"

    def set_execution_mode(self, mode: str) -> str:
        if mode not in ("PAPER", "MT5_DEMO"):
            raise ValueError("Chế độ không hợp lệ (chỉ hỗ trợ PAPER hoặc MT5_DEMO)")
        if mode == "MT5_DEMO":
            st = self.get_status()
            if not st["connected"]:
                raise ValueError("Chưa kết nối được với ứng dụng MetaTrader 5. Hãy mở MT5 trước.")
            if not st["is_demo"]:
                raise ValueError("Khóa an toàn: Chỉ cho phép tự động khớp lệnh trên tài khoản Exness DEMO!")
            if not st["algo_trading_enabled"]:
                raise ValueError("Hãy bấm bật nút 'Algo Trading' (màu xanh lá) trên thanh công cụ MT5 trước.")
            if st["balance"] <= 0:
                raise ValueError("Số dư tài khoản Demo Exness đang là $0. Hãy đặt số dư ảo trên web Exness trước.")
        set_setting("execution_mode", mode)
        return mode

    def ensure_connected(self) -> bool:
        if not MT5_AVAILABLE:
            return False
        if self._initialized:
            acc = mt5.account_info()
            if acc is not None:
                return True
            self._initialized = False

        now = time.time()
        if now - self._last_init_try < 30.0:
            return False
        self._last_init_try = now

        if not self._probe_mt5_ipc():
            return False

        ok = mt5.initialize(timeout=3000)
        if ok:
            self._initialized = True
            for mt5_sym in EXNESS_SYMBOL_MAP.values():
                try:
                    mt5.symbol_select(mt5_sym, True)
                except Exception:
                    pass
        return ok

    def get_status(self) -> Dict[str, Any]:
        mode = self.get_execution_mode()
        if not MT5_AVAILABLE:
            return {
                "available": False,
                "connected": False,
                "execution_mode": mode,
                "message": "Chưa cài thư viện MetaTrader5",
            }
        if not self.ensure_connected():
            return {
                "available": True,
                "connected": False,
                "execution_mode": mode,
                "message": "Không tìm thấy cửa sổ MetaTrader 5 đang mở",
            }

        acc = mt5.account_info()
        term = mt5.terminal_info()
        if acc is None or term is None:
            return {
                "available": True,
                "connected": False,
                "execution_mode": mode,
                "message": "MT5 chưa đăng nhập tài khoản",
            }

        is_demo = acc.trade_mode == mt5.ACCOUNT_TRADE_MODE_DEMO
        return {
            "available": True,
            "connected": True,
            "execution_mode": mode,
            "login": acc.login,
            "server": acc.server,
            "balance": round(float(acc.balance), 2),
            "equity": round(float(acc.equity), 2),
            "currency": acc.currency,
            "leverage": acc.leverage,
            "is_demo": is_demo,
            "algo_trading_enabled": bool(term.trade_allowed and acc.trade_expert),
            "message": "Đã kết nối MT5 Exness",
        }

    def is_market_open(self, symbol: str) -> bool:
        """
        Check whether a symbol is currently open for trading on Exness.
        Crypto (BTC/ETH/SOL) trades 24/7; Forex/Metals/Oil/Indices close on weekends
        (approx Sat 04:00 VN -> Mon 05:00 VN, i.e., Fri 21:00 UTC -> Sun 22:00 UTC).
        """
        if symbol in ("BTC/USD", "ETH/USD", "SOL/USD"):
            return True

        now_utc = datetime.now(timezone.utc)
        wd = now_utc.weekday()  # Mon=0 .. Fri=4, Sat=5, Sun=6
        hr = now_utc.hour
        if (wd == 4 and hr >= 21) or wd == 5 or (wd == 6 and hr < 22):
            return False

        if self.ensure_connected():
            mt5_sym = EXNESS_SYMBOL_MAP.get(symbol)
            if mt5_sym:
                info = mt5.symbol_info(mt5_sym)
                if info is not None and info.trade_mode in (
                    mt5.SYMBOL_TRADE_MODE_DISABLED,
                    mt5.SYMBOL_TRADE_MODE_CLOSEONLY,
                ):
                    return False
        return True

    def get_live_tick(self, symbol: str) -> Optional[Dict[str, float]]:
        mt5_sym = EXNESS_SYMBOL_MAP.get(symbol)
        if not mt5_sym or not self.ensure_connected():
            return None
        tick = mt5.symbol_info_tick(mt5_sym)
        if tick is None:
            return None
        bid = float(tick.bid)
        ask = float(tick.ask)
        if bid <= 0 and ask <= 0:
            return None
        price = bid if bid > 0 else ask
        return {
            "bid": bid,
            "ask": ask,
            "price": price,
            "time": int(tick.time),
        }

    def get_candles(self, symbol: str, timeframe: str = "15m", limit: int = 250) -> List[Dict[str, Any]]:
        """Fetch real-time OHLCV candles directly from Exness MT5 terminal (matches broker price 100%)."""
        if not MT5_AVAILABLE or not self.ensure_connected():
            return []
        mt5_sym = EXNESS_SYMBOL_MAP.get(symbol)
        if not mt5_sym:
            return []
        tf_map = {
            "1m": mt5.TIMEFRAME_M1,
            "5m": mt5.TIMEFRAME_M5,
            "15m": mt5.TIMEFRAME_M15,
            "1h": mt5.TIMEFRAME_H1,
            "4h": mt5.TIMEFRAME_H4,
            "1d": mt5.TIMEFRAME_D1,
        }
        mt5_tf = tf_map.get(timeframe)
        if mt5_tf is None:
            return []
        try:
            mt5.symbol_select(mt5_sym, True)
            rates = mt5.copy_rates_from_pos(mt5_sym, mt5_tf, 0, min(max(int(limit), 50), 2000))
            if rates is None or len(rates) == 0:
                return []
            candles: List[Dict[str, Any]] = []
            for r in rates:
                candles.append(
                    {
                        "time": int(r["time"]),
                        "open": float(r["open"]),
                        "high": float(r["high"]),
                        "low": float(r["low"]),
                        "close": float(r["close"]),
                        "volume": float(r["tick_volume"]),
                    }
                )
            return candles
        except Exception as exc:
            print(f"[MT5] copy_rates_from_pos error ({mt5_sym} {timeframe}): {exc}")
            return []

    def estimate_order_risk(
        self,
        symbol: str,
        side: str,
        sl_price: float,
        tp_price: float,
        target_risk_usd: float,
    ) -> Dict[str, Any]:
        """
        Pre-trade exact risk & spread check using Exness MT5 order_calc_profit().
        Returns exact volume, actual USD risk at SL, actual USD reward at TP, and live spread.
        """
        if not self.ensure_connected():
            return {"ok": False, "error": "MT5 chưa kết nối"}

        mt5_sym = EXNESS_SYMBOL_MAP.get(symbol)
        if not mt5_sym:
            return {"ok": False, "error": f"Không có mã MT5 cho {symbol}"}

        mt5.symbol_select(mt5_sym, True)
        info = mt5.symbol_info(mt5_sym)
        tick = mt5.symbol_info_tick(mt5_sym)
        if info is None or tick is None:
            return {"ok": False, "error": f"Không lấy được báo giá MT5 cho {mt5_sym}"}

        order_type = mt5.ORDER_TYPE_BUY if side == "BUY" else mt5.ORDER_TYPE_SELL
        price = float(tick.ask) if side == "BUY" else float(tick.bid)
        if price <= 0:
            return {"ok": False, "error": f"Thị trường {mt5_sym} hiện chưa có giá"}

        live_spread = max(0.0, float(tick.ask) - float(tick.bid))
        sl_dist = abs(price - sl_price)
        contract_size = float(info.trade_contract_size or 1.0)
        vol_min = float(info.volume_min or 0.01)
        vol_max = float(info.volume_max or 10.0)
        vol_step = float(info.volume_step or 0.01)

        # Compute exact USD risk for 1 vol_min via MT5 broker formula (handles FX quote conversion!)
        min_sl_profit = mt5.order_calc_profit(order_type, mt5_sym, vol_min, price, sl_price)
        if min_sl_profit is not None and abs(float(min_sl_profit)) > 1e-6:
            risk_per_min_vol = abs(float(min_sl_profit))
            raw_vol = (target_risk_usd / risk_per_min_vol) * vol_min
        else:
            raw_vol = target_risk_usd / max(sl_dist * contract_size, 1e-6)

        steps = round(raw_vol / vol_step)
        volume = max(vol_min, min(vol_max, round(steps * vol_step, 4)))

        exact_sl_profit = mt5.order_calc_profit(order_type, mt5_sym, volume, price, sl_price)
        exact_tp_profit = mt5.order_calc_profit(order_type, mt5_sym, volume, price, tp_price)

        actual_risk_usd = (
            abs(float(exact_sl_profit))
            if exact_sl_profit is not None
            else round(sl_dist * contract_size * volume, 2)
        )
        actual_reward_usd = (
            abs(float(exact_tp_profit))
            if exact_tp_profit is not None
            else round(abs(tp_price - price) * contract_size * volume, 2)
        )

        return {
            "ok": True,
            "mt5_symbol": mt5_sym,
            "price": price,
            "volume": volume,
            "vol_min": vol_min,
            "live_spread": live_spread,
            "sl_dist": sl_dist,
            "actual_risk_usd": round(actual_risk_usd, 2),
            "actual_reward_usd": round(actual_reward_usd, 2),
        }

    def place_order(
        self,
        bot_id: int,
        symbol: str,
        side: str,
        sl_price: float,
        tp_price: float,
        risk_usd: float,
        volume_override: Optional[float] = None,
    ) -> Dict[str, Any]:
        """Send a real order to local Exness MT5 Demo terminal with bot-specific Magic Number."""
        if not self.ensure_connected():
            return {"ok": False, "error": "MT5 chưa kết nối"}

        acc = mt5.account_info()
        term = mt5.terminal_info()
        if acc is None or term is None:
            return {"ok": False, "error": "MT5 chưa đăng nhập"}
        if acc.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
            return {"ok": False, "error": "Khóa an toàn: chỉ cho phép gửi lệnh lên tài khoản Demo"}
        if not term.trade_allowed:
            return {"ok": False, "error": "Nút Algo Trading trên MT5 đang tắt"}

        mt5_sym = EXNESS_SYMBOL_MAP.get(symbol)
        if not mt5_sym:
            return {"ok": False, "error": f"Không có mã MT5 tương ứng cho {symbol}"}

        mt5.symbol_select(mt5_sym, True)
        info = mt5.symbol_info(mt5_sym)
        tick = mt5.symbol_info_tick(mt5_sym)
        if info is None or tick is None:
            return {"ok": False, "error": f"Không lấy được báo giá MT5 cho {mt5_sym}"}

        order_type = mt5.ORDER_TYPE_BUY if side == "BUY" else mt5.ORDER_TYPE_SELL
        price = float(tick.ask) if side == "BUY" else float(tick.bid)
        if price <= 0:
            return {"ok": False, "error": f"Thị trường {mt5_sym} hiện chưa có giá (có thể đang đóng cửa)"}

        # Calculate volume respecting Exness min_vol / step / contract_size
        sl_dist = abs(price - sl_price)
        contract_size = float(info.trade_contract_size or 1.0)
        vol_min = float(info.volume_min or 0.01)
        vol_max = float(info.volume_max or 10.0)
        vol_step = float(info.volume_step or 0.01)
        if volume_override is not None and volume_override > 0:
            volume = max(vol_min, min(vol_max, round(float(volume_override), 4)))
        else:
            raw_vol = risk_usd / max(sl_dist * contract_size, 1e-6)
            steps = round(raw_vol / vol_step)
            volume = max(vol_min, min(vol_max, round(steps * vol_step, 4)))

        digits = int(info.digits)
        request = {
            "action": mt5.TRADE_ACTION_DEAL,
            "symbol": mt5_sym,
            "volume": volume,
            "type": order_type,
            "price": round(price, digits),
            "sl": round(sl_price, digits),
            "tp": round(tp_price, digits),
            "deviation": 30,
            "magic": MAGIC_BASE + int(bot_id),
            "comment": f"EXAlgo-B{bot_id}",
            "type_time": mt5.ORDER_TIME_GTC,
            "type_filling": mt5.ORDER_FILLING_IOC,
        }

        res = mt5.order_send(request)
        if res is None:
            return {"ok": False, "error": f"mt5.order_send lỗi: {mt5.last_error()}"}
        if res.retcode != mt5.TRADE_RETCODE_DONE:
            # Retry with FOK if IOC unsupported
            request["type_filling"] = mt5.ORDER_FILLING_FOK
            res = mt5.order_send(request)
        if res is None or res.retcode != mt5.TRADE_RETCODE_DONE:
            code = res.retcode if res else -1
            comment = res.comment if res else str(mt5.last_error())
            return {"ok": False, "error": f"MT5 từ chối lệnh (code {code}): {comment}"}

        return {
            "ok": True,
            "ticket": int(res.order),
            "mt5_symbol": mt5_sym,
            "volume": volume,
            "price": float(res.price or price),
        }

    def get_open_positions(self) -> List[Dict[str, Any]]:
        if not self.ensure_connected():
            return []
        positions = mt5.positions_get()
        if not positions:
            return []
        output: List[Dict[str, Any]] = []
        for p in positions:
            output.append(
                {
                    "ticket": int(p.ticket),
                    "symbol": p.symbol,
                    "magic": int(p.magic),
                    "bot_id": int(p.magic) - MAGIC_BASE if int(p.magic) > MAGIC_BASE else 0,
                    "side": "BUY" if p.type == mt5.POSITION_TYPE_BUY else "SELL",
                    "volume": float(p.volume),
                    "price_open": float(p.price_open),
                    "price_current": float(p.price_current),
                    "sl": float(p.sl),
                    "tp": float(p.tp),
                    "profit": round(float(p.profit), 2),
                    "comment": p.comment,
                }
            )
        return output

    def close_position(self, ticket: int, reason: str = "EXAlgo-Close") -> Dict[str, Any]:
        if not self.ensure_connected():
            return {"ok": False, "error": "MT5 chưa kết nối"}
        positions = mt5.positions_get(ticket=int(ticket))
        if not positions:
            return {"ok": True, "already_closed": True}
        p = positions[0]
        tick = mt5.symbol_info_tick(p.symbol)
        if tick is None:
            return {"ok": False, "error": "Không lấy được giá đóng MT5"}
        close_type = mt5.ORDER_TYPE_SELL if p.type == mt5.POSITION_TYPE_BUY else mt5.ORDER_TYPE_BUY
        price = float(tick.bid) if p.type == mt5.POSITION_TYPE_BUY else float(tick.ask)
        req = {
            "action": mt5.TRADE_ACTION_DEAL,
            "symbol": p.symbol,
            "volume": p.volume,
            "type": close_type,
            "position": p.ticket,
            "price": price,
            "deviation": 30,
            "magic": p.magic,
            "comment": reason[:28],
            "type_time": mt5.ORDER_TIME_GTC,
            "type_filling": mt5.ORDER_FILLING_IOC,
        }
        res = mt5.order_send(req)
        if res is None or res.retcode != mt5.TRADE_RETCODE_DONE:
            req["type_filling"] = mt5.ORDER_FILLING_FOK
            res = mt5.order_send(req)
        if res is None or res.retcode != mt5.TRADE_RETCODE_DONE:
            return {"ok": False, "error": str(res.comment if res else mt5.last_error())}
        return {"ok": True, "price": float(res.price or price)}

    def modify_sl_tp(self, ticket: int, sl: float, tp: float) -> bool:
        if not self.ensure_connected():
            return False
        positions = mt5.positions_get(ticket=int(ticket))
        if not positions:
            return False
        p = positions[0]
        info = mt5.symbol_info(p.symbol)
        digits = int(info.digits) if info else 2
        req = {
            "action": mt5.TRADE_ACTION_SLTP,
            "symbol": p.symbol,
            "position": p.ticket,
            "sl": round(sl, digits),
            "tp": round(tp, digits),
        }
        res = mt5.order_send(req)
        return bool(res and res.retcode == mt5.TRADE_RETCODE_DONE)

    def get_position_close_info(self, ticket: int) -> Optional[Dict[str, Any]]:
        if not self.ensure_connected():
            return None
        deals = mt5.history_deals_get(position=int(ticket))
        if not deals:
            return None
        # Find closing deal (entry == DEAL_ENTRY_OUT or last deal)
        out_deals = [d for d in deals if d.entry in (mt5.DEAL_ENTRY_OUT, mt5.DEAL_ENTRY_OUT_BY)]
        target = out_deals[-1] if out_deals else deals[-1]
        net_profit = float(target.profit) + float(target.commission) + float(target.swap)
        reason_map = {
            mt5.DEAL_REASON_SL: "SL_HIT",
            mt5.DEAL_REASON_TP: "TP_HIT",
            mt5.DEAL_REASON_SO: "STOP_OUT",
        }
        close_reason = reason_map.get(target.reason, "EXNESS_CLOSED")
        return {
            "exit_price": float(target.price),
            "pnl_usd": round(net_profit, 2),
            "close_reason": close_reason,
            "closed_at": int(target.time),
        }


mt5_broker = MT5BrokerService()
