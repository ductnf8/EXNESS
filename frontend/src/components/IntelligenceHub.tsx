import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  ExternalLink,
  Info,
  KeyRound,
  Loader2,
  Newspaper,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Minus,
  CheckCircle2,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AIStatus,
  CalendarEvent,
  FearGreedPoint,
  NewsItem,
  SentimentSnapshot,
  Ticker,
} from '../types';
import {
  fetchAIAnalysis,
  fetchEconomicCalendar,
  fetchFearGreed,
  fetchIntelNews,
  formatVnDateTime,
  saveAIConfig,
} from '../api';

interface IntelligenceHubProps {
  tickers: Ticker[];
}

// Module-level cache so switching tabs to/from /intel renders instantly (no reload spinner flash)
interface CachedSymbolIntel {
  latest: SentimentSnapshot;
  history: SentimentSnapshot[];
  aiStatus: AIStatus;
  news: NewsItem[];
  fetchedAt: number;
}
const _intelSymbolCache = new Map<string, CachedSymbolIntel>();
let _lastIntelSymbol = 'USOIL';
let _cachedCalendar: { impact: string; items: CalendarEvent[]; fetchedAt: number } | null = null;
let _cachedFearGreed: { items: FearGreedPoint[]; fetchedAt: number } | null = null;
const INTEL_CLIENT_TTL_MS = 180_000; // 3 minutes client cache (backend also caches Gemini 15 min)

interface IntelInfoTopic {
  title: string;
  tagline: string;
  items: { label: string; desc: string; colorClass: string }[];
}

