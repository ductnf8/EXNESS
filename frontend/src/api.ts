import {
  AIStatus,
  AnalysisResponse,
  Bookmark,
  BotsOverviewResponse,
  CalendarEvent,
  CandlesResponse,
  FearGreedPoint,
  LookupResponse,
  NewsItem,
  Ticker,
  Timeframe,
} from './types';

export async function fetchSymbols(): Promise<Ticker[]> {
  const res = await fetch('/api/symbols');
  if (!res.ok) throw new Error('Không thể tải danh sách mã');
  const data = await res.json();
  return data.symbols;
}

export async function fetchCandles(
  symbol: string,
  timeframe: Timeframe,
  limit = 250
): Promise<CandlesResponse> {
  const params = new URLSearchParams({
    symbol,
    timeframe,
    limit: String(limit),
  });
  const res = await fetch(`/api/candles?${params.toString()}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || 'Không thể tải dữ liệu nến');
  }
  return res.json();
}

export async function lookupHistorical(
  symbol: string,
  datetimeVn: string,
  timeframe?: string
): Promise<LookupResponse> {
  const params = new URLSearchParams({
    symbol,
    datetime_vn: datetimeVn,
  });
  if (timeframe && timeframe !== 'auto') {
    params.set('timeframe', timeframe);
  }
  const res = await fetch(`/api/lookup?${params.toString()}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || 'Lỗi tra cứu dữ liệu lịch sử');
  }
  return res.json();
}

export async function fetchBookmarks(): Promise<Bookmark[]> {
  const res = await fetch('/api/bookmarks');
  if (!res.ok) throw new Error('Không thể tải danh sách mốc đã lưu');
  const data = await res.json();
  return data.bookmarks;
}

export async function createBookmark(payload: {
  symbol: string;
  target_timestamp: number;
  timeframe: string;
  price_open: number | null;
  price_high: number | null;
  price_low: number | null;
  price_close: number | null;
  note: string;
}): Promise<Bookmark> {
  const res = await fetch('/api/bookmarks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Không thể lưu mốc tra cứu');
  const data = await res.json();
  return data.bookmark;
}

