from dataclasses import dataclass
from typing import Dict, List


@dataclass(frozen=True)
class SymbolConfig:
    symbol: str           # Display symbol, e.g. "USOIL", "XAU/USD"
    name: str             # Vietnamese/English readable name
    category: str         # "Hàng hóa" | "Crypto" | "Forex" | "Chỉ số"
    provider: str         # "binance" | "yahoo"
    provider_symbol: str  # Underlying ticker, e.g. "BTCUSDT", "CL=F"
    decimals: int         # Price precision


TOP_SYMBOLS: List[SymbolConfig] = [
    SymbolConfig("USOIL", "Dầu thô WTI", "Hàng hóa", "yahoo", "CL=F", 2),
    SymbolConfig("XAU/USD", "Vàng (Gold)", "Hàng hóa", "yahoo", "GC=F", 2),
    SymbolConfig("BTC/USD", "Bitcoin", "Crypto", "binance", "BTCUSDT", 2),
    SymbolConfig("ETH/USD", "Ethereum", "Crypto", "binance", "ETHUSDT", 2),
    SymbolConfig("EUR/USD", "Euro / USD", "Forex", "yahoo", "EURUSD=X", 5),
    SymbolConfig("GBP/USD", "Bảng Anh / USD", "Forex", "yahoo", "GBPUSD=X", 5),
    SymbolConfig("USD/JPY", "USD / Yên Nhật", "Forex", "yahoo", "JPY=X", 3),
    SymbolConfig("NAS100", "Nasdaq 100", "Chỉ số", "yahoo", "NQ=F", 2),
    SymbolConfig("XAG/USD", "Bạc (Silver)", "Hàng hóa", "yahoo", "SI=F", 3),
    SymbolConfig("SOL/USD", "Solana", "Crypto", "binance", "SOLUSDT", 2),
]

SYMBOL_MAP: Dict[str, SymbolConfig] = {s.symbol: s for s in TOP_SYMBOLS}

# Allowed timeframes across API
SUPPORTED_TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d"]

# Vietnam timezone offset in seconds (UTC+7)
VN_TZ_OFFSET_SECONDS = 7 * 3600
