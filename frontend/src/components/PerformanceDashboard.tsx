import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  Maximize2,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Brush,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BotsOverviewResponse, BotTrade, Ticker } from '../types';
import {
  PostTradeAIReview,
  calcSlTpUsd,
  explainTradeOutcome,
  fetchPostTradeAIReview,
  formatCloseReasonVi,
  formatSignedUsd,
  formatVnDateTime,
} from '../api';

interface PerformanceDashboardProps {
  overview: BotsOverviewResponse | null;
  overviewError?: string | null;
  tickers: Ticker[];
  liveEquitySeries: { time: string; balance: number }[];
  onRefresh: () => void;
  onInspectTrade: (trade: BotTrade) => void;
  onFocusBotOnChart: (trade: BotTrade) => void;
  onInspectBot: (botId: number) => void;
}

interface DayNode {
  key: string;
  label: string;
  sortTs: number;
  pnl: number;
  wins: number;
  losses: number;
  trades: BotTrade[];
}

interface WeekNode {
  key: string;
  label: string;
  sortTs: number;
  pnl: number;
  wins: number;
  losses: number;
  count: number;
  days: DayNode[];
}

interface MonthNode {
  key: string;
  label: string;
  sortTs: number;
  pnl: number;
  wins: number;
  losses: number;
  count: number;
  weeks: WeekNode[];
}