export async function deleteBookmark(id: number): Promise<void> {
  const res = await fetch(`/api/bookmarks/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Không thể xóa mốc tra cứu');
}

export function formatVnDateTime(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function toVnInputValue(unixSeconds: number): string {
  // Format as YYYY-MM-DDTHH:MM in UTC+7
  const shifted = new Date((unixSeconds + 7 * 3600) * 1000);
  const yyyy = shifted.getUTCFullYear();
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mi = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
}

export function formatPrice(price: number | null | undefined, decimals = 2): string {
  if (price === null || price === undefined || Number.isNaN(price)) return '—';
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function calcSlTpUsd(trade: {
  side: 'BUY' | 'SELL';
  entry_price: number;
  sl_price: number;
  tp_price: number;
  position_size: number;
  spread_cost: number;
  risk_usd?: number;
  breakeven_moved?: boolean;
}): { slUsd: number; tpUsd: number } {
  const slDelta =
    trade.side === 'BUY'
      ? trade.sl_price - trade.entry_price
      : trade.entry_price - trade.sl_price;
  const tpDelta =
    trade.side === 'BUY'
      ? trade.tp_price - trade.entry_price
      : trade.entry_price - trade.tp_price;

  // Use exact MT5 risk_usd (from order_calc_profit) to derive exact USD-per-price-unit across all asset classes
  if (trade.risk_usd && trade.risk_usd > 0) {
    const slAbs = Math.abs(slDelta);
    const tpAbs = Math.abs(tpDelta);
    // When SL was moved to breakeven (+10% TP), original sl_dist ≈ tp_dist / 1.67
    const origSlDist =
      trade.breakeven_moved && slDelta >= 0 && tpAbs > 0
        ? tpAbs / 1.67
        : slAbs;
    if (origSlDist > 1e-9) {
      const usdPerUnit = trade.risk_usd / origSlDist;
      return {
        slUsd: Number((slDelta * usdPerUnit).toFixed(2)),
        tpUsd: Number((tpDelta * usdPerUnit).toFixed(2)),
      };
    }
  }

  const slGross = slDelta * trade.position_size;
  const tpGross = tpDelta * trade.position_size;
  return {
    slUsd: Number((slGross - trade.spread_cost).toFixed(2)),
    tpUsd: Number((tpGross - trade.spread_cost).toFixed(2)),
  };
}

export function formatSignedUsd(val: number): string {
  return `${val >= 0 ? '+' : '-'}$${Math.abs(val).toFixed(2)}`;
}

export function formatCloseReasonVi(
  reason: string,
  pnlUsd: number,
  breakevenMoved?: boolean
): { label: string; colorClass: string } {
  if (reason === 'TP_HIT') {
    return { label: 'Chốt lời (TP)', colorClass: 'text-terminal-up' };
  }
  if (
    reason === 'BREAKEVEN_EXIT' ||
    (reason === 'SL_HIT' && (breakevenMoved || Math.abs(pnlUsd) <= 0.02))
  ) {
    return { label: 'Hòa vốn (BE)', colorClass: 'text-terminal-accent' };
  }
  if (reason === 'SL_HIT') {
    return { label: 'Cắt lỗ (SL)', colorClass: 'text-terminal-down' };
  }
  if (reason === 'PRE_NEWS_EXIT') {
    return { label: 'Né bão tin Đỏ', colorClass: 'text-amber-300' };
  }
  if (reason === 'TIME_STOP') {
    return { label: 'Hết giờ giữ', colorClass: 'text-slate-300' };
  }
  if (reason === 'SESSION_END') {
    return { label: 'Hết ca Bot', colorClass: 'text-slate-300' };
  }
  if (reason === 'EXNESS_CLOSED') {
    return { label: 'Đóng trên Exness', colorClass: 'text-slate-300' };
  }
  return { label: reason || 'Đã đóng', colorClass: 'text-slate-400' };
}

// ---------------- Phase 2: Intelligence & AI APIs ----------------

export async function fetchIntelNews(
  symbol = 'ALL',
  limit = 40,
  refresh = false
): Promise<NewsItem[]> {
  const params = new URLSearchParams({
    symbol,
    limit: String(limit),
    refresh: String(refresh),
  });
  const res = await fetch(`/api/intel/news?${params.toString()}`);
  if (!res.ok) throw new Error('Không thể tải tin tức thị trường');
  const data = await res.json();
  return data.news;
}

export async function fetchEconomicCalendar(
  impact = 'ALL',
  refresh = false
): Promise<CalendarEvent[]> {
  const params = new URLSearchParams({
    impact,
    refresh: String(refresh),
  });
  const res = await fetch(`/api/intel/calendar?${params.toString()}`);
  if (!res.ok) throw new Error('Không thể tải lịch kinh tế');
  const data = await res.json();
  return data.events;
}

export async function fetchFearGreed(): Promise<FearGreedPoint[]> {
  const res = await fetch('/api/intel/fear-greed');
  if (!res.ok) throw new Error('Không thể tải chỉ số Fear & Greed');
  const data = await res.json();
  return data.data;
}

export async function fetchAIAnalysis(
  symbol: string,
  force = false
): Promise<AnalysisResponse> {
  const params = new URLSearchParams({
    symbol,
    force: String(force),
  });
  const res = await fetch(`/api/intel/analysis?${params.toString()}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || 'Lỗi phân tích AI');
  }
  return res.json();
}

export async function saveAIConfig(apiKey: string, model: string): Promise<AIStatus> {
  const res = await fetch('/api/intel/ai-config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey, model }),
  });
  if (!res.ok) throw new Error('Không thể lưu cấu hình Gemini API Key');
  const data = await res.json();
  return data.status;
}

// ---------------- Phase 3: 5-Bot Auto-Trading APIs ----------------

export async function fetchBotsOverview(): Promise<BotsOverviewResponse> {
  const res = await fetch('/api/bots/overview');
  if (!res.ok) throw new Error('Không thể tải dữ liệu 5 Bot');
  return res.json();
}