const INTEL_INFO_MAP: Record<string, IntelInfoTopic> = {
  consensus: {
    title: 'Đồng thuận Chuyên gia (Điểm gộp AI)',
    tagline: 'Gemini AI đọc gộp 25 bài báo mới nhất để chấm 1 điểm tổng (-100 → +100), chiếm 70% quyết định của Bot.',
    items: [
      { label: 'Xanh (Mua)', desc: 'Điểm dương (≥ +15) → nghiêng hướng BUY', colorClass: 'text-terminal-up bg-emerald-500/10 border-emerald-500/30' },
      { label: 'Xám (Trung lập)', desc: 'Tin trái chiều hoặc mờ nhạt → Bot đứng ngoài', colorClass: 'text-slate-300 bg-slate-500/10 border-slate-500/30' },
      { label: 'Đỏ (Bán)', desc: 'Điểm âm (≤ -15) → nghiêng hướng SELL', colorClass: 'text-terminal-down bg-rose-500/10 border-rose-500/30' },
    ],
  },
  summary: {
    title: 'Tổng hợp & Nhận định thị trường',
    tagline: 'Tóm tắt nhanh bức tranh tin tức hiện tại bằng tiếng Việt + 3 động lực chính đang kéo giá.',
    items: [
      { label: 'Gemini AI', desc: 'Đọc hiểu ngữ cảnh bài báo, cập nhật tối đa 15 phút/lần', colorClass: 'text-terminal-accent bg-amber-500/10 border-amber-500/30' },
      { label: 'Khung cảnh báo đỏ', desc: 'Hiện khi sắp có tin Đỏ vĩ mô (CPI, NFP, FED...)', colorClass: 'text-terminal-down bg-rose-500/10 border-rose-500/30' },
    ],
  },
  sources: {
    title: 'Điểm tâm lý theo từng nguồn uy tín',
    tagline: 'Bóc tách RIÊNG từng trang báo (khác với Đồng thuận Chuyên gia là điểm gộp chung) xem báo nào đang khen/chê.',
    items: [
      { label: 'Cột Xanh (≥ +15)', desc: 'Trang báo đó đang dự báo GIÁ TĂNG (hướng BUY)', colorClass: 'text-terminal-up bg-emerald-500/10 border-emerald-500/30' },
      { label: 'Cột Đỏ (≤ -15)', desc: 'Trang báo đó đang dự báo GIÁ GIẢM (hướng SELL — không phải tỷ lệ thua)', colorClass: 'text-terminal-down bg-rose-500/10 border-rose-500/30' },
      { label: 'Cột Xám', desc: 'Tin trung lập / chưa rõ xu hướng', colorClass: 'text-slate-300 bg-slate-500/10 border-slate-500/30' },
    ],
  },
  trend: {
    title: 'Diễn biến Điểm Tâm lý theo thời gian',
    tagline: 'Chế độ Event-Driven: tự chấm lại sau 4 phút khi có bài báo mới (hoặc giữ cache tới 30 phút nếu chưa có tin mới) + ưu tiên tin mới (< 2 giờ).',
    items: [
      { label: 'Trên vạch 0', desc: 'Tâm lý thị trường nghiêng TĂNG', colorClass: 'text-terminal-up bg-emerald-500/10 border-emerald-500/30' },
      { label: 'Dưới vạch 0', desc: 'Tâm lý thị trường nghiêng GIẢM', colorClass: 'text-terminal-down bg-rose-500/10 border-rose-500/30' },
      { label: 'Cắt ngang 0', desc: 'Dấu hiệu tin tức bắt đầu đảo chiều', colorClass: 'text-terminal-accent bg-amber-500/10 border-amber-500/30' },
    ],
  },
  fng: {
    title: 'Chỉ số Fear & Greed (7 ngày)',
    tagline: 'Đo tâm lý Sợ hãi / Tham lam chung của thị trường Crypto (chỉ để tham khảo, không cộng vào công thức Bot).',
    items: [
      { label: '0 – 49 (Sợ hãi)', desc: 'Thị trường thận trọng hoặc hoảng loạn bán tháo', colorClass: 'text-terminal-down bg-rose-500/10 border-rose-500/30' },
      { label: '50 (Trung lập)', desc: 'Cung cầu tâm lý cân bằng', colorClass: 'text-slate-300 bg-slate-500/10 border-slate-500/30' },
      { label: '51 – 100 (Tham lam)', desc: 'Thị trường hưng phấn; >75 quá nóng dễ chỉnh mạnh', colorClass: 'text-terminal-up bg-emerald-500/10 border-emerald-500/30' },
    ],
  },
  news: {
    title: 'Tin tức & Nhận định Chuyên gia',
    tagline: 'Hiển thị 35 bài mới nhất từ 13 nguồn tin lớn (tự kéo mỗi 4 phút, tự lọc tin rác & backoff 429, bấm bài để mở link gốc).',
    items: [
      { label: 'Nhãn Xanh (+)', desc: 'Bài báo mang sắc thái Tích cực / Tăng', colorClass: 'text-terminal-up bg-emerald-500/10 border-emerald-500/30' },
      { label: 'Nhãn Đỏ (-)', desc: 'Bài báo mang sắc thái Tiêu cực / Giảm', colorClass: 'text-terminal-down bg-rose-500/10 border-rose-500/30' },
    ],
  },
  calendar: {
    title: 'Lịch Kinh tế (ForexFactory — Giờ VN)',
    tagline: 'Lịch sự kiện vĩ mô toàn cầu — trực tiếp kích hoạt lớp bảo vệ né bão của 5 Bot.',
    items: [
      { label: 'Tin Đỏ (High)', desc: 'Chặn mở lệnh mới ±15p & tự đóng lệnh đang mở trước 15p (Pre-News Exit — gồm cả Crypto trước tin FOMC/CPI)', colorClass: 'text-terminal-down bg-rose-500/10 border-rose-500/30' },
      { label: 'Vừa / Khác', desc: 'Biến động nhẹ hơn, Bot vẫn hoạt động bình thường', colorClass: 'text-amber-300 bg-amber-500/10 border-amber-500/30' },
    ],
  },
};

