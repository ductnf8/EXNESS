import asyncio
import hashlib
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from typing import Any, Dict, List, Optional, Tuple

import httpx

from app.intel_db import query_news_items, upsert_news_items

VN_TZ = timezone(timedelta(hours=7))

RSS_SOURCES: List[Tuple[str, str, List[str]]] = [
    ("OilPrice", "https://oilprice.com/rss/main", ["USOIL"]),
    ("EIA Energy", "https://www.eia.gov/rss/todayinenergy.xml", ["USOIL"]),
    ("FXStreet News", "https://www.fxstreet.com/rss/news", []),
    ("FXStreet Analysis", "https://www.fxstreet.com/rss/analysis", []),
    ("ForexLive", "https://www.forexlive.com/feed/news", []),
    ("Investing Forex", "https://www.investing.com/rss/news_1.rss", []),
    ("Investing Commodities", "https://www.investing.com/rss/news_11.rss", []),
    ("CNBC Markets", "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258", []),
    ("MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_topstories", []),
    ("CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/", ["BTC/USD", "ETH/USD"]),
    ("Cointelegraph", "https://cointelegraph.com/rss", ["BTC/USD", "ETH/USD", "SOL/USD"]),
    ("The Block", "https://www.theblock.co/rss.xml", ["BTC/USD", "ETH/USD", "SOL/USD"]),
    ("Decrypt", "https://decrypt.co/feed", ["BTC/USD", "ETH/USD", "SOL/USD"]),
]

FOREXFACTORY_CALENDAR_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"
FEAR_GREED_URL = "https://api.alternative.me/fng/?limit=7"

SYMBOL_KEYWORDS: Dict[str, List[str]] = {
    "USOIL": ["oil", "wti", "crude", "brent", "opec", "petroleum", "barrel", "eia", "gasoline", "refinery"],
    "XAU/USD": ["gold", "xau", "xau/usd", "xauusd", "bullion", "precious metal"],
    "XAG/USD": ["silver", "xag", "xag/usd", "xagusd"],
    "BTC/USD": ["bitcoin", "btc", "btc/usd", "btcusd", "satoshi", "halving"],
    "ETH/USD": ["ethereum", "eth", "eth/usd", "ethusd", "ether", "vitalik"],
    "SOL/USD": ["solana", "sol/usd", "solusd"],
    "EUR/USD": ["eur/usd", "eurusd", "euro", "ecb", "eurozone", "lagarde"],
    "GBP/USD": ["gbp/usd", "gbpusd", "pound", "sterling", "boe", "bank of england", "uk inflation"],
    "USD/JPY": ["usd/jpy", "usdjpy", "yen", "boj", "bank of japan", "ueda"],
    "NAS100": ["nasdaq", "nas100", "ustec", "tech stock", "tech stocks", "s&p 500", "wall street", "dow jones", "ai stock", "nvidia", "us stocks", "equities"],
    "MACRO": ["fed", "fomc", "cpi", "inflation", "nfp", "payroll", "interest rate", "treasury", "dollar", "dxy", "gdp", "recession", "tariff", "powell"],
}

# Idioms/false-positives stripped before keyword matching (e.g. "silver lining" != XAG/USD)
FALSE_POSITIVE_PHRASES = [
    "silver lining",
    "gold medal",
    "golden age",
    "golden cross",
    "oil painting",
    "olive oil",
    "palm oil",
    "cooking oil",
    "soybean oil",
]

# Pre-compiled word-boundary regexes for exact symbol matching
SYMBOL_PATTERNS: Dict[str, List[re.Pattern]] = {
    sym: [re.compile(r"(?<![a-z0-9])" + re.escape(kw) + r"(?![a-z0-9])") for kw in kws]
    for sym, kws in SYMBOL_KEYWORDS.items()
}

BULLISH_WORDS = [
    "surge", "rally", "soar", "jump", "gain", "rise", "rising", "bullish", "breakout",
    "high", "higher", "record", "optimism", "strong", "rebound", "recover", "buy",
    "upside", "boost", "climb", "upgrade", "outperform", "cut supply", "tight supply",
    "rate cut", "dovish", "inflow", "accumulate", "support holds",
]

BEARISH_WORDS = [
    "drop", "fall", "falling", "plunge", "crash", "slump", "decline", "bearish", "selloff",
    "sell-off", "low", "lower", "weak", "recession", "fear", "risk", "downside", "tumble",
    "slide", "retreat", "pressure", "oversupply", "glut", "inventory build", "rate hike",
    "hawkish", "outflow", "warning", "resistance", "liquidation", "warns",
]