function getVnDateParts(unixSec: number) {
  const d = new Date((unixSec + 7 * 3600) * 1000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');

  // Monday -> Sunday in UTC+7
  const dow = (d.getUTCDay() + 6) % 7;
  const mon = new Date(d.getTime() - dow * 86400 * 1000);
  const sun = new Date(mon.getTime() + 6 * 86400 * 1000);
  const mDd = String(mon.getUTCDate()).padStart(2, '0');
  const mMm = String(mon.getUTCMonth() + 1).padStart(2, '0');
  const sDd = String(sun.getUTCDate()).padStart(2, '0');
  const sMm = String(sun.getUTCMonth() + 1).padStart(2, '0');

  return {
    dayKey: `${dd}/${mm}/${year}`,
    monthKey: `${year}-${mm}`,
    monthLabel: `Tháng ${mm}/${year}`,
    weekKey: `${mon.getUTCFullYear()}-${mMm}-${mDd}`,
    weekLabel: `Tuần ${mDd}/${mMm} – ${sDd}/${sMm}/${sun.getUTCFullYear()}`,
  };
}

export const PerformanceDashboard: React.FC<PerformanceDashboardProps> = ({
  overview,
  overviewError,
  tickers,
  liveEquitySeries,
  onRefresh,
  onInspectTrade,
  onFocusBotOnChart,
  onInspectBot,
}) => {
  const navigate = useNavigate();
  const [rankTab, setRankTab] = useState<'bots' | 'sources'>('bots');
  const [tradeTab, setTradeTab] = useState<'open' | 'closed'>('open');
  const [groupBy, setGroupBy] = useState<'day' | 'week' | 'month'>('day');
  const [showPeriodBar, setShowPeriodBar] = useState<boolean>(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [expandSourceTable, setExpandSourceTable] = useState<boolean>(false);
  const [expandSourceModal, setExpandSourceModal] = useState<boolean>(false);
  const [sourceModalSymbol, setSourceModalSymbol] = useState<string>('ALL');

  // Expanded Equity Curve modal
  const [expandEquity, setExpandEquity] = useState<boolean>(false);
  const [equityRange, setEquityRange] = useState<'all' | '7d' | '24h' | 'live'>('all');

  // Post-Trade AI Review modal
  const [aiReviewOpen, setAiReviewOpen] = useState<boolean>(false);
  const [aiReviewLoading, setAiReviewLoading] = useState<boolean>(false);
  const [aiReviewData, setAiReviewData] = useState<PostTradeAIReview | null>(null);
  const [aiReviewErr, setAiReviewErr] = useState<string | null>(null);

  const handleOpenAiReview = async () => {
    setAiReviewOpen(true);
    setAiReviewLoading(true);
    setAiReviewErr(null);
    try {
      const res = await fetchPostTradeAIReview();
      setAiReviewData(res);
    } catch (err: unknown) {
      setAiReviewErr(err instanceof Error ? err.message : 'Lỗi gọi Gemini AI');
    } finally {
      setAiReviewLoading(false);
    }
  };

  const symbolNameMap = new Map<string, string>((tickers || []).map((t) => [t.symbol, t.name]));
  const closedTrades = overview?.closed_trades ?? [];

  // Period stats: Today / This Week / This Month
  const periodStats = useMemo(() => {
    const nowParts = getVnDateParts(Math.floor(Date.now() / 1000));
    const calc = (list: BotTrade[]) => {
      const valid = list.filter((t) => t.close_reason !== 'MANUAL_RESET');
      const pnl = valid.reduce((acc, t) => acc + t.pnl_usd, 0);
      const wins = valid.filter((t) => t.pnl_usd > 0).length;
      const wr = valid.length > 0 ? (wins / valid.length) * 100 : 0;
      return { count: valid.length, wins, pnl: Number(pnl.toFixed(2)), wr };
    };

    return {
      today: calc(
        closedTrades.filter((t) => getVnDateParts(t.closed_at || t.opened_at).dayKey === nowParts.dayKey)
      ),
      week: calc(
        closedTrades.filter((t) => getVnDateParts(t.closed_at || t.opened_at).weekKey === nowParts.weekKey)
      ),
      month: calc(
        closedTrades.filter((t) => getVnDateParts(t.closed_at || t.opened_at).monthKey === nowParts.monthKey)
      ),
    };
  }, [closedTrades]);

  // Hierarchical tree: Month -> Week -> Day -> Trades
  const hierarchy = useMemo(() => {
    const daysMap = new Map<string, DayNode & { weekKey: string; weekLabel: string; monthKey: string; monthLabel: string }>();
    for (const t of closedTrades) {
      const ts = t.closed_at || t.opened_at;
      const p = getVnDateParts(ts);
      let d = daysMap.get(p.dayKey);
      if (!d) {
        d = {
          key: p.dayKey,
          label: p.dayKey,
          weekKey: p.weekKey,
          weekLabel: p.weekLabel,
          monthKey: p.monthKey,
          monthLabel: p.monthLabel,
          sortTs: ts,
          pnl: 0,
          wins: 0,
          losses: 0,
          trades: [],
        };
        daysMap.set(p.dayKey, d);
      }
      d.sortTs = Math.max(d.sortTs, ts);
      d.pnl = Number((d.pnl + t.pnl_usd).toFixed(2));
      if (t.pnl_usd > 0) d.wins += 1;
      else if (t.pnl_usd < 0) d.losses += 1;
      d.trades.push(t);
    }

    const sortedDays = Array.from(daysMap.values()).sort((a, b) => b.sortTs - a.sortTs);

    const weeksMap = new Map<string, WeekNode & { monthKey: string; monthLabel: string }>();
    for (const d of sortedDays) {
      let w = weeksMap.get(d.weekKey);
      if (!w) {
        w = {
          key: d.weekKey,
          label: d.weekLabel,
          monthKey: d.monthKey,
          monthLabel: d.monthLabel,
          sortTs: d.sortTs,
          pnl: 0,
          wins: 0,
          losses: 0,
          count: 0,
          days: [],
        };
        weeksMap.set(d.weekKey, w);
      }
      w.sortTs = Math.max(w.sortTs, d.sortTs);
      w.pnl = Number((w.pnl + d.pnl).toFixed(2));
      w.wins += d.wins;
      w.losses += d.losses;
      w.count += d.trades.length;
      w.days.push(d);
    }
    const sortedWeeks = Array.from(weeksMap.values()).sort((a, b) => b.sortTs - a.sortTs);

    const monthsMap = new Map<string, MonthNode>();
    for (const w of sortedWeeks) {
      let m = monthsMap.get(w.monthKey);
      if (!m) {
        m = {
          key: w.monthKey,
          label: w.monthLabel,
          sortTs: w.sortTs,
          pnl: 0,
          wins: 0,
          losses: 0,
          count: 0,
          weeks: [],
        };
        monthsMap.set(w.monthKey, m);
      }
      m.sortTs = Math.max(m.sortTs, w.sortTs);
      m.pnl = Number((m.pnl + w.pnl).toFixed(2));
      m.wins += w.wins;
      m.losses += w.losses;
      m.count += w.count;
      m.weeks.push(w);
    }
    const sortedMonths = Array.from(monthsMap.values()).sort((a, b) => b.sortTs - a.sortTs);

    return { days: sortedDays, weeks: sortedWeeks, months: sortedMonths };
  }, [closedTrades]);

  const toggleNode = (id: string) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  if (!overview) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
        {overviewError ? (
          <div className="max-w-md rounded-xl border border-red-500/30 bg-red-500/10 p-5 space-y-3">
            <div className="text-sm font-semibold text-terminal-down">
              Không tải được dữ liệu Dashboard
            </div>
            <div className="text-xs text-slate-300 leading-relaxed">
              {overviewError}
            </div>
            <div className="text-[11px] text-slate-400">
              Hệ thống vẫn tự động thử kết nối lại mỗi vài giây.
            </div>
            <button
              onClick={onRefresh}
              className="px-4 py-1.5 rounded-lg bg-terminal-accent text-black text-xs font-semibold hover:brightness-110 transition"
            >
              Thử lại ngay
            </button>
          </div>
        ) : (
          <div className="text-xs text-slate-500">Đang tải dữ liệu Dashboard...</div>
        )}
      </div>
    );
  }

  const { summary, bots, open_trades, closed_trades, source_accuracy, equity_curve } = overview;
  const pnlUp = summary.total_pnl_usd >= 0;

  // Clean sequential STT (1..N) strictly for Real MT5 trades (no gaps from Shadow IDs)
  const realSeqMap = new Map<number, number>();
  [...closed_trades, ...open_trades]
    .sort((a, b) => a.opened_at - b.opened_at || a.id - b.id)
    .forEach((tr, idx) => realSeqMap.set(tr.id, idx + 1));

  const compactEqData =
    liveEquitySeries.length > 0
      ? liveEquitySeries
      : equity_curve.map((pt) => ({
          time: formatVnDateTime(pt.timestamp).slice(0, 16),
          balance: pt.total_balance,
        }));

  // Full historical + live equity points for the Expanded Equity Modal
  const expandedEqData = (() => {
    if (equityRange === 'live') {
      return compactEqData;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const cutoff =
      equityRange === '24h'
        ? nowSec - 86400
        : equityRange === '7d'
        ? nowSec - 7 * 86400
        : 0;
    const hist = equity_curve
      .filter((pt) => pt.timestamp >= cutoff)
      .map((pt) => ({
        time: formatVnDateTime(pt.timestamp),
        balance: pt.total_balance,
      }));
    hist.push({
      time: formatVnDateTime(nowSec),
      balance: Number(summary.total_equity.toFixed(2)),
    });
    return hist;
  })();

  const sortedBots = [...bots].sort((a, b) => b.total_pnl_usd - a.total_pnl_usd);

  const renderTradesTable = (trades: BotTrade[], indentClass: string) => (
    <div className={`${indentClass} border-l-2 border-terminal-border/80 bg-terminal-bg/30`}>
      <table className="w-full text-xs">
        <thead className="bg-terminal-bg/50 text-[10px] text-slate-500 border-b border-terminal-border/60">
          <tr>
            <th className="text-left px-3 py-2 w-14">STT</th>
            <th className="text-left px-4 py-2">Bot / Thị trường</th>
            <th className="text-left px-4 py-2">Chiều</th>
            <th className="text-right px-4 py-2">Entry → Exit</th>
            <th className="text-left px-4 py-2">Kết quả</th>
            <th className="text-right px-4 py-2">Lãi / Lỗ</th>
            <th className="text-right px-4 py-2">Thời gian Mở / Đóng</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-terminal-border/40 font-mono">
          {trades.map((t) => {
            const resVi = formatCloseReasonVi(t.close_reason, t.pnl_usd, t.breakeven_moved);
            const marketName = symbolNameMap.get(t.symbol);
            return (
              <tr
                key={t.id}
                onClick={() => onInspectTrade(t)}
                title="Click để xem hồ sơ chi tiết và 5 link tin tức gốc"
                className="hover:bg-terminal-hover/60 cursor-pointer"
              >
                <td className="px-3 py-2.5 text-slate-400 font-semibold" title={`DB ID #${t.id}`}>
                  #{realSeqMap.get(t.id) ?? t.id}
                </td>
                <td className="px-4 py-2.5 font-sans">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-white">
                      {t.bot_id === 0 ? 'Lab' : `B${t.bot_id}`}
                    </span>
                    {t.is_shadow && (
                      <span
                        title="Lệnh chạy Shadow — không gửi lên Exness MT5 và không trừ tiền thật"
                        className="text-[9px] font-mono font-semibold px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/40"
                      >
                        Shadow
                      </span>
                    )}
                    <span className="text-terminal-accent font-mono">{t.symbol}</span>
                  </div>
                  {marketName && (
                    <div className="text-[10px] text-slate-500 mt-0.5">{marketName}</div>
                  )}
                </td>
                <td className="px-4 py-2.5 font-bold">
                  <span className={t.side === 'BUY' ? 'text-terminal-up' : 'text-terminal-down'}>
                    {t.side}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-right text-slate-300">
                  {t.entry_price} → {t.exit_price ?? '—'}
                </td>
                <td className="px-4 py-2.5 font-sans">
                  <div className={`text-[11px] font-semibold ${resVi.colorClass}`}>{resVi.label}</div>
                  <div className="text-[10px] text-slate-400 leading-snug mt-0.5 max-w-[260px]">
                    {explainTradeOutcome(t)}
                  </div>
                </td>
                <td
                  className={`px-4 py-2.5 text-right font-bold ${
                    t.pnl_usd >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                  }`}
                >
                  {formatSignedUsd(t.pnl_usd)}
                </td>
                <td className="px-4 py-2.5 text-right text-[11px]">
                  <div className="text-slate-400">Mở: {formatVnDateTime(t.opened_at)}</div>
                  <div className="text-slate-500">
                    Đóng: {t.closed_at ? formatVnDateTime(t.closed_at) : '—'}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const renderDayBlock = (d: DayNode, level: 0 | 1 | 2) => {
    const nodeId = `day:${d.key}`;
    const isCollapsed = Boolean(collapsed[nodeId]);
    const padLeft = level === 0 ? 'px-4' : level === 1 ? 'pl-8 pr-4' : 'pl-12 pr-4';
    const tableIndent = level === 0 ? 'ml-7' : level === 1 ? 'ml-12' : 'ml-16';
    const titleSize = level === 0 ? 'text-sm' : 'text-[13px]';

    return (
      <div key={d.key}>
        <button
          type="button"
          onClick={() => toggleNode(nodeId)}
          title="Click để thu gọn / mở rộng các lệnh trong ngày này"
          className={`w-full ${padLeft} py-3 bg-terminal-bg/85 hover:bg-terminal-hover/60 flex items-center justify-between gap-3 transition text-left border-b border-terminal-border/60`}
        >
          <div className="flex items-center gap-2.5">
            <ChevronDown
              className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                isCollapsed ? '-rotate-90 text-slate-400' : 'rotate-0 text-terminal-accent'
              }`}
            />
            <span className={`${titleSize} font-mono font-bold text-white tracking-wide`}>
              {d.label}
            </span>
            <span className="text-slate-600">•</span>
            <span className="text-xs text-slate-400 font-mono">
              {d.trades.length} lệnh ({d.wins}W / {d.losses}L)
            </span>
          </div>
          <span
            className={`font-mono text-sm font-black ${
              d.pnl === 0
                ? 'text-slate-300'
                : d.pnl > 0
                ? 'text-terminal-up'
                : 'text-terminal-down'
            }`}
          >
            {formatSignedUsd(d.pnl)}
          </span>
        </button>

        <div
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
            isCollapsed ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'
          }`}
        >
          <div className="overflow-hidden">{renderTradesTable(d.trades, tableIndent)}</div>
        </div>
      </div>
    );
  };

  const renderWeekBlock = (w: WeekNode, level: 0 | 1) => {
    const nodeId = `week:${w.key}`;
    const isCollapsed = Boolean(collapsed[nodeId]);
    const padLeft = level === 0 ? 'px-4' : 'pl-8 pr-4';
    const titleSize = level === 0 ? 'text-sm' : 'text-[13px]';

    return (
      <div key={w.key}>
        <button
          type="button"
          onClick={() => toggleNode(nodeId)}
          title="Click để thu gọn / mở rộng các ngày trong tuần này"
          className={`w-full ${padLeft} py-3.5 bg-slate-900/80 hover:bg-terminal-hover/60 flex items-center justify-between gap-3 transition text-left border-b border-terminal-border`}
        >
          <div className="flex items-center gap-2.5">
            <ChevronDown
              className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                isCollapsed ? '-rotate-90 text-slate-400' : 'rotate-0 text-terminal-accent'
              }`}
            />
            <span className={`${titleSize} font-bold text-terminal-accent`}>{w.label}</span>
            <span className="text-slate-600">•</span>
            <span className="text-xs text-slate-400 font-mono">
              {w.days.length} ngày • {w.count} lệnh ({w.wins}W / {w.losses}L)
            </span>
          </div>
          <span
            className={`font-mono text-base font-black ${
              w.pnl === 0
                ? 'text-slate-300'
                : w.pnl > 0
                ? 'text-terminal-up'
                : 'text-terminal-down'
            }`}
          >
            {formatSignedUsd(w.pnl)}
          </span>
        </button>

        <div
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
            isCollapsed ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'
          }`}
        >
          <div className="overflow-hidden">
            {w.days.map((d) => renderDayBlock(d, level === 0 ? 1 : 2))}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 overflow-y-auto p-5 max-w-[1440px] w-full mx-auto space-y-5">
      {/* Page Title */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-base font-bold text-white tracking-tight">Dashboard Kiểm soát</h1>
            {overview.mt5_account?.connected &&
              overview.mt5_account.execution_mode === 'MT5_DEMO' && (
                <span
                  title={`Dữ liệu đồng bộ trực tiếp từ tài khoản Exness ${overview.mt5_account.login} (${overview.mt5_account.server})`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-emerald-500/15 text-terminal-up border border-emerald-500/40"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-terminal-up animate-pulse" />
                  Exness MT5 Demo • {overview.mt5_account.login}
                </span>
              )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {summary.active_bots}/5 Bot đang bật • {overview.vn_time_str}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleOpenAiReview}
            title="Nhờ Gemini AI phân tích và rút kinh nghiệm thẳng thắn trên 25 lệnh đã đóng gần nhất"
            className="px-3 py-2 rounded-lg bg-terminal-panel hover:bg-terminal-hover border border-terminal-border text-xs text-slate-300 hover:text-terminal-accent flex items-center gap-1.5 transition"
          >
            <Sparkles className="w-3.5 h-3.5 text-terminal-accent" />
            <span>AI Rút kinh nghiệm</span>
          </button>
          <button
            onClick={() => navigate('/algorithms')}
            title="Xem giải thích trực quan toàn bộ thuật toán và quy tắc vận hành Bot"
            className="px-3 py-2 rounded-lg bg-terminal-panel hover:bg-terminal-hover border border-terminal-border text-xs text-slate-300 hover:text-terminal-accent flex items-center gap-1.5 transition"
          >
            <BookOpen className="w-3.5 h-3.5 text-terminal-accent" />
            <span>Thuật toán</span>
          </button>
          <button
            onClick={onRefresh}
            title="Làm mới dữ liệu"
            className="p-2 rounded-lg bg-terminal-panel border border-terminal-border text-slate-400 hover:text-white transition"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 4 Clean KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-terminal-panel border border-terminal-border rounded-xl p-5">
          <div className="text-xs text-slate-400">Tổng Quỹ (Equity)</div>
          <div className="text-2xl font-mono font-bold text-white mt-1.5">
            ${summary.total_equity.toFixed(2)}
          </div>
          <div className="text-xs text-slate-500 font-mono mt-1">
            Vốn gốc ${summary.total_initial.toFixed(2)}
          </div>
        </div>

        {/* Total PnL Card — Click entire card to smoothly toggle Period Breakdown */}
        <button
          type="button"
          onClick={() => setShowPeriodBar((v) => !v)}
          title="Click để mở / ẩn thống kê Hôm nay, Tuần này, Tháng này"
          className={`text-left bg-terminal-panel hover:bg-terminal-hover/50 border rounded-xl p-5 transition cursor-pointer ${
            showPeriodBar ? 'border-terminal-accent/60' : 'border-terminal-border hover:border-slate-600'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-400">Tổng Lãi / Lỗ</span>
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-200 ${
                showPeriodBar ? 'rotate-180 text-terminal-accent' : 'rotate-0 text-slate-400'
              }`}
            />
          </div>
          <div
            className={`text-2xl font-mono font-bold mt-1.5 ${
              pnlUp ? 'text-terminal-up' : 'text-terminal-down'
            }`}
          >
            {pnlUp ? '+' : ''}${summary.total_pnl_usd.toFixed(2)}
          </div>
          <div
            className={`text-xs font-mono mt-1 ${
              pnlUp ? 'text-terminal-up' : 'text-terminal-down'
            }`}
          >
            {pnlUp ? '+' : ''}
            {summary.total_pnl_pct.toFixed(2)}%
          </div>
        </button>

        <div
          title="Tính trên các lệnh đã đóng (tự động cập nhật ngay khi có lệnh chốt lời hoặc cắt lỗ)"
          className="bg-terminal-panel border border-terminal-border rounded-xl p-5"
        >
          <div className="text-xs text-slate-400">Tỉ lệ thắng (Win Rate)</div>
          <div className="text-2xl font-mono font-bold text-terminal-accent mt-1.5">
            {summary.win_rate.toFixed(1)}%
          </div>
          <div className="text-xs text-slate-500 font-mono mt-1">
            {bots.reduce((acc, b) => acc + b.wins, 0)} thắng •{' '}
            {bots.reduce((acc, b) => acc + b.losses, 0)} thua ({summary.closed_trades} đóng)
          </div>
        </div>

        <div className="bg-terminal-panel border border-terminal-border rounded-xl p-5">
          <div className="text-xs text-slate-400">Profit Factor</div>
          <div className="text-2xl font-mono font-bold text-white mt-1.5">
            {summary.profit_factor.toFixed(2)}
          </div>
          <div className="text-xs text-slate-500 font-mono mt-1">
            {summary.open_positions} lệnh đang mở ({summary.total_floating >= 0 ? '+' : ''}$
            {summary.total_floating.toFixed(2)})
          </div>
        </div>
      </div>

      {/* Smooth Collapsible Period Summary (Toggled by clicking Tổng Lãi / Lỗ card) */}
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
          showPeriodBar ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0 !mt-0'
        }`}
      >
        <div className="overflow-hidden">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
            {[
              { label: 'Hôm nay', stat: periodStats.today, tip: 'Tổng lãi/lỗ các lệnh đã đóng trong ngày hôm nay (giờ VN)' },
              { label: 'Tuần này', stat: periodStats.week, tip: 'Tổng lãi/lỗ các lệnh đã đóng từ Thứ Hai đến Chủ Nhật tuần này' },
              { label: 'Tháng này', stat: periodStats.month, tip: 'Tổng lãi/lỗ các lệnh đã đóng trong tháng hiện tại' },
            ].map((item) => {
              const up = item.stat.pnl >= 0;
              return (
                <div
                  key={item.label}
                  title={item.tip}
                  className="bg-terminal-panel border border-terminal-accent/30 rounded-xl px-4 py-3 flex items-center justify-between"
                >
                  <div>
                    <div className="text-xs text-slate-300 font-medium">{item.label}</div>
                    <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                      {item.stat.count} lệnh • WR {item.stat.wr.toFixed(0)}%
                    </div>
                  </div>
                  <div
                    className={`font-mono text-lg font-black ${
                      item.stat.count === 0
                        ? 'text-slate-400'
                        : up
                        ? 'text-terminal-up'
                        : 'text-terminal-down'
                    }`}
                  >
                    {formatSignedUsd(item.stat.pnl)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Middle Row: Equity Curve + Ranking */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-terminal-panel border border-terminal-border rounded-xl p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Đường cong vốn ($)
              </h2>
              <span
                title="Biểu đồ tự động cập nhật theo luồng giá thời gian thực"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/10 text-terminal-up border border-emerald-500/30"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-terminal-up animate-pulse" />
                Streaming
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-xs font-mono font-bold text-white">
                ${summary.total_equity.toFixed(2)}
              </span>
              <button
                type="button"
                onClick={() => setExpandEquity(true)}
                title="Mở rộng biểu đồ Đường cong vốn để xem lịch sử các giờ, ngày trước đó"
                className="p-1.5 rounded-lg bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-slate-400 hover:text-terminal-accent transition"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={compactEqData} margin={{ top: 6, right: 12, left: -12, bottom: 4 }}>
                <defs>
                  <linearGradient id="dashEqGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0ecb81" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#0ecb81" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1f2630" />
                <XAxis
                  dataKey="time"
                  stroke="#64748b"
                  fontSize={10}
                  minTickGap={28}
                  tickMargin={6}
                />
                <YAxis domain={['auto', 'auto']} stroke="#64748b" fontSize={10} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b0e11',
                    border: '1px solid #1f2630',
                    fontSize: '11px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="balance"
                  stroke="#0ecb81"
                  strokeWidth={2}
                  fill="url(#dashEqGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 bg-terminal-panel border border-terminal-border rounded-xl p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4 gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Xếp hạng hiệu suất
            </h2>
            <div className="flex items-center gap-1.5">
              <div className="flex bg-terminal-bg p-0.5 rounded-lg border border-terminal-border text-[11px]">
                <button
                  onClick={() => setRankTab('bots')}
                  title="Xem bảng xếp hạng hiệu suất 5 Bot (Click vào từng Bot để xem chi tiết)"
                  className={`px-2.5 py-1 rounded-md transition ${
                    rankTab === 'bots'
                      ? 'bg-terminal-accent text-black font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  5 Bot
                </button>
                <button
                  onClick={() => setRankTab('sources')}
                  title="Xem tỉ lệ thắng theo từng nguồn tin tức uy tín"
                  className={`px-2.5 py-1 rounded-md transition ${
                    rankTab === 'sources'
                      ? 'bg-terminal-accent text-black font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Nguồn tin
                </button>
              </div>
              {rankTab === 'sources' && source_accuracy.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSourceModalSymbol('ALL');
                    setExpandSourceModal(true);
                  }}
                  title="Phóng to bảng xếp hạng nguồn tin và lọc tỉ lệ trúng theo từng thị trường"
                  className="p-1.5 rounded-lg bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-slate-400 hover:text-terminal-accent transition"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {rankTab === 'bots' ? (
              <table className="w-full text-xs">
                <thead className="text-[11px] text-slate-500 border-b border-terminal-border">
                  <tr>
                    <th className="text-left py-2">Bot</th>
                    <th className="text-left py-2">Giờ (VN)</th>
                    <th className="text-right py-2">WR</th>
                    <th className="text-right py-2">Lãi / Lỗ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-terminal-border/50 font-mono">
                  {sortedBots.map((b) => (
                    <tr
                      key={b.id}
                      onClick={() => onInspectBot(b.id)}
                      title={`Click để xem toàn bộ thông tin chi tiết của ${b.name}`}
                      className="hover:bg-terminal-hover/70 cursor-pointer transition"
                    >
                      <td className="py-2.5 font-sans">
                        <span className="font-semibold text-white">B{b.id}</span>
                        <span className="text-slate-400 ml-1.5 text-[11px]">
                          {b.symbol === 'AUTO' ? 'Tự chọn' : b.symbol}
                        </span>
                        {b.open_positions > 0 && (
                          <span className="inline-block w-1.5 h-1.5 rounded-full bg-terminal-up animate-pulse ml-1.5" />
                        )}
                      </td>
                      <td className="py-2.5 text-slate-400 text-[11px]">
                        {String(b.start_hour).padStart(2, '0')}–{String(b.end_hour).padStart(2, '0')}h
                      </td>
                      <td className="py-2.5 text-right text-terminal-accent">
                        {b.win_rate.toFixed(0)}%
                      </td>
                      <td
                        className={`py-2.5 text-right font-bold ${
                          b.total_pnl_usd >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                        }`}
                      >
                        {b.total_pnl_usd >= 0 ? '+' : ''}${b.total_pnl_usd.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : source_accuracy.length === 0 ? (
              <div className="h-44 flex items-center justify-center text-xs text-slate-500 text-center">
                Chưa có lệnh đóng để xếp hạng nguồn tin.
              </div>
            ) : (
              <div
                className={`relative overflow-hidden transition-all duration-300 ${
                  !expandSourceTable && source_accuracy.length > 5 ? 'max-h-56' : ''
                }`}
              >
                <table className="w-full text-xs">
                  <thead className="text-[11px] text-slate-500 border-b border-terminal-border">
                    <tr>
                      <th className="text-left py-2">Nguồn</th>
                      <th className="text-right py-2" title="Số lệnh đã đóng">Lệnh</th>
                      <th className="text-right py-2" title="Tỷ lệ thắng (Win Rate)">WR</th>
                      <th className="text-right py-2" title="Profit Factor = Tổng lãi / Tổng lỗ">PF</th>
                      <th className="text-right py-2" title="Trọng số AI tự điều chỉnh khi ≥ 30 lệnh (mặc định 1.00×)">Trọng số</th>
                      <th className="text-right py-2">PnL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-terminal-border/50 font-mono">
                    {source_accuracy.map((s) => {
                      const weight = s.weight ?? 1.0;
                      const pf = s.profit_factor ?? 0;
                      const statusTip =
                        s.status === 'WARNING'
                          ? s.warning_msg || 'Nguồn tin kém hiệu quả — cân nhắc tắt/đổi nguồn'
                          : s.status === 'STRONG'
                          ? 'Nguồn tin hiệu quả cao (≥30 lệnh, PF ≥1.3, WR ≥50%)'
                          : s.trades < 30
                          ? `Đang thu thập mẫu (${s.trades}/30 lệnh). Tự cân trọng số khi đủ 30 lệnh.`
                          : 'Hiệu quả ổn định';

                      return (
                        <tr key={s.source} title={statusTip}>
                          <td className="py-2.5 font-sans text-slate-200">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{s.source}</span>
                              {s.status === 'WARNING' && (
                                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300">
                                  ⚠ Kém
                                </span>
                              )}
                              {s.status === 'STRONG' && (
                                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/40 text-terminal-up">
                                  ★ Tốt
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 text-right text-slate-400">{s.trades}</td>
                          <td className="py-2.5 text-right text-terminal-accent font-bold">
                            {s.win_rate}%
                          </td>
                          <td
                            className={`py-2.5 text-right font-semibold ${
                              pf >= 1.3
                                ? 'text-terminal-up'
                                : s.trades >= 20 && pf < 0.8
                                ? 'text-terminal-down'
                                : 'text-slate-300'
                            }`}
                          >
                            {pf.toFixed(2)}
                          </td>
                          <td
                            className={`py-2.5 text-right ${
                              weight > 1.05
                                ? 'text-terminal-up font-bold'
                                : weight < 0.95
                                ? 'text-rose-300 font-bold'
                                : 'text-slate-400'
                            }`}
                          >
                            {weight.toFixed(2)}×
                          </td>
                          <td
                            className={`py-2.5 text-right font-bold ${
                              s.pnl_usd >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                            }`}
                          >
                            {s.pnl_usd >= 0 ? '+' : ''}${s.pnl_usd.toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                {source_accuracy.length > 5 && !expandSourceTable && (
                  <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-terminal-panel via-terminal-panel/90 to-transparent flex items-end justify-center pb-1.5">
                    <button
                      type="button"
                      onClick={() => setExpandSourceTable(true)}
                      className="px-3 py-1 rounded-full bg-terminal-bg/95 hover:bg-terminal-hover border border-terminal-border text-[11px] font-medium text-terminal-accent flex items-center gap-1 shadow-lg backdrop-blur-sm transition"
                    >
                      <span>Xem thêm ({source_accuracy.length} nguồn)</span>
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {source_accuracy.length > 5 && expandSourceTable && (
                  <div className="py-2 border-t border-terminal-border/60 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setExpandSourceTable(false)}
                      className="px-3 py-1 rounded-full hover:bg-terminal-hover text-[11px] text-slate-400 hover:text-white flex items-center gap-1 transition"
                    >
                      <span>Thu gọn</span>
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Row: Open Positions & Hierarchical Trade History */}
      <div className="bg-terminal-panel border border-terminal-border rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-terminal-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setTradeTab('open')}
              title="Danh sách các lệnh Bot đang mở (PnL cập nhật real-time)"
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition ${
                tradeTab === 'open'
                  ? 'bg-terminal-accent text-black font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Đang chạy ({open_trades.length})
            </button>
            <button
              onClick={() => setTradeTab('closed')}
              title="Lịch sử toàn bộ lệnh THẬT đã đóng trên Exness MT5, gom theo Ngày / Tuần / Tháng"
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition ${
                tradeTab === 'closed'
                  ? 'bg-terminal-accent text-black font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Lịch sử lệnh ({closed_trades.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            {tradeTab === 'closed' ? (
              <div className="flex items-center bg-terminal-bg p-0.5 rounded-lg border border-terminal-border text-[11px]">
                {[
                  { id: 'day' as const, label: 'Theo Ngày', tip: 'Ngày → Các lệnh trong ngày' },
                  { id: 'week' as const, label: 'Theo Tuần', tip: 'Tuần → Ngày → Các lệnh trong ngày' },
                  { id: 'month' as const, label: 'Theo Tháng', tip: 'Tháng → Tuần → Ngày → Các lệnh' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setGroupBy(opt.id)}
                    title={opt.tip}
                    className={`px-2.5 py-1 rounded-md transition ${
                      groupBy === opt.id
                        ? 'bg-terminal-accent text-black font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            ) : (
              <span className="text-[11px] text-slate-500">
                Bấm vào lệnh để xem hồ sơ &amp; link tin
              </span>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          {tradeTab === 'open' ? (
            open_trades.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                Hiện chưa có lệnh nào đang mở.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-terminal-bg/60 text-[11px] text-slate-500 border-b border-terminal-border">
                  <tr>
                    <th className="text-left px-3 py-2.5 w-14">STT</th>
                    <th className="text-left px-4 py-2.5">Bot / Mã</th>
                    <th className="text-left px-4 py-2.5">Chiều</th>
                    <th className="text-right px-4 py-2.5">Entry → Hiện tại</th>
                    <th className="text-right px-4 py-2.5">SL / TP</th>
                    <th className="text-right px-4 py-2.5">Rủi ro</th>
                    <th className="text-right px-4 py-2.5">Lãi / Lỗ</th>
                    <th className="text-right px-4 py-2.5">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-terminal-border/60 font-mono">
                  {open_trades.map((t) => {
                    const flt = t.floating_pnl_usd ?? 0;
                    const { slUsd, tpUsd } = calcSlTpUsd(t);
                    return (
                      <tr
                        key={t.id}
                        onClick={() => onInspectTrade(t)}
                        className="hover:bg-terminal-hover/60 cursor-pointer"
                      >
                        <td className="px-3 py-3 text-slate-400 font-semibold" title={`DB ID #${t.id}`}>
                          #{realSeqMap.get(t.id) ?? t.id}
                        </td>
                        <td className="px-4 py-3 font-sans">
                          <span className="font-bold text-white">B{t.bot_id}</span>
                          {t.is_shadow && (
                            <span
                              title="Lệnh chạy Shadow — không gửi lên Exness MT5 và không trừ tiền thật"
                              className="text-[9px] font-mono font-semibold px-1.5 py-0.5 ml-1.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/40"
                            >
                              Shadow
                            </span>
                          )}
                          <span className="text-terminal-accent font-mono ml-2">{t.symbol}</span>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold text-[11px] ${
                              t.side === 'BUY'
                                ? 'bg-emerald-500/15 text-terminal-up'
                                : 'bg-red-500/15 text-terminal-down'
                            }`}
                          >
                            {t.side === 'BUY' ? (
                              <TrendingUp className="w-3 h-3" />
                            ) : (
                              <TrendingDown className="w-3 h-3" />
                            )}
                            {t.side}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right text-slate-200">
                          {t.entry_price} →{' '}
                          <strong className="text-white">{t.current_price ?? t.entry_price}</strong>
                        </td>
                        <td className="px-4 py-3 text-right text-[11px]">
                          <div className="text-terminal-down">
                            SL {t.sl_price} ({formatSignedUsd(slUsd)})
                          </div>
                          <div className="text-terminal-up">
                            TP {t.tp_price} ({formatSignedUsd(tpUsd)})
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right text-slate-400">
                          ${t.risk_usd.toFixed(2)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-bold ${
                            flt >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                          }`}
                        >
                          {flt >= 0 ? '+' : ''}${flt.toFixed(2)}
                        </td>
                        <td className="px-4 py-3 text-right font-sans">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              title="Chuyển sang biểu đồ và bật đường Entry/TP/SL của lệnh này"
                              onClick={(e) => {
                                e.stopPropagation();
                                onFocusBotOnChart(t);
                              }}
                              className="text-[11px] px-2.5 py-1 rounded-md bg-terminal-bg hover:bg-slate-800 border border-terminal-border text-slate-200 transition"
                            >
                              Xem trên chart
                            </button>
                            <button
                              type="button"
                              title="Mở hồ sơ kiểm toán lệnh và 5 link tin tức gốc"
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectTrade(t);
                              }}
                              className="text-[11px] text-terminal-accent hover:underline inline-flex items-center gap-1"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              Hồ sơ
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : closed_trades.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Chưa có lệnh nào đã đóng.
            </div>
          ) : groupBy === 'day' ? (
            <div>{hierarchy.days.map((d) => renderDayBlock(d, 0))}</div>
          ) : groupBy === 'week' ? (
            <div>{hierarchy.weeks.map((w) => renderWeekBlock(w, 0))}</div>
          ) : (
            <div>
              {hierarchy.months.map((m) => {
                const mId = `month:${m.key}`;
                const isCollapsed = Boolean(collapsed[mId]);
                return (
                  <div key={m.key}>
                    <button
                      type="button"
                      onClick={() => toggleNode(mId)}
                      title="Click để thu gọn / mở rộng các tuần trong tháng này"
                      className="w-full px-4 py-4 bg-slate-950/90 hover:bg-terminal-hover/60 flex items-center justify-between gap-3 transition text-left border-b border-terminal-border"
                    >
                      <div className="flex items-center gap-2.5">
                        <ChevronDown
                          className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                            isCollapsed ? '-rotate-90 text-slate-400' : 'rotate-0 text-terminal-accent'
                          }`}
                        />
                        <span className="text-base font-bold text-white">{m.label}</span>
                        <span className="text-slate-600">•</span>
                        <span className="text-xs text-slate-400 font-mono">
                          {m.weeks.length} tuần • {m.count} lệnh ({m.wins}W / {m.losses}L)
                        </span>
                      </div>
                      <span
                        className={`font-mono text-base font-black ${
                          m.pnl === 0
                            ? 'text-slate-300'
                            : m.pnl > 0
                            ? 'text-terminal-up'
                            : 'text-terminal-down'
                        }`}
                      >
                        {formatSignedUsd(m.pnl)}
                      </span>
                    </button>

                    <div
                      className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                        isCollapsed ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'
                      }`}
                    >
                      <div className="overflow-hidden">
                        {m.weeks.map((w) => renderWeekBlock(w, 1))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Post-Trade AI Review Modal */}
      {aiReviewOpen && (
        <div
          onClick={() => setAiReviewOpen(false)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-terminal-panel border border-terminal-accent/50 rounded-2xl overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-terminal-border flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-terminal-accent" />
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Gemini AI — Phân tích &amp; Rút kinh nghiệm lệnh đã đóng
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Đánh giá thẳng thắn 25 lệnh gần nhất (chỉ để tham khảo, không tự sửa tham số)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAiReviewOpen(false)}
                title="Đóng cửa sổ"
                className="p-1.5 rounded-lg hover:bg-terminal-hover text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 max-h-[75vh] overflow-y-auto space-y-4 text-xs">
              {aiReviewLoading ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400">
                  <Loader2 className="w-6 h-6 animate-spin text-terminal-accent" />
                  <span>Gemini đang kiểm toán lịch sử lệnh...</span>
                </div>
              ) : aiReviewErr ? (
                <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-terminal-down">
                  {aiReviewErr}
                </div>
              ) : aiReviewData ? (
                <>
                  <div className="bg-terminal-bg border border-terminal-border rounded-xl p-4 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                      <span>Tổng quan ({aiReviewData.trades_analyzed} lệnh gần nhất)</span>
                      {aiReviewData.model_name && (
                        <span className="text-terminal-accent">{aiReviewData.model_name}</span>
                      )}
                    </div>
                    <p className="text-slate-100 leading-relaxed">{aiReviewData.overall_verdict}</p>
                  </div>

                  {aiReviewData.strengths.length > 0 && (
                    <div className="bg-emerald-500/5 border border-emerald-500/30 rounded-xl p-4 space-y-1.5">
                      <div className="text-[11px] font-bold uppercase text-terminal-up">
                        Điểm mạnh đang hoạt động tốt
                      </div>
                      <ul className="space-y-1 text-slate-200 leading-relaxed">
                        {aiReviewData.strengths.map((s, i) => (
                          <li key={i}>• {s}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {aiReviewData.weaknesses.length > 0 && (
                    <div className="bg-rose-500/5 border border-rose-500/30 rounded-xl p-4 space-y-1.5">
                      <div className="text-[11px] font-bold uppercase text-terminal-down">
                        Điểm yếu / Lỗi cần chú ý
                      </div>
                      <ul className="space-y-1 text-slate-200 leading-relaxed">
                        {aiReviewData.weaknesses.map((w, i) => (
                          <li key={i}>• {w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {aiReviewData.actionable_tips.length > 0 && (
                    <div className="bg-amber-500/5 border border-amber-500/30 rounded-xl p-4 space-y-1.5">
                      <div className="text-[11px] font-bold uppercase text-terminal-accent">
                        Đề xuất hành động thực tế
                      </div>
                      <ul className="space-y-1 text-slate-200 leading-relaxed">
                        {aiReviewData.actionable_tips.map((tip, i) => (
                          <li key={i}>{i + 1}. {tip}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Expanded Equity Curve Modal (Full History + Brush Scrubber) */}
      {expandEquity && (
        <div
          onClick={() => setExpandEquity(false)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl bg-terminal-panel border border-terminal-border rounded-2xl p-5 flex flex-col gap-4 shadow-2xl"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-terminal-border pb-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Đường cong vốn chi tiết — Tổng quỹ hiện tại: ${summary.total_equity.toFixed(2)}
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Dùng thanh kéo phía dưới biểu đồ để phóng to và xem lại từng giờ, từng ngày trước đó
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center bg-terminal-bg p-0.5 rounded-lg border border-terminal-border text-xs">
                  {[
                    { id: 'all' as const, label: 'Tất cả' },
                    { id: '7d' as const, label: '7 ngày' },
                    { id: '24h' as const, label: '24 giờ' },
                    { id: 'live' as const, label: 'Live gần nhất' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      onClick={() => setEquityRange(opt.id)}
                      className={`px-3 py-1 rounded-md transition ${
                        equityRange === opt.id
                          ? 'bg-terminal-accent text-black font-semibold'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setExpandEquity(false)}
                  title="Đóng cửa sổ"
                  className="p-1.5 rounded-lg hover:bg-terminal-hover text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="h-[58vh] min-h-[360px]">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={expandedEqData} margin={{ top: 10, right: 20, left: 0, bottom: 10 }}>
                  <defs>
                    <linearGradient id="expEqGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0ecb81" stopOpacity={0.4} />
                      <stop offset="95%" stopColor="#0ecb81" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1f2630" />
                  <XAxis dataKey="time" stroke="#94a3b8" fontSize={11} minTickGap={36} />
                  <YAxis domain={['auto', 'auto']} stroke="#94a3b8" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0b0e11',
                      border: '1px solid #1f2630',
                      fontSize: '12px',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="balance"
                    stroke="#0ecb81"
                    strokeWidth={2.5}
                    fill="url(#expEqGrad)"
                  />
                  <Brush
                    dataKey="time"
                    height={26}
                    stroke="#ffcf01"
                    fill="#0b0e11"
                    travellerWidth={10}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Expanded Source Accuracy Modal (Filterable by Market Symbol like /intel) */}
      {expandSourceModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setExpandSourceModal(false)}
        >
          <div
            className="w-full max-w-4xl max-h-[85vh] bg-terminal-panel border border-terminal-border rounded-2xl p-5 flex flex-col gap-4 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Xếp hạng Hiệu suất Nguồn tin theo Thị trường
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Chọn từng mã thị trường bên dưới để xem nguồn báo nào dự báo chuẩn nhất cho mã đó
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpandSourceModal(false)}
                title="Đóng cửa sổ"
                className="p-1.5 rounded-lg hover:bg-terminal-hover text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Market Symbol Selector Pills (same style as /intel) */}
            <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-terminal-border">
              <button
                type="button"
                onClick={() => setSourceModalSymbol('ALL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-mono transition ${
                  sourceModalSymbol === 'ALL'
                    ? 'bg-terminal-accent text-black font-bold'
                    : 'bg-terminal-bg text-slate-300 border border-terminal-border hover:border-slate-500'
                }`}
              >
                Tất cả (10 mã)
              </button>
              {tickers.map((tk) => (
                <button
                  key={tk.symbol}
                  type="button"
                  onClick={() => setSourceModalSymbol(tk.symbol)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono transition ${
                    sourceModalSymbol === tk.symbol
                      ? 'bg-terminal-accent text-black font-bold'
                      : 'bg-terminal-bg text-slate-300 border border-terminal-border hover:border-slate-500'
                  }`}
                >
                  {tk.symbol}
                </button>
              ))}
            </div>

            {/* Filtered Source Table */}
            <div className="flex-1 overflow-y-auto">
              {(() => {
                const rows =
                  sourceModalSymbol === 'ALL'
                    ? source_accuracy.map((s) => ({
                        source: s.source,
                        trades: s.trades,
                        wins: s.wins,
                        win_rate: s.win_rate,
                        profit_factor: s.profit_factor ?? 0,
                        weight: s.weight ?? 1.0,
                        pnl_usd: s.pnl_usd,
                        status: s.status,
                      }))
                    : source_accuracy
                        .map((s) => {
                          const m = (s.by_symbol ?? []).find((x) => x.symbol === sourceModalSymbol);
                          if (!m) return null;
                          return {
                            source: s.source,
                            trades: m.trades,
                            wins: m.wins,
                            win_rate: m.win_rate,
                            profit_factor: m.profit_factor,
                            weight: s.weight ?? 1.0,
                            pnl_usd: m.pnl_usd,
                            status: s.status,
                          };
                        })
                        .filter((x): x is NonNullable<typeof x> => x !== null)
                        .sort((a, b) => b.win_rate - a.win_rate || b.profit_factor - a.profit_factor || b.trades - a.trades);

                if (rows.length === 0) {
                  return (
                    <div className="py-14 text-center text-xs text-slate-500">
                      Chưa có lệnh đóng nào cho mã <strong className="text-slate-300">{sourceModalSymbol}</strong> để thống kê nguồn tin.
                    </div>
                  );
                }

                return (
                  <table className="w-full text-xs">
                    <thead className="text-[11px] text-slate-500 border-b border-terminal-border sticky top-0 bg-terminal-panel">
                      <tr>
                        <th className="text-left px-3 py-2.5">Nguồn tin</th>
                        <th className="text-right px-3 py-2.5">Thắng / Tổng</th>
                        <th className="text-right px-3 py-2.5">Tỉ lệ trúng (WR)</th>
                        <th className="text-right px-3 py-2.5">Profit Factor</th>
                        <th className="text-right px-3 py-2.5">Trọng số AI</th>
                        <th className="text-right px-3 py-2.5">Tổng Lãi / Lỗ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-terminal-border/50 font-mono">
                      {rows.map((r) => (
                        <tr key={r.source} className="hover:bg-terminal-hover/50">
                          <td className="px-3 py-2.5 font-sans text-slate-200 font-medium">
                            <div className="flex items-center gap-1.5">
                              <span>{r.source}</span>
                              {sourceModalSymbol === 'ALL' && r.status === 'WARNING' && (
                                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-rose-500/15 border border-rose-500/40 text-rose-300">
                                  ⚠ Kém
                                </span>
                              )}
                              {sourceModalSymbol === 'ALL' && r.status === 'STRONG' && (
                                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/40 text-terminal-up">
                                  ★ Tốt
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right text-slate-400">
                            {r.wins} / {r.trades}
                          </td>
                          <td className="px-3 py-2.5 text-right text-terminal-accent font-bold">
                            {r.win_rate.toFixed(1)}%
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-semibold ${
                              r.profit_factor >= 1.3
                                ? 'text-terminal-up'
                                : r.profit_factor < 0.8 && r.trades >= 5
                                ? 'text-terminal-down'
                                : 'text-slate-300'
                            }`}
                          >
                            {r.profit_factor.toFixed(2)}
                          </td>
                          <td className="px-3 py-2.5 text-right text-slate-400">
                            {r.weight.toFixed(2)}×
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-bold ${
                              r.pnl_usd >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                            }`}
                          >
                            {r.pnl_usd >= 0 ? '+' : ''}${r.pnl_usd.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
