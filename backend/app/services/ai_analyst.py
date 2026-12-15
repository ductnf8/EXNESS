import json
import os
import time
from collections import defaultdict
from typing import Any, Dict, List, Optional

import httpx
from dotenv import load_dotenv

from app.bot_db import get_source_weights_map
from app.config import SYMBOL_MAP
from app.intel_db import (
    get_latest_sentiment,
    get_sentiment_history,
    get_setting,
    save_sentiment_snapshot,
    set_setting,
)
from app.services.news_intel import news_service

load_dotenv()

DEFAULT_GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite")
FALLBACK_GEMINI_MODELS = [
    "gemini-3.1-flash-lite",
    "gemini-flash-latest",
    "gemini-3.8-flash",
]
GEMINI_ENDPOINT_TMPL = (
    "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
)


class AIAnalystService:
    def get_api_key(self) -> str:
        db_key = get_setting("gemini_api_key")
        if db_key and db_key.strip():
            return db_key.strip()
        return (os.getenv("GEMINI_API_KEY") or "").strip()

    def get_model_name(self) -> str:
        db_model = get_setting("gemini_model")
        if db_model and db_model.strip():
            return db_model.strip()
        return DEFAULT_GEMINI_MODEL

    def save_config(self, api_key: str, model_name: Optional[str] = None) -> None:
        set_setting("gemini_api_key", api_key.strip())
        if model_name and model_name.strip():
            set_setting("gemini_model", model_name.strip())

    def get_status(self) -> Dict[str, Any]:
        key = self.get_api_key()
        masked = f"{key[:6]}...{key[-4:]}" if len(key) > 12 else ("***" if key else "")
        return {
            "configured": bool(key),
            "masked_key": masked,
            "model": self.get_model_name(),
        }

    def _compute_source_breakdown(self, articles: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        grouped: Dict[str, List[float]] = defaultdict(list)
        for a in articles:
            grouped[a["source"]].append(float(a.get("sentiment_score", 0.0)))
        breakdown: List[Dict[str, Any]] = []
        for src, scores in grouped.items():
            avg = round(sum(scores) / len(scores), 1)
            stance = "BULLISH" if avg >= 15 else ("BEARISH" if avg <= -15 else "NEUTRAL")
            breakdown.append(
                {
                    "source": src,
                    "score": avg,
                    "count": len(scores),
                    "stance": stance,
                }
            )
        breakdown.sort(key=lambda x: x["count"], reverse=True)
        return breakdown

    def _build_fallback_analysis(
        self,
        symbol: str,
        articles: List[Dict[str, Any]],
        high_events: List[Dict[str, Any]],
        reason: str = "",
    ) -> Dict[str, Any]:
        cfg = SYMBOL_MAP[symbol]
        if not articles:
            return {
                "symbol": symbol,
                "timestamp": int(time.time()),
                "score": 0.0,
                "stance": "NEUTRAL",
                "confidence": 30,
                "bullish_pct": 33,
                "bearish_pct": 33,
                "neutral_pct": 34,
                "summary_vi": f"Chưa có nhiều tin tức mới dành riêng cho {symbol} ({cfg.name}). Thị trường đang ở trạng thái trung lập.",
                "key_drivers": ["Chưa ghi nhận tin tức đột biến mới cho mã này."],
                "risk_warning": self._format_risk_warning(high_events),
                "source_breakdown": [],
                "used_gemini": False,
                "model_name": f"Lexicon Engine{f' ({reason})' if reason else ''}",
            }

        weights = get_source_weights_map()
        weighted_sum = 0.0
        total_weight = 0.0
        for a in articles:
            w = float(weights.get(a.get("source", ""), 1.0))
            weighted_sum += float(a.get("sentiment_score", 0.0)) * w
            total_weight += w
        avg_score = round(weighted_sum / max(total_weight, 1e-6), 1)
        bull_cnt = sum(1 for a in articles if a.get("sentiment_label") == "BULLISH")
        bear_cnt = sum(1 for a in articles if a.get("sentiment_label") == "BEARISH")
        neut_cnt = len(articles) - bull_cnt - bear_cnt
        total = max(len(articles), 1)

        bull_pct = round(bull_cnt / total * 100)
        bear_pct = round(bear_cnt / total * 100)
        neut_pct = max(0, 100 - bull_pct - bear_pct)

        stance = "BULLISH" if avg_score >= 12 else ("BEARISH" if avg_score <= -12 else "NEUTRAL")
        confidence = min(85, max(35, int(40 + abs(avg_score) * 0.6)))

        stance_vi = (
            "nghiêng về TĂNG (Bullish)"
            if stance == "BULLISH"
            else ("nghiêng về GIẢM (Bearish)" if stance == "BEARISH" else "TRUNG LẬP (Chờ xác nhận)")
        )
        summary_vi = (
            f"Tổng hợp từ {len(articles)} bài tin/nhận định gần nhất cho {symbol} ({cfg.name}): "
            f"tâm lý thị trường hiện {stance_vi} với điểm tổng hợp {avg_score:+.1f}/100 "
            f"({bull_pct}% Mua, {bear_pct}% Bán, {neut_pct}% Trung lập). "
            f"Gắn Google AI Studio API Key để bật phân tích chuyên sâu bằng Gemini."
        )

        top_drivers = [f"[{a['source']}] {a['title']}" for a in articles[:3]]
        return {
            "symbol": symbol,
            "timestamp": int(time.time()),
            "score": avg_score,
            "stance": stance,
            "confidence": confidence,
            "bullish_pct": bull_pct,
            "bearish_pct": bear_pct,
            "neutral_pct": neut_pct,
            "summary_vi": summary_vi,
            "key_drivers": top_drivers,
            "risk_warning": self._format_risk_warning(high_events),
            "source_breakdown": self._compute_source_breakdown(articles),
            "used_gemini": False,
            "model_name": f"Lexicon Engine{f' ({reason})' if reason else ''}",
        }

    def _format_risk_warning(self, high_events: List[Dict[str, Any]]) -> str:
        if not high_events:
            return ""
        top = high_events[:2]
        items = ", ".join(f"{e['title']} ({e['country']} - {e['datetime_vn']})" for e in top)
        return f"Cảnh báo tin mạnh sắp ra (News Guard): {items}. Biến động mạnh, cần thận trọng giãn spread."

    async def _call_gemini(
        self,
        symbol: str,
        articles: List[Dict[str, Any]],
        high_events: List[Dict[str, Any]],
        api_key: str,
        model_name: str,
    ) -> Dict[str, Any]:
        cfg = SYMBOL_MAP[symbol]
        weights = get_source_weights_map()
        has_custom_weights = any(abs(w - 1.0) >= 0.05 for w in weights.values())
        now_ts = int(time.time())
        def _age_label(pub_ts: int) -> str:
            diff = max(0, now_ts - pub_ts)
            if diff < 3600:
                return f"{max(1, diff // 60)}p trước"
            if diff < 86400:
                return f"{diff // 3600}h trước"
            return f"{diff // 86400} ngày trước"

        news_lines = "\n".join(
            f"- [{a['source']} | {_age_label(int(a.get('published_at') or now_ts))} | trọng số {weights.get(a['source'], 1.0):.2f}x] {a['title']} | {a.get('summary', '')[:160]}"
            for a in articles[:25]
        )
        freshness_guidance = (
            "\nLƯU Ý ĐỘ TƯƠI CỦA TIN: Mỗi bài báo có gắn thời gian đăng (VD: 10p trước, 14h trước). Ưu tiên trọng số cao hơn cho tin mới (< 2 giờ) vì tin cũ (> 8 giờ) phần lớn đã phản ánh vào giá."
        )
        weight_guidance = (
            "\nLƯU Ý TRỌNG SỐ NGUỒN TIN: Mỗi bài báo có gắn trọng số tin cậy lịch sử (mặc định 1.00x; >1.00x là nguồn có Profit Factor tốt, <1.00x là nguồn kém chính xác hơn). Khi các nguồn mâu thuẫn, ưu tiên nguồn có trọng số cao hơn."
            if has_custom_weights
            else ""
        )
        weight_guidance = freshness_guidance + weight_guidance
        cal_lines = (
            "\n".join(
                f"- {e['datetime_vn']} | {e['country']} | {e['title']} (Forecast: {e['forecast']}, Prev: {e['previous']})"
                for e in high_events[:6]
            )
            or "Không có tin đỏ lớn trong 24h tới."
        )

        prompt = f"""Bạn là chuyên gia phân tích thị trường tài chính (Forex, Hàng hóa, Crypto).
Hãy đọc các tin tức và nhận định chuyên gia dưới đây cho mã {symbol} ({cfg.name}), kết hợp lịch kinh tế sắp tới, và trả về DUY NHẤT một JSON object hợp lệ (không markdown, không giải thích ngoài JSON) theo đúng schema sau:
{{
  "score": <số nguyên từ -100 đến 100; âm = giảm, dương = tăng>,
  "stance": "<BULLISH | BEARISH | NEUTRAL>",
  "confidence": <số nguyên 0..100>,
  "bullish_pct": <số nguyên 0..100>,
  "bearish_pct": <số nguyên 0..100>,
  "neutral_pct": <số nguyên 0..100, sao cho bullish_pct + bearish_pct + neutral_pct = 100>,
  "summary_vi": "<Tóm tắt bức tranh thị trường và nhận định chuyên gia bằng tiếng Việt, 2-3 câu ngắn gọn, sắc bén>",
  "key_drivers": ["<Động lực chính 1 bằng tiếng Việt>", "<Động lực chính 2>", "<Động lực chính 3>"],
  "risk_warning": "<Cảnh báo rủi ro tin mạnh bằng tiếng Việt nếu có, hoặc chuỗi rỗng>"
}}

TIN TỨC & NHẬN ĐỊNH GẦN NHẤT:
{news_lines}{weight_guidance}

LỊCH KINH TẾ TÁC ĐỘNG MẠNH (GIỜ VN):
{cal_lines}
"""

        candidates = list(dict.fromkeys([model_name] + FALLBACK_GEMINI_MODELS))
        payload = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.2,
                "responseMimeType": "application/json",
            },
        }
        data = None
        used_model = model_name
        last_exc: Optional[Exception] = None
        async with httpx.AsyncClient(timeout=25.0) as client:
            for m in candidates:
                try:
                    url = GEMINI_ENDPOINT_TMPL.format(model=m)
                    resp = await client.post(url, params={"key": api_key}, json=payload)
                    resp.raise_for_status()
                    data = resp.json()
                    used_model = m
                    break
                except Exception as exc:
                    last_exc = exc
                    continue

        if data is None:
            raise last_exc or RuntimeError("All Gemini models failed")

        raw_text = data["candidates"][0]["content"]["parts"][0]["text"]
        parsed = json.loads(raw_text)

        score = max(-100.0, min(100.0, float(parsed.get("score", 0))))
        stance = str(parsed.get("stance", "NEUTRAL")).upper()
        if stance not in ("BULLISH", "BEARISH", "NEUTRAL"):
            stance = "BULLISH" if score >= 15 else ("BEARISH" if score <= -15 else "NEUTRAL")

        bull_pct = max(0, min(100, int(parsed.get("bullish_pct", 33))))
        bear_pct = max(0, min(100, int(parsed.get("bearish_pct", 33))))
        neut_pct = max(0, 100 - bull_pct - bear_pct)

        return {
            "symbol": symbol,
            "timestamp": int(time.time()),
            "score": round(score, 1),
            "stance": stance,
            "confidence": max(0, min(100, int(parsed.get("confidence", 65)))),
            "bullish_pct": bull_pct,
            "bearish_pct": bear_pct,
            "neutral_pct": neut_pct,
            "summary_vi": str(parsed.get("summary_vi", "")).strip(),
            "key_drivers": [str(x) for x in parsed.get("key_drivers", [])[:4]],
            "risk_warning": str(parsed.get("risk_warning", "")).strip()
            or self._format_risk_warning(high_events),
            "source_breakdown": self._compute_source_breakdown(articles),
            "used_gemini": True,
            "model_name": used_model,
        }

    async def analyze_symbol(self, symbol: str, force: bool = False) -> Dict[str, Any]:
        if symbol not in SYMBOL_MAP:
            raise ValueError(f"Unsupported symbol: {symbol}")

        latest = get_latest_sentiment(symbol)
        now = time.time()
        articles = await news_service.get_news(symbol=symbol, limit=30)

        # Event-Driven Cache:
        # - If a newer article arrived for this symbol -> allow Gemini re-analysis after 4 min (240s)
        # - If NO new article arrived -> reuse cache up to 30 min (1800s) to save free-tier quota
        if not force and latest:
            age_sec = now - float(latest["timestamp"])
            newest_pub = max((int(a.get("published_at") or 0) for a in articles), default=0)
            has_new_article = newest_pub > int(latest["timestamp"])
            if has_new_article:
                if age_sec < 240:
                    return latest
            else:
                if age_sec < 1800:
                    return latest

        calendar = await news_service.get_economic_calendar()
        high_events = [e for e in calendar if e.get("is_upcoming_high")]

        api_key = self.get_api_key()
        model_name = self.get_model_name()

        if api_key and articles:
            try:
                snapshot = await self._call_gemini(
                    symbol, articles, high_events, api_key, model_name
                )
            except Exception as exc:
                print(f"[AIAnalyst] Gemini error for {symbol}: {exc}")
                snapshot = self._build_fallback_analysis(
                    symbol, articles, high_events, reason="Gemini fallback"
                )
        else:
            snapshot = self._build_fallback_analysis(symbol, articles, high_events)

        return save_sentiment_snapshot(snapshot)

    def get_history(self, symbol: str, limit: int = 30) -> List[Dict[str, Any]]:
        return get_sentiment_history(symbol, limit=limit)

    async def review_closed_trades(self, trades: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Generate an objective, critical Post-Trade Review from recent closed trades via Gemini."""
        valid = [t for t in trades if t.get("close_reason") != "USER_RESET"][:25]
        if not valid:
            return {
                "overall_verdict": "Chưa có lệnh đã đóng nào để Gemini đánh giá.",
                "strengths": [],
                "weaknesses": [],
                "actionable_tips": ["Hãy để 5 Bot chạy và tích lũy tối thiểu 10–20 lệnh đóng rồi bấm đánh giá."],
                "trades_analyzed": 0,
                "used_gemini": False,
            }

        total = len(valid)
        wins = [t for t in valid if float(t.get("pnl_usd", 0)) > 0]
        losses = [t for t in valid if float(t.get("pnl_usd", 0)) < 0]
        net_pnl = round(sum(float(t.get("pnl_usd", 0)) for t in valid), 2)
        wr = round(len(wins) / total * 100.0, 1)
        g_win = sum(float(t.get("pnl_usd", 0)) for t in wins)
        g_loss = abs(sum(float(t.get("pnl_usd", 0)) for t in losses))
        pf = round(g_win / g_loss, 2) if g_loss > 0 else round(g_win, 2)

        lines = []
        for t in valid:
            lines.append(
                f"- #{t['id']} B{t['bot_id']} {t['side']} {t['symbol']} | PnL={float(t['pnl_usd']):+.2f}$ | "
                f"Lý do={t['close_reason']} | AI={t['ai_score']:+.1f} TA={t['ta_score']:+.1f} | Risk=${t['risk_usd']:.2f}"
            )
        trade_table = "\n".join(lines)

        api_key = self.get_api_key()
        if not api_key:
            return {
                "overall_verdict": f"Đã phân tích {total} lệnh gần nhất: WR {wr}%, PF {pf}, Tổng PnL {net_pnl:+.2f}$. Cần gắn Gemini API Key để nhận xét chuyên sâu.",
                "strengths": [f"Profit Factor đạt {pf}" if pf >= 1.0 else "Dữ liệu đang được ghi nhận đầy đủ."],
                "weaknesses": [f"Có {len(losses)} lệnh thua trong {total} lệnh gần nhất."],
                "actionable_tips": ["Gắn Gemini API Key ở trang Tin tức & AI để bật nhận xét chi tiết."],
                "trades_analyzed": total,
                "used_gemini": False,
            }

        prompt = f"""Bạn là chuyên gia quản trị rủi ro và giao dịch định lượng (Quant Risk Manager) cực kỳ thẳng thắn, có tư duy phản biện, không khen xã giao.
Hãy phân tích {total} lệnh đã đóng gần nhất dưới đây (WR={wr}%, PF={pf}, Tổng PnL={net_pnl:+.2f}$) và trả về DUY NHẤT 1 JSON object hợp lệ (không markdown):
{{
  "overall_verdict": "<Nhận xét tổng quan thẳng thắn bằng tiếng Việt, 2-3 câu>",
  "strengths": ["<Điểm mạnh thực sự 1>", "<Điểm mạnh 2>"],
  "weaknesses": ["<Lỗi/điểm yếu cụ thể 1 kèm mã/lệnh minh họa>", "<Điểm yếu 2>", "<Điểm yếu 3>"],
  "actionable_tips": ["<Đề xuất hành động thực tế 1 (chưa vội đổi tham số nếu mẫu nhỏ)>", "<Đề xuất 2>", "<Đề xuất 3>"]
}}

DANH SÁCH {total} LỆNH ĐÃ ĐÓNG GẦN NHẤT:
{trade_table}
"""
        candidates = list(dict.fromkeys([self.get_model_name()] + FALLBACK_GEMINI_MODELS))
        payload = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.25, "responseMimeType": "application/json"},
        }
        async with httpx.AsyncClient(timeout=25.0) as client:
            for m in candidates:
                try:
                    url = GEMINI_ENDPOINT_TMPL.format(model=m)
                    resp = await client.post(url, params={"key": api_key}, json=payload)
                    resp.raise_for_status()
                    raw_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
                    parsed = json.loads(raw_text)
                    return {
                        "overall_verdict": str(parsed.get("overall_verdict", "")).strip(),
                        "strengths": [str(x) for x in parsed.get("strengths", [])[:4]],
                        "weaknesses": [str(x) for x in parsed.get("weaknesses", [])[:4]],
                        "actionable_tips": [str(x) for x in parsed.get("actionable_tips", [])[:4]],
                        "trades_analyzed": total,
                        "win_rate": wr,
                        "profit_factor": pf,
                        "net_pnl": net_pnl,
                        "used_gemini": True,
                        "model_name": m,
                    }
                except Exception as exc:
                    print(f"[AIAnalyst] Post-trade review error ({m}): {exc}")
                    continue

        return {
            "overall_verdict": f"Tạm không gọi được Gemini ({total} lệnh: WR {wr}%, PF {pf}, PnL {net_pnl:+.2f}$). Vui lòng thử lại sau ít phút.",
            "strengths": [],
            "weaknesses": [],
            "actionable_tips": ["Thử bấm lại sau 1–2 phút."],
            "trades_analyzed": total,
            "used_gemini": False,
        }


ai_analyst = AIAnalystService()
