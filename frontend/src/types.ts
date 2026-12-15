export interface Ticker {
  symbol: string;
  name: string;
  category: string;
  provider: string;
  decimals: number;
  price: number | null;
  change_pct: number;
  high_24h: number | null;
  low_24h: number | null;
  updated_at: number;
}

export interface Candle {
  time: number; // Unix UTC seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CandlesResponse {
  symbol: string;
  name: string;
  category: string;
  decimals: number;
  timeframe: string;
  candles: Candle[];
}

export interface LookupResponse {
  symbol: string;
  name: string;
  decimals: number;
  target_timestamp: number;
  target_datetime_vn: string;
  timeframe: string;
  market_closed: boolean;
  note: string | null;
  closest_candle: Candle | null;
  candles: Candle[];
}

export interface Bookmark {
  id: number;
  symbol: string;
  target_timestamp: number;
  timeframe: string;
  price_open: number | null;
  price_high: number | null;
  price_low: number | null;
  price_close: number | null;
  note: string;
  created_at: number;
}

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';
export type ActiveTab = 'dashboard' | 'market' | 'bots' | 'intel' | 'timemachine';

export interface NewsItem {
  id: string;
  source: string;
  title: string;
  summary: string;
  url: string;
  published_at: number;
  symbols: string[];
  sentiment_score: number;
  sentiment_label: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

export interface CalendarEvent {
  id: string;
  title: string;
  country: string;
  impact: string;
  timestamp: number;
  datetime_vn: string;
  forecast: string;
  previous: string;
  is_upcoming_high: boolean;
}

export interface FearGreedPoint {
  value: number;
  classification: string;
  timestamp: number;
  date_vn: string;
}

export interface SourceBreakdown {
  source: string;
  score: number;
  count: number;
  stance: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

export interface SentimentSnapshot {
  id?: number;
  symbol: string;
  timestamp: number;
  score: number;
  stance: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  confidence: number;
  bullish_pct: number;
  bearish_pct: number;
  neutral_pct: number;
  summary_vi: string;
  key_drivers: string[];
  risk_warning: string;
  source_breakdown: SourceBreakdown[];
  used_gemini: boolean;
  model_name: string;
}

export interface AIStatus {
  configured: boolean;
  masked_key: string;
  model: string;
}

export interface AnalysisResponse {
  latest: SentimentSnapshot;
  history: SentimentSnapshot[];
  ai_status: AIStatus;
}

export interface BotInfo {
  id: number;
  name: string;
  symbol: string;
  start_hour: number;
  end_hour: number;
  enabled: boolean;
  initial_balance: number;
  balance: number;
  risk_pct: number;
  account_mode: 'CENT' | 'STANDARD';
  close_on_session_end: boolean;
  daily_max_loss_pct: number;
  timeframe: Timeframe;
  strategy_note: string;
  strategy_mode?: 'HYBRID_NEWS' | 'MOMENTUM_BREAKOUT';
  shadow_mode?: boolean;
  max_hold_hours?: number;
  last_scan_at: number;
  last_signal_summary: string;
  in_session: boolean;
  open_positions: number;
  floating_pnl_usd: number;
  equity: number;
  total_pnl_usd: number;
  total_pnl_pct: number;
  closed_trades: number;
  wins: number;
  losses: number;
  win_rate: number;
  profit_factor: number;
}

export interface NewsEvidenceItem {
  title: string;
  source: string;
  url: string;
  published_at: number;
  sentiment_score: number;
  sentiment_label: string;
}

export interface BotTrade {
  id: number;
  bot_id: number;
  symbol: string;
  side: 'BUY' | 'SELL';
  status: 'OPEN' | 'CLOSED';
  entry_price: number;
  sl_price: number;
  tp_price: number;
  exit_price: number | null;
  current_price?: number;
  position_size: number;
  risk_usd: number;
  spread_cost: number;
  pnl_usd: number;
  pnl_pct: number;
  floating_pnl_usd?: number;
  floating_pnl_pct?: number;
  close_reason: string;
  ta_score: number;
  ai_score: number;
  final_score: number;
  reason_summary: string;
  sources_used: string[];
  news_evidence?: NewsEvidenceItem[];
  breakeven_moved?: boolean;
  strategy_mode?: 'HYBRID_NEWS' | 'MOMENTUM_BREAKOUT';
  is_shadow?: boolean;
  opened_at: number;
  closed_at: number | null;
}

export interface BotLog {
  id: number;
  bot_id: number;
  timestamp: number;
  action: string;
  message: string;
}

export interface SourceSymbolStat {
  symbol: string;
  trades: number;
  wins: number;
  win_rate: number;
  profit_factor: number;
  pnl_usd: number;
}

export interface SourceAccuracy {
  source: string;
  trades: number;
  wins: number;
  win_rate: number;
  profit_factor?: number;
  pnl_usd: number;
  weight?: number;
  status?: 'COLLECTING' | 'NORMAL' | 'STRONG' | 'WARNING';
  warning_msg?: string;
  by_symbol?: SourceSymbolStat[];
}

export interface BotsOverviewResponse {
  vn_time_str: string;
  vn_hour: number;
  mt5_account?: {
    connected: boolean;
    execution_mode: 'PAPER' | 'MT5_DEMO';
    login?: number;
    server?: string;
    balance?: number;
    equity?: number;
    algo_trading_enabled?: boolean;
  };
  summary: {
    total_initial: number;
    total_balance: number;
    total_floating: number;
    total_equity: number;
    total_pnl_usd: number;
    total_pnl_pct: number;
    open_positions: number;
    closed_trades: number;
    win_rate: number;
    profit_factor: number;
    active_bots: number;
  };
  bots: BotInfo[];
  open_trades: BotTrade[];
  closed_trades: BotTrade[];
  shadow_open_trades?: BotTrade[];
  shadow_closed_trades?: BotTrade[];
  logs: BotLog[];
  source_accuracy: SourceAccuracy[];
  equity_curve: { timestamp: number; total_balance: number }[];
}