export async function updateBotConfig(
  botId: number,
  updates: Record<string, unknown>
): Promise<void> {
  const res = await fetch(`/api/bots/${botId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || 'Không thể cập nhật cấu hình Bot');
  }
}

export async function toggleAllBots(enabled: boolean): Promise<void> {
  const res = await fetch(`/api/bots/toggle-all?enabled=${enabled}`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error('Không thể bật/tắt hàng loạt Bot');
}

export async function scanBotNow(
  botId: number,
  ignoreSchedule = true
): Promise<{ action: string; message: string }> {
  const res = await fetch(
    `/api/bots/${botId}/scan-now?ignore_schedule=${ignoreSchedule}`,
    { method: 'POST' }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || 'Lỗi quét tín hiệu Bot');
  }
  return res.json();
}

export async function resetBotAccount(botId: number, initialBalance = 20): Promise<void> {
  const res = await fetch(`/api/bots/${botId}/reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ initial_balance: initialBalance }),
  });
  if (!res.ok) throw new Error('Không thể đặt lại quỹ ảo của Bot');
}

export interface MarketOpportunity {
  symbol: string;
  name: string;
  category: string;
  ai_score: number;
  stance: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  confidence: number;
  bullish_pct: number;
  bearish_pct: number;
  sources_agree: string;
  used_gemini: boolean;
  summary_vi?: string;
  key_drivers?: string[];
}

export async function fetchMarketOpportunities(): Promise<MarketOpportunity[]> {
  const res = await fetch('/api/bots/opportunities');
  if (!res.ok) throw new Error('Không thể quét cơ hội Top 10 thị trường');
  const data = await res.json();
  return data.opportunities;
}

export interface MT5Status {
  available: boolean;
  connected: boolean;
  execution_mode: 'PAPER' | 'MT5_DEMO';
  login?: number;
  server?: string;
  balance?: number;
  equity?: number;
  currency?: string;
  is_demo?: boolean;
  algo_trading_enabled?: boolean;
  message: string;
}

export async function fetchMT5Status(): Promise<MT5Status> {
  const res = await fetch('/api/mt5/status');
  if (!res.ok) throw new Error('Không thể kiểm tra trạng thái MT5');
  return res.json();
}

export async function setMT5ExecutionMode(mode: 'PAPER' | 'MT5_DEMO'): Promise<MT5Status> {
  const res = await fetch(`/api/mt5/mode?mode=${mode}`, { method: 'POST' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || 'Không thể chuyển chế độ khớp lệnh');
  }
  const data = await res.json();
  return data.status;
}

export interface PostTradeAIReview {
  overall_verdict: string;
  strengths: string[];
  weaknesses: string[];
  actionable_tips: string[];
  trades_analyzed: number;
  win_rate?: number;
  profit_factor?: number;
  net_pnl?: number;
  used_gemini: boolean;
  model_name?: string;
}

export async function fetchPostTradeAIReview(): Promise<PostTradeAIReview> {
  const res = await fetch('/api/bots/ai-review', { method: 'POST' });
  if (!res.ok) throw new Error('Không thể gọi Gemini phân tích lệnh đã đóng');
  return res.json();
}

export interface WeekendGapItem {
  week_key: string;
  week_label: string;
  symbol: string;
  name: string;
  decimals: number;
  friday_close: number;
  friday_time_vn: string;
  monday_open: number;
  monday_time_vn: string;
  gap_diff: number;
  gap_pct: number;
}

export interface WeekendGapWeek {
  week_key: string;
  week_label: string;
  items: WeekendGapItem[];
}

export async function fetchWeekendGaps(weeks = 8, force = false): Promise<WeekendGapWeek[]> {
  const res = await fetch(`/api/market/weekend-gaps?weeks=${weeks}&force=${force}`);
  if (!res.ok) throw new Error('Không thể tải dữ liệu so sánh T6 → T2');
  const data = await res.json();
  return data.weeks || [];
}

export interface BotUptimeSlot {
  hour_ts: number;
  label: string;
  date: string;
  status: 'OK' | 'ERROR' | 'OFFLINE';
  note: string;
  is_current: boolean;
}

export interface BotUptimeResponse {
  bot_id: number;
  session: string;
  slots: BotUptimeSlot[];
}

export async function fetchBotUptime(botId: number, hours = 24): Promise<BotUptimeResponse> {
  const res = await fetch(`/api/bots/${botId}/uptime?hours=${hours}`);
  if (!res.ok) throw new Error('Không thể tải trạng thái hoạt động theo giờ của Bot');
  return res.json();
}