export const IntelligenceHub: React.FC<IntelligenceHubProps> = ({ tickers }) => {
  const [symbol, setSymbol] = useState<string>(() => _lastIntelSymbol);
  const initCache = _intelSymbolCache.get(_lastIntelSymbol);
  const [latest, setLatest] = useState<SentimentSnapshot | null>(() => initCache?.latest ?? null);
  const [history, setHistory] = useState<SentimentSnapshot[]>(() => initCache?.history ?? []);
  const [aiStatus, setAiStatus] = useState<AIStatus | null>(() => initCache?.aiStatus ?? null);

  const [news, setNews] = useState<NewsItem[]>(() => initCache?.news ?? []);
  const [calendar, setCalendar] = useState<CalendarEvent[]>(() => _cachedCalendar?.items ?? []);
  const [impactFilter, setImpactFilter] = useState<string>(() => _cachedCalendar?.impact ?? 'High');
  const [fearGreed, setFearGreed] = useState<FearGreedPoint[]>(() => _cachedFearGreed?.items ?? []);

  const [loadingAnalysis, setLoadingAnalysis] = useState<boolean>(false);
  const [loadingNews, setLoadingNews] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [infoTopic, setInfoTopic] = useState<IntelInfoTopic | null>(null);

  const renderInfoBtn = (key: keyof typeof INTEL_INFO_MAP) => (
    <button
      type="button"
      onClick={() => setInfoTopic(INTEL_INFO_MAP[key])}
      title="Xem giải thích ngắn gọn về mục này"
      className="p-1 rounded-md text-slate-500 hover:text-terminal-accent hover:bg-terminal-hover transition shrink-0"
    >
      <Info className="w-3.5 h-3.5" />
    </button>
  );

  // Gemini API Key modal/panel
  const [showKeyPanel, setShowKeyPanel] = useState<boolean>(false);
  const [apiKeyInput, setApiKeyInput] = useState<string>('');
  const [modelInput, setModelInput] = useState<string>(() => initCache?.aiStatus?.model || 'gemini-3.1-flash-lite');
  const [savingKey, setSavingKey] = useState<boolean>(false);
  const [keySavedMsg, setKeySavedMsg] = useState<string>('');

  const loadSymbolIntel = useCallback(
    async (sym: string, forceAI = false) => {
      _lastIntelSymbol = sym;
      const hit = _intelSymbolCache.get(sym);
      if (!forceAI && hit && Date.now() - hit.fetchedAt < INTEL_CLIENT_TTL_MS) {
        setLatest(hit.latest);
        setHistory(hit.history);
        setAiStatus(hit.aiStatus);
        setModelInput(hit.aiStatus.model || 'gemini-3.1-flash-lite');
        setNews(hit.news);
        return;
      }

      setLoadingAnalysis(true);
      setLoadingNews(true);
      setError(null);
      try {
        const [analysisRes, newsRes] = await Promise.all([
          fetchAIAnalysis(sym, forceAI),
          fetchIntelNews(sym, 35, forceAI),
        ]);
        _intelSymbolCache.set(sym, {
          latest: analysisRes.latest,
          history: analysisRes.history,
          aiStatus: analysisRes.ai_status,
          news: newsRes,
          fetchedAt: Date.now(),
        });
        setLatest(analysisRes.latest);
        setHistory(analysisRes.history);
        setAiStatus(analysisRes.ai_status);
        setModelInput(analysisRes.ai_status.model || 'gemini-3.1-flash-lite');
        setNews(newsRes);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Lỗi tải dữ liệu phân tích');
      } finally {
        setLoadingAnalysis(false);
        setLoadingNews(false);
      }
    },
    []
  );

  const loadGlobalIntel = useCallback(async (impact = impactFilter, refresh = false) => {
    const now = Date.now();
    const calFresh =
      !refresh &&
      _cachedCalendar &&
      _cachedCalendar.impact === impact &&
      now - _cachedCalendar.fetchedAt < INTEL_CLIENT_TTL_MS;
    const fngFresh =
      !refresh && _cachedFearGreed && now - _cachedFearGreed.fetchedAt < INTEL_CLIENT_TTL_MS;

    if (calFresh && fngFresh) {
      setCalendar(_cachedCalendar!.items);
      setFearGreed(_cachedFearGreed!.items);
      return;
    }

    try {
      const [calRes, fngRes] = await Promise.all([
        calFresh ? Promise.resolve(_cachedCalendar!.items) : fetchEconomicCalendar(impact, refresh),
        fngFresh ? Promise.resolve(_cachedFearGreed!.items) : fetchFearGreed(),
      ]);
      _cachedCalendar = { impact, items: calRes, fetchedAt: now };
      _cachedFearGreed = { items: fngRes, fetchedAt: now };
      setCalendar(calRes);
      setFearGreed(fngRes);
    } catch (err) {
      console.error('Failed loading calendar/fng:', err);
    }
  }, [impactFilter]);

  useEffect(() => {
    loadSymbolIntel(symbol, false);
  }, [symbol, loadSymbolIntel]);

  useEffect(() => {
    loadGlobalIntel(impactFilter, false);
  }, [impactFilter, loadGlobalIntel]);

  const handleSaveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingKey(true);
    setKeySavedMsg('');
    try {
      const status = await saveAIConfig(apiKeyInput, modelInput);
      setAiStatus(status);
      setApiKeyInput('');
      setKeySavedMsg('Đã lưu Gemini API Key! Đang chạy phân tích lại bằng Gemini...');
      await loadSymbolIntel(symbol, true);
      setTimeout(() => {
        setKeySavedMsg('');
        setShowKeyPanel(false);
      }, 1500);
    } catch (err) {
      console.error(err);
    } finally {
      setSavingKey(false);
    }
  };

  const stanceBadge = (stance: string) => {
    if (stance === 'BULLISH') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-terminal-up border border-emerald-500/30">
          <TrendingUp className="w-3.5 h-3.5" />
          TĂNG (BULLISH)
        </span>
      );
    }
    if (stance === 'BEARISH') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-red-500/15 text-terminal-down border border-red-500/30">
          <TrendingDown className="w-3.5 h-3.5" />
          GIẢM (BEARISH)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-slate-700/40 text-slate-300 border border-slate-600/40">
        <Minus className="w-3.5 h-3.5" />
        TRUNG LẬP
      </span>
    );
  };

  const historyChartData = history.map((h) => ({
    time: formatVnDateTime(h.timestamp).slice(0, 16),
    score: h.score,
    confidence: h.confidence,
  }));

  const latestFng = fearGreed.length > 0 ? fearGreed[fearGreed.length - 1] : null;

  return (
    <div className="flex-1 overflow-y-auto p-4 space-y-4">
      {/* Top control bar */}
      <div className="bg-terminal-panel border border-terminal-border rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400 font-medium mr-1">Chọn mã phân tích:</span>
          {tickers.map((t) => (
            <button
              key={t.symbol}
              onClick={() => setSymbol(t.symbol)}
              className={`px-2.5 py-1 rounded-lg text-xs font-mono transition border ${
                symbol === t.symbol
                  ? 'bg-terminal-accent text-black font-bold border-terminal-accent'
                  : 'bg-terminal-bg text-slate-300 border-terminal-border hover:border-slate-600'
              }`}
            >
              {t.symbol}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowKeyPanel((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition ${
              aiStatus?.configured
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'
                : 'bg-amber-500/10 text-amber-300 border-amber-500/40 hover:bg-amber-500/20'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            {aiStatus?.configured ? `Gemini: ${aiStatus.model}` : 'Gắn Gemini API Key'}
          </button>

          <button
            onClick={() => loadSymbolIntel(symbol, true)}
            disabled={loadingAnalysis}
            className="bg-terminal-accent hover:bg-yellow-400 text-black font-semibold text-xs px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 transition disabled:opacity-60"
          >
            {loadingAnalysis ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            Phân tích ngay
          </button>
        </div>
      </div>

      {/* Gemini API Key Configuration Panel */}
      {showKeyPanel && (
        <form
          onSubmit={handleSaveKey}
          className="bg-terminal-panel border border-terminal-accent/40 rounded-xl p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-terminal-accent" />
              <h3 className="text-sm font-semibold text-white">
                Cấu hình Google AI Studio (Gemini API Key — Miễn phí)
              </h3>
            </div>
            {aiStatus?.configured && (
              <span className="text-xs text-emerald-400 font-mono">
                Đang dùng key: {aiStatus.masked_key}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400">
            Lấy key miễn phí tại{' '}
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
              className="text-terminal-accent underline"
            >
              aistudio.google.com/apikey
            </a>{' '}
            rồi dán vào đây. Key được lưu cục bộ trong SQLite trên máy bạn.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="Dán GEMINI_API_KEY (AIza...) vào đây..."
              required
              className="md:col-span-6 bg-terminal-bg border border-terminal-border rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-terminal-accent"
            />
            <select
              value={modelInput}
              onChange={(e) => setModelInput(e.target.value)}
              className="md:col-span-3 bg-terminal-bg border border-terminal-border rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-terminal-accent"
            >
              <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Nhanh &amp; Ổn định)</option>
              <option value="gemini-3.8-flash">gemini-3.8-flash (Mới nhất)</option>
              <option value="gemini-flash-latest">gemini-flash-latest (Tự động)</option>
            </select>
            <button
              type="submit"
              disabled={savingKey}
              className="md:col-span-3 bg-terminal-accent hover:bg-yellow-400 text-black font-semibold text-xs py-2 px-4 rounded-lg flex items-center justify-center gap-1.5"
            >
              {savingKey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              Lưu &amp; Phân tích bằng Gemini
            </button>
          </div>
          {keySavedMsg && <div className="text-xs text-emerald-400">{keySavedMsg}</div>}
        </form>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-400 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" />
          <span>{error}</span>
        </div>
      )}

      {/* Row 1: Consensus Gauge + AI Summary */}
      {latest && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Consensus Card */}
          <div className="lg:col-span-4 bg-terminal-panel border border-terminal-border rounded-xl p-4 flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs text-slate-400 uppercase tracking-wider font-semibold">
                  Đồng thuận Chuyên gia
                </div>
                <div className="text-lg font-bold text-white mt-0.5">{symbol}</div>
              </div>
              <div className="flex items-center gap-1.5">
                {stanceBadge(latest.stance)}
                {renderInfoBtn('consensus')}
              </div>
            </div>

            <div className="flex items-end justify-between my-1">
              <div>
                <div className="text-[11px] text-slate-400">Điểm tổng hợp (-100 → +100)</div>
                <div
                  className={`text-3xl font-mono font-black ${
                    latest.score > 10
                      ? 'text-terminal-up'
                      : latest.score < -10
                      ? 'text-terminal-down'
                      : 'text-slate-200'
                  }`}
                >
                  {latest.score > 0 ? `+${latest.score}` : latest.score}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-400">Độ tin cậy</div>
                <div className="text-xl font-mono font-bold text-terminal-accent">
                  {latest.confidence}%
                </div>
              </div>
            </div>

            {/* Consensus stacked bar */}
            <div className="space-y-1.5">
              <div className="h-3 w-full rounded-full overflow-hidden flex bg-terminal-bg">
                <div
                  style={{ width: `${latest.bullish_pct}%` }}
                  className="bg-terminal-up transition-all duration-500"
                />
                <div
                  style={{ width: `${latest.neutral_pct}%` }}
                  className="bg-slate-500 transition-all duration-500"
                />
                <div
                  style={{ width: `${latest.bearish_pct}%` }}
                  className="bg-terminal-down transition-all duration-500"
                />
              </div>
              <div className="flex justify-between text-[11px] font-mono">
                <span className="text-terminal-up">Mua: {latest.bullish_pct}%</span>
                <span className="text-slate-400">Trung lập: {latest.neutral_pct}%</span>
                <span className="text-terminal-down">Bán: {latest.bearish_pct}%</span>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 flex items-center justify-between pt-2 border-t border-terminal-border">
              <span>Động cơ: {latest.model_name}</span>
              <span>{formatVnDateTime(latest.timestamp)}</span>
            </div>
          </div>

          {/* AI Summary & Drivers */}
          <div className="lg:col-span-8 bg-terminal-panel border border-terminal-border rounded-xl p-4 flex flex-col justify-between gap-3">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-terminal-accent" />
                  <h3 className="text-sm font-semibold text-white">
                    Tổng hợp &amp; Nhận định thị trường ({symbol})
                  </h3>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full border ${
                      latest.used_gemini
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {latest.used_gemini ? 'Phân tích bởi Gemini AI' : 'Chế độ Lexicon Free'}
                  </span>
                  {renderInfoBtn('summary')}
                </div>
              </div>

              <p className="text-xs text-slate-200 leading-relaxed bg-terminal-bg/70 p-3 rounded-lg border border-terminal-border">
                {latest.summary_vi}
              </p>

              {latest.key_drivers.length > 0 && (
                <div>
                  <div className="text-[11px] text-slate-400 font-semibold uppercase mb-1.5">
                    Động lực chính đang chi phối giá:
                  </div>
                  <ul className="space-y-1">
                    {latest.key_drivers.map((d, idx) => (
                      <li key={idx} className="text-xs text-slate-300 flex items-start gap-2">
                        <span className="text-terminal-accent font-bold">•</span>
                        <span>{d}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {latest.risk_warning && (
              <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{latest.risk_warning}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Row 2: 3 Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Chart 1: Source Breakdown */}
        <div className="bg-terminal-panel border border-terminal-border rounded-xl p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Điểm tâm lý theo từng nguồn uy tín
            </h3>
            {renderInfoBtn('sources')}
          </div>
          <div className="h-52">
            {latest && latest.source_breakdown.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={latest.source_breakdown}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 10, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1f2630" horizontal={false} />
                  <XAxis type="number" domain={[-100, 100]} stroke="#64748b" fontSize={10} />
                  <YAxis type="category" dataKey="source" stroke="#94a3b8" fontSize={10} width={92} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0b0e11',
                      border: '1px solid #1f2630',
                      fontSize: '11px',
                    }}
                  />
                  <ReferenceLine x={0} stroke="#475569" />
                  <Bar dataKey="score" radius={[0, 4, 4, 0]}>
                    {latest.source_breakdown.map((entry, idx) => (
                      <Cell
                        key={idx}
                        fill={
                          entry.score >= 15
                            ? '#0ecb81'
                            : entry.score <= -15
                            ? '#f6465d'
                            : '#94a3b8'
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Chưa có dữ liệu nguồn cho mã này
              </div>
            )}
          </div>
        </div>

        {/* Chart 2: Sentiment History Trend */}
        <div className="bg-terminal-panel border border-terminal-border rounded-xl p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Diễn biến Điểm Tâm lý ({symbol}) theo thời gian
            </h3>
            {renderInfoBtn('trend')}
          </div>
          <div className="h-52">
            {historyChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={historyChartData} margin={{ top: 8, right: 12, left: -16, bottom: 4 }}>
                  <defs>
                    <linearGradient id="scoreGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#ffcf01" stopOpacity={0.4} />
                      <stop offset="95%" stopColor="#ffcf01" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1f2630" />
                  <XAxis dataKey="time" stroke="#64748b" fontSize={10} hide={historyChartData.length > 8} />
                  <YAxis domain={[-100, 100]} stroke="#64748b" fontSize={10} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0b0e11',
                      border: '1px solid #1f2630',
                      fontSize: '11px',
                    }}
                  />
                  <ReferenceLine y={0} stroke="#475569" strokeDasharray="3 3" />
                  <Area
                    type="monotone"
                    dataKey="score"
                    stroke="#ffcf01"
                    strokeWidth={2}
                    fill="url(#scoreGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Bấm &ldquo;Phân tích ngay&rdquo; để ghi thêm điểm lịch sử
              </div>
            )}
          </div>
        </div>

        {/* Chart 3: Fear & Greed Index */}
        <div className="bg-terminal-panel border border-terminal-border rounded-xl p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Chỉ số Fear &amp; Greed (7 ngày)
            </h3>
            <div className="flex items-center gap-1.5">
              {latestFng && (
                <span className="text-xs font-mono font-bold text-terminal-accent">
                  {latestFng.value}/100 ({latestFng.classification})
                </span>
              )}
              {renderInfoBtn('fng')}
            </div>
          </div>
          <div className="h-52">
            {fearGreed.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={fearGreed} margin={{ top: 8, right: 12, left: -16, bottom: 4 }}>
                  <defs>
                    <linearGradient id="fngGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0ecb81" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#0ecb81" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1f2630" />
                  <XAxis dataKey="date_vn" stroke="#64748b" fontSize={10} />
                  <YAxis domain={[0, 100]} stroke="#64748b" fontSize={10} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0b0e11',
                      border: '1px solid #1f2630',
                      fontSize: '11px',
                    }}
                  />
                  <ReferenceLine y={50} stroke="#475569" strokeDasharray="3 3" />
                  <Area
                    type="monotone"
                    dataKey="value"
                    stroke="#0ecb81"
                    strokeWidth={2}
                    fill="url(#fngGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Đang tải chỉ số tâm lý thị trường...
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Row 3: News Feed + Economic Calendar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* News Stream */}
        <div className="lg:col-span-7 bg-terminal-panel border border-terminal-border rounded-xl flex flex-col max-h-[520px]">
          <div className="p-3.5 border-b border-terminal-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Newspaper className="w-4 h-4 text-terminal-accent" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Tin tức &amp; Nhận định Chuyên gia ({symbol})
              </h3>
              <span className="text-[11px] text-slate-500">{news.length} bài</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => loadSymbolIntel(symbol, true)}
                className="text-slate-400 hover:text-white p-1"
                title="Làm mới tin tức"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingNews ? 'animate-spin' : ''}`} />
              </button>
              {renderInfoBtn('news')}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-terminal-border/60">
            {news.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Đang tải tin tức từ OilPrice, FXStreet, MarketWatch, CoinDesk...
              </div>
            ) : (
              news.map((item) => (
                <a
                  key={item.id}
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block p-3.5 hover:bg-terminal-hover/70 transition group"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-800 text-terminal-accent">
                        {item.source}
                      </span>
                      <span className="text-[11px] text-slate-500 font-mono">
                        {formatVnDateTime(item.published_at)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                          item.sentiment_label === 'BULLISH'
                            ? 'bg-emerald-500/15 text-terminal-up'
                            : item.sentiment_label === 'BEARISH'
                            ? 'bg-red-500/15 text-terminal-down'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {item.sentiment_score > 0 ? `+${item.sentiment_score}` : item.sentiment_score}
                      </span>
                      <ExternalLink className="w-3 h-3 text-slate-500 group-hover:text-white" />
                    </div>
                  </div>
                  <h4 className="text-xs font-semibold text-slate-100 group-hover:text-terminal-accent transition">
                    {item.title}
                  </h4>
                  {item.summary && (
                    <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">{item.summary}</p>
                  )}
                </a>
              ))
            )}
          </div>
        </div>

        {/* Economic Calendar */}
        <div className="lg:col-span-5 bg-terminal-panel border border-terminal-border rounded-xl flex flex-col max-h-[520px]">
          <div className="p-3.5 border-b border-terminal-border flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-terminal-accent" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Lịch Kinh tế (ForexFactory — VN)
              </h3>
            </div>
            <div className="flex items-center gap-1">
              {['High', 'Medium', 'ALL'].map((lvl) => (
                <button
                  key={lvl}
                  onClick={() => setImpactFilter(lvl)}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium transition ${
                    impactFilter === lvl
                      ? 'bg-terminal-accent text-black font-bold'
                      : 'bg-terminal-bg text-slate-400 hover:text-white'
                  }`}
                >
                  {lvl === 'High' ? 'Tin Đỏ' : lvl === 'Medium' ? 'Vừa' : 'Tất cả'}
                </button>
              ))}
              {renderInfoBtn('calendar')}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-terminal-border/60">
            {calendar.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Không có sự kiện kinh tế nào khớp bộ lọc trong tuần này.
              </div>
            ) : (
              calendar.map((ev) => (
                <div
                  key={ev.id}
                  className={`p-3 flex items-center justify-between gap-3 ${
                    ev.is_upcoming_high ? 'bg-red-500/5' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono text-slate-400">{ev.datetime_vn}</span>
                      <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-slate-800 text-slate-200">
                        {ev.country}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${
                          ev.impact === 'High'
                            ? 'bg-red-500/20 text-red-400'
                            : ev.impact === 'Medium'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {ev.impact}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-slate-100 mt-1 truncate">
                      {ev.title}
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px] shrink-0">
                    <div className="text-slate-300">
                      Dự báo: <strong className="text-terminal-accent">{ev.forecast}</strong>
                    </div>
                    <div className="text-slate-500">Trước: {ev.previous}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Compact Color-Coded Info Popup */}
      {infoTopic && (
        <div
          onClick={() => setInfoTopic(null)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-terminal-panel border border-terminal-accent/50 rounded-2xl overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-3 border-b border-terminal-border flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-terminal-accent shrink-0" />
                <h3 className="text-sm font-bold text-white">{infoTopic.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setInfoTopic(null)}
                title="Đóng"
                className="p-1 rounded-lg hover:bg-terminal-hover text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-slate-200 leading-relaxed">{infoTopic.tagline}</p>
              <div className="space-y-2">
                {infoTopic.items.map((it, idx) => (
                  <div
                    key={idx}
                    className={`px-3 py-2 rounded-lg border flex items-center justify-between gap-3 ${it.colorClass}`}
                  >
                    <span className="font-bold whitespace-nowrap">{it.label}</span>
                    <span className="text-slate-200 text-right">{it.desc}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