HTML_TAG_RE = re.compile(r"<[^>]+>")


def _clean_text(text: Optional[str]) -> str:
    if not text:
        return ""
    cleaned = HTML_TAG_RE.sub(" ", text)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:450]


def _parse_pub_date(raw: Optional[str]) -> int:
    if not raw:
        return int(time.time())
    try:
        dt = parsedate_to_datetime(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(dt.astimezone(timezone.utc).timestamp())
    except Exception:
        try:
            dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return int(dt.astimezone(timezone.utc).timestamp())
        except Exception:
            return int(time.time())


def detect_symbols(title: str, summary: str, default_symbols: List[str], source: str = "") -> List[str]:
    text = f"{title} {summary}".lower()
    for phrase in FALSE_POSITIVE_PHRASES:
        if phrase in text:
            text = text.replace(phrase, " ")
    found: List[str] = []
    for sym, patterns in SYMBOL_PATTERNS.items():
        if any(p.search(text) for p in patterns):
            found.append(sym)
    if not found and default_symbols:
        found.extend(default_symbols)
    if not found:
        # Drop non-market / agriculture / weather / personal-finance noise from broad feeds
        if source in ("MarketWatch", "CNBC Markets", "Investing Commodities"):
            return []
        found.append("MACRO")
    # Preserve order & deduplicate
    return list(dict.fromkeys(found))


def score_article_lexicon(title: str, summary: str) -> Tuple[float, str]:
    text = f"{title} {title} {summary}".lower()  # title weighted 2x
    bull = sum(1 for w in BULLISH_WORDS if w in text)
    bear = sum(1 for w in BEARISH_WORDS if w in text)
    if bull == 0 and bear == 0:
        return 0.0, "NEUTRAL"
    raw = (bull - bear) / max(bull + bear, 2) * 100.0
    score = max(-100.0, min(100.0, round(raw, 1)))
    if score >= 15:
        return score, "BULLISH"
    if score <= -15:
        return score, "BEARISH"
    return score, "NEUTRAL"


class NewsIntelService:
    def __init__(self) -> None:
        self._last_news_fetch: float = 0.0
        self._last_calendar_fetch: float = 0.0
        self._last_fng_fetch: float = 0.0
        self._calendar_cache: List[Dict[str, Any]] = []
        self._fng_cache: List[Dict[str, Any]] = []
        self._source_backoff_until: Dict[str, float] = {}

    async def _fetch_single_rss(
        self, client: httpx.AsyncClient, source: str, url: str, default_syms: List[str]
    ) -> List[Dict[str, Any]]:
        now_f = time.time()
        if now_f < self._source_backoff_until.get(source, 0.0):
            return []
        try:
            resp = await client.get(url)
            if resp.status_code == 429:
                # Per-source 20-minute backoff on rate-limit (e.g. CoinDesk) without slowing other 12 sources
                self._source_backoff_until[source] = now_f + 1200.0
                print(f"[NewsIntel] {source} rate-limited (429) — backing off 20m.")
                return []
            resp.raise_for_status()
            root = ET.fromstring(resp.text)
        except Exception as exc:
            print(f"[NewsIntel] RSS fetch failed ({source}): {exc}")
            return []

        items: List[Dict[str, Any]] = []
        now = int(time.time())

        # Support RSS 2.0 <item> and Atom <entry>
        entries = root.findall(".//item")
        is_atom = False
        if not entries:
            entries = root.findall(".//{http://www.w3.org/2005/Atom}entry")
            is_atom = True

        for entry in entries[:20]:
            if is_atom:
                title = _clean_text(entry.findtext("{http://www.w3.org/2005/Atom}title"))
                summary = _clean_text(
                    entry.findtext("{http://www.w3.org/2005/Atom}summary")
                    or entry.findtext("{http://www.w3.org/2005/Atom}content")
                )
                link_el = entry.find("{http://www.w3.org/2005/Atom}link")
                link = link_el.attrib.get("href", "") if link_el is not None else ""
                pub_raw = (
                    entry.findtext("{http://www.w3.org/2005/Atom}published")
                    or entry.findtext("{http://www.w3.org/2005/Atom}updated")
                )
            else:
                title = _clean_text(entry.findtext("title"))
                summary = _clean_text(entry.findtext("description"))
                link = (entry.findtext("link") or "").strip()
                pub_raw = entry.findtext("pubDate")

            if not title or not link:
                continue

            item_id = hashlib.sha256(f"{source}:{link}".encode("utf-8")).hexdigest()[:20]
            pub_ts = _parse_pub_date(pub_raw)
            syms = detect_symbols(title, summary, default_syms, source=source)
            if not syms:
                continue
            score, label = score_article_lexicon(title, summary)

            items.append(
                {
                    "id": item_id,
                    "source": source,
                    "title": title,
                    "summary": summary,
                    "url": link,
                    "published_at": pub_ts,
                    "symbols": syms,
                    "sentiment_score": score,
                    "sentiment_label": label,
                    "fetched_at": now,
                }
            )
        return items

    async def refresh_news(self, force: bool = False) -> List[Dict[str, Any]]:
        now = time.time()
        if not force and (now - self._last_news_fetch < 210):
            return query_news_items(limit=60)

        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            "Accept": "application/rss+xml, application/xml, text/xml, */*",
        }
        async with httpx.AsyncClient(timeout=12.0, follow_redirects=True, headers=headers) as client:
            tasks = [
                self._fetch_single_rss(client, source, url, default_syms)
                for source, url, default_syms in RSS_SOURCES
            ]
            results = await asyncio.gather(*tasks, return_exceptions=True)

        collected: List[Dict[str, Any]] = []
        for res in results:
            if isinstance(res, list):
                collected.extend(res)

        if collected:
            upsert_news_items(collected)
            self._last_news_fetch = now

        return query_news_items(limit=60)

    async def get_news(self, symbol: Optional[str] = None, limit: int = 40) -> List[Dict[str, Any]]:
        await self.refresh_news(force=False)
        return query_news_items(symbol=symbol, limit=limit)

    async def get_economic_calendar(self, force: bool = False) -> List[Dict[str, Any]]:
        now = time.time()
        if not force and self._calendar_cache and (now - self._last_calendar_fetch < 900):
            return self._calendar_cache

        headers = {"User-Agent": "Mozilla/5.0"}
        try:
            async with httpx.AsyncClient(timeout=12.0, headers=headers) as client:
                resp = await client.get(FOREXFACTORY_CALENDAR_URL)
                resp.raise_for_status()
                raw = resp.json()

            events: List[Dict[str, Any]] = []
            for idx, ev in enumerate(raw):
                date_str = ev.get("date", "")
                ts = 0
                vn_label = date_str
                try:
                    dt = datetime.fromisoformat(date_str)
                    if dt.tzinfo is None:
                        dt = dt.replace(tzinfo=timezone.utc)
                    ts = int(dt.astimezone(timezone.utc).timestamp())
                    vn_label = dt.astimezone(VN_TZ).strftime("%d/%m %H:%M")
                except Exception:
                    pass

                impact = ev.get("impact", "Low")
                events.append(
                    {
                        "id": f"ff-{idx}-{ts}",
                        "title": ev.get("title", ""),
                        "country": ev.get("country", ""),
                        "impact": impact,
                        "timestamp": ts,
                        "datetime_vn": vn_label,
                        "forecast": ev.get("forecast", "") or "—",
                        "previous": ev.get("previous", "") or "—",
                        "is_upcoming_high": impact == "High" and (ts - now) > -1800 and (ts - now) < 86400,
                    }
                )
            events.sort(key=lambda x: x["timestamp"])
            self._calendar_cache = events
            self._last_calendar_fetch = now
        except Exception as exc:
            print(f"[NewsIntel] ForexFactory calendar error: {exc}")

        return self._calendar_cache

    async def get_fear_greed(self, force: bool = False) -> List[Dict[str, Any]]:
        now = time.time()
        if not force and self._fng_cache and (now - self._last_fng_fetch < 1800):
            return self._fng_cache
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(FEAR_GREED_URL)
                resp.raise_for_status()
                data = resp.json().get("data", [])
            parsed: List[Dict[str, Any]] = []
            for row in reversed(data):
                ts = int(row.get("timestamp", 0))
                vn_date = datetime.fromtimestamp(ts, tz=VN_TZ).strftime("%d/%m") if ts else ""
                parsed.append(
                    {
                        "value": int(row.get("value", 50)),
                        "classification": row.get("value_classification", "Neutral"),
                        "timestamp": ts,
                        "date_vn": vn_date,
                    }
                )
            self._fng_cache = parsed
            self._last_fng_fetch = now
        except Exception as exc:
            print(f"[NewsIntel] Fear & Greed error: {exc}")
        return self._fng_cache


news_service = NewsIntelService()