export interface TradeReplayChartResponse {
  trade: import('./types').BotTrade;
  symbol: string;
  decimals: number;
  timeframe: Timeframe;
  candles: import('./types').Candle[];
}

export async function fetchTradeReplayChart(tradeId: number): Promise<TradeReplayChartResponse> {
  const res = await fetch(`/api/bots/trades/${tradeId}/chart`);
  if (!res.ok) throw new Error('Không thể tải biểu đồ lịch sử lệnh');
  return res.json();
}

export function explainTradeOutcome(t: import('./types').BotTrade): string {
  if (t.status === 'OPEN') return '';
  const durMin =
    t.closed_at && t.opened_at ? Math.max(1, Math.round((t.closed_at - t.opened_at) / 60)) : 0;
  const durLabel =
    durMin >= 60 ? `${Math.floor(durMin / 60)}h${durMin % 60 > 0 ? `${durMin % 60}p` : ''}` : `${durMin}p`;
  const rsiMatch = (t.reason_summary || '').match(/RSI\s+([0-9.]+)/i);
  const rsiVal = rsiMatch ? Number(rsiMatch[1]) : null;
  const r = (t.close_reason || '').toUpperCase();

  if (r === 'TP_HIT') {
    return `Đi đúng sóng AI (${t.ai_score >= 0 ? '+' : ''}${t.ai_score}) + TA (${t.ta_score >= 0 ? '+' : ''}${t.ta_score}), chạm trọn mục tiêu 2.5×ATR sau ${durLabel}.`;
  }
  if (r === 'PRE_NEWS_EXIT') {
    return `Chủ động đóng trước tin Đỏ lớn 15p để tránh bão trượt giá (${t.pnl_usd >= 0 ? 'bảo toàn lãi' : 'giảm thiệt hại'}).`;
  }
  if (r === 'TIME_STOP') {
    return t.pnl_usd >= 0
      ? `Thị trường chạy chậm sau ${durLabel}, tự chốt dương nhẹ theo luật Time-Stop.`
      : `Giá đi ngang / ngược nhẹ suốt ${durLabel} không tới TP, tự cắt lỗ nhỏ theo Time-Stop.`;
  }
  if ((r === 'SL_HIT' || r === 'BREAKEVEN_EXIT') && t.pnl_usd >= 0) {
    return `Đã đi quá 55% TP và kích hoạt Trailing khóa lãi, sau đó giá hồi về chạm SL dương sau ${durLabel}.`;
  }
  if (r === 'SL_HIT' && t.pnl_usd < 0) {
    if (durMin <= 2) {
      return `Bị quét SL rất nhanh (${durLabel}) do biến động giật mạnh hoặc khoảng SL bị co hẹp.`;
    }
    if (t.side === 'BUY' && rsiVal !== null && rsiVal >= 72) {
      return `Mua đuổi vùng quá mua (RSI ${rsiVal}), giá đảo chiều quét SL sau ${durLabel}.`;
    }
    if (t.side === 'SELL' && rsiVal !== null && rsiVal <= 32) {
      return `Bán đuổi vùng quá bán (RSI ${rsiVal}), giá bật hồi quét SL sau ${durLabel}.`;
    }
    if ((t.side === 'BUY' && t.ta_score < 0) || (t.side === 'SELL' && t.ta_score > 0)) {
      return `Đi ngược động lượng kỹ thuật (TA ${t.ta_score >= 0 ? '+' : ''}${t.ta_score}), bị quét SL sau ${durLabel}.`;
    }
    if (Math.abs(t.ai_score) <= 16) {
      return `Tín hiệu tin tức yếu (AI ${t.ai_score >= 0 ? '+' : ''}${t.ai_score}), giá đảo chiều chạm SL sau ${durLabel}.`;
    }
    return `Giá đảo chiều ngược dự báo sau ${durLabel}, chạm mức cắt lỗ 1.5×ATR.`;
  }
  return t.pnl_usd >= 0
    ? `Đóng lệnh có lãi sau ${durLabel}.`
    : `Đóng lệnh chịu lỗ sau ${durLabel}.`;
}
