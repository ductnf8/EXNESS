import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BotTrade, Ticker } from '../types';
import {
  TradeReplayChartResponse,
  WeekendGapWeek,
  calcSlTpUsd,
  fetchTradeReplayChart,
  fetchWeekendGaps,
  formatCloseReasonVi,
  formatPrice,
  formatSignedUsd,
  formatVnDateTime,
} from '../api';
import { TradeReplayChart } from './TradeReplayChart';

interface TimeMachineProps {
  tickers: Ticker[];
  openTrades: BotTrade[];
  closedTrades: BotTrade[];
  onInspectTrade?: (trade: BotTrade) => void;
}

// Module-level cache so switching tabs to/from /lookup renders instantly without reload flash
let _cachedGapWeeks: WeekendGapWeek[] | null = null;
let _cachedGapSymbol = 'USOIL';

export const TimeMachine: React.FC<TimeMachineProps> = ({
  openTrades,
  closedTrades,
  onInspectTrade,
}) => {
  // Weekend Gap (Friday Close vs Monday Open — persisted in SQLite + instant RAM cache)
  const [gapWeeks, setGapWeeks] = useState<WeekendGapWeek[]>(() => _cachedGapWeeks ?? []);
  const [gapSymbol, setGapSymbol] = useState<string>(() => _cachedGapSymbol);
  const [loadingGaps, setLoadingGaps] = useState<boolean>(false);
  const [expandGapTable, setExpandGapTable] = useState<boolean>(false);

  // Trade Replay (Left list of trades, Right mini candlestick chart)
  const [tradeFilter, setTradeFilter] = useState<'all' | 'win' | 'loss'>('all');
  const [selectedTradeId, setSelectedTradeId] = useState<number | null>(null);
  const [replayData, setReplayData] = useState<TradeReplayChartResponse | null>(null);
  const [loadingReplay, setLoadingReplay] = useState<boolean>(false);
  const [replayError, setReplayError] = useState<string | null>(null);

  const handleSelectGapSymbol = (sym: string) => {
    _cachedGapSymbol = sym;
    setGapSymbol(sym);
  };

  const loadWeekendGaps = async (force = false) => {
    if (!force && _cachedGapWeeks && _cachedGapWeeks.length > 0) {
      setGapWeeks(_cachedGapWeeks);
      return;
    }
    setLoadingGaps(true);
    try {
      const list = await fetchWeekendGaps(8, force);
      _cachedGapWeeks = list;
      setGapWeeks(list);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingGaps(false);
    }
  };

  useEffect(() => {
    loadWeekendGaps(false);
  }, []);

  const gapSymbols = useMemo(() => {
    const seen = new Set<string>();
    const ordered: { symbol: string; name: string }[] = [];
    for (const w of gapWeeks) {
      for (const item of w.items) {
        if (!seen.has(item.symbol)) {
          seen.add(item.symbol);
          ordered.push({ symbol: item.symbol, name: item.name });
        }
      }
    }
    return ordered;
  }, [gapWeeks]);

  const symbolGapHistory = useMemo(() => {
    return gapWeeks
      .map((w) => w.items.find((it) => it.symbol === gapSymbol))
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .reverse();
  }, [gapWeeks, gapSymbol]);

  const gapYDomain = useMemo((): [number, number] | ['auto', 'auto'] => {
    if (symbolGapHistory.length === 0) return ['auto', 'auto'];
    const vals = symbolGapHistory.flatMap((r) => [r.friday_close, r.monday_open]);
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = maxV - minV;
    const pad = span > 0 ? span * 0.18 : Math.max(minV * 0.002, 0.01);
    return [Number((minV - pad).toFixed(5)), Number((maxV + pad).toFixed(5))];
  }, [symbolGapHistory]);

  // Combined trade list (open first, then closed newest -> oldest)
  const allTrades = useMemo(() => {
    const validClosed = closedTrades.filter((t) => t.close_reason !== 'USER_RESET');
    return [...openTrades, ...validClosed];
  }, [openTrades, closedTrades]);

  const filteredTrades = useMemo(() => {
    if (tradeFilter === 'win') {
      return allTrades.filter((t) => (t.status === 'OPEN' ? (t.floating_pnl_usd ?? 0) > 0 : t.pnl_usd > 0));
    }
    if (tradeFilter === 'loss') {
      return allTrades.filter((t) => (t.status === 'OPEN' ? (t.floating_pnl_usd ?? 0) < 0 : t.pnl_usd < 0));
    }
    return allTrades;
  }, [allTrades, tradeFilter]);

  // Auto-select newest trade on first load
  useEffect(() => {
    if (selectedTradeId === null && allTrades.length > 0) {
      setSelectedTradeId(allTrades[0].id);
    }
  }, [allTrades, selectedTradeId]);

  const selectedTrade = useMemo(
    () => allTrades.find((t) => t.id === selectedTradeId) || filteredTrades[0] || null,
    [allTrades, filteredTrades, selectedTradeId]
  );

  // Fetch 15m replay candles for selected trade
  useEffect(() => {
    if (!selectedTrade) {
      setReplayData(null);
      return;
    }
    let active = true;
    setLoadingReplay(true);
    setReplayError(null);
    fetchTradeReplayChart(selectedTrade.id)
      .then((res) => {
        if (active) setReplayData(res);
      })
      .catch((err: unknown) => {
        if (active) setReplayError(err instanceof Error ? err.message : 'Lỗi tải biểu đồ lệnh');
      })
      .finally(() => {
        if (active) setLoadingReplay(false);
      });
    return () => {
      active = false;
    };
  }, [selectedTrade?.id]);

  return (
    <div className="flex-1 overflow-y-auto p-4 lg:p-5 max-w-[1440px] w-full mx-auto space-y-4">
      {/* 1. Weekend Gap Summary: 1 Market — Grouped Bar Chart (T6 Close vs T2 Open) */}
      <div className="bg-terminal-panel border border-terminal-border rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">
              So sánh Giá Đóng cửa Tối T6 &amp; Mở cửa Sáng T2 — {gapSymbol}
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Mỗi tuần hiển thị 2 cột đứng cạnh nhau: Đóng cửa T6 (vàng) và Mở cửa T2 tuần sau (xanh)
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadWeekendGaps(true)}
            title="Cập nhật thêm tuần mới nhất vào cơ sở dữ liệu"
            className="p-1.5 rounded-lg bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-slate-400 hover:text-white transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingGaps ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {gapSymbols.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-slate-400 mr-1">Chọn mã:</span>
            {gapSymbols.map((m) => (
              <button
                key={m.symbol}
                type="button"
                onClick={() => handleSelectGapSymbol(m.symbol)}
                title={`Xem biểu đồ T6 → T2 của ${m.symbol} (${m.name})`}
                className={`px-2.5 py-1 rounded-lg text-xs font-mono border transition ${
                  gapSymbol === m.symbol
                    ? 'bg-terminal-accent text-black border-terminal-accent font-bold'
                    : 'bg-terminal-bg hover:bg-terminal-hover border-terminal-border text-slate-300'
                }`}
              >
                {m.symbol}
              </button>
            ))}
          </div>
        )}

        {loadingGaps && symbolGapHistory.length === 0 ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-terminal-accent" />
            <span>Đang tải dữ liệu Đóng cửa T6 &amp; Mở cửa T2...</span>
          </div>
        ) : symbolGapHistory.length > 0 ? (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
            <div className="xl:col-span-7 h-56 bg-terminal-bg border border-terminal-border rounded-xl p-3">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={symbolGapHistory}
                  margin={{ top: 10, right: 14, left: 4, bottom: 4 }}
                  barGap={4}
                  barCategoryGap="24%"
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1f2630" vertical={false} />
                  <XAxis dataKey="week_label" stroke="#94a3b8" fontSize={10} />
                  <YAxis
                    domain={gapYDomain}
                    stroke="#94a3b8"
                    fontSize={10}
                    width={64}
                    tickFormatter={(v) =>
                      formatPrice(Number(v), symbolGapHistory[0]?.decimals ?? 2)
                    }
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0b0e11',
                      border: '1px solid #1f2630',
                      fontSize: '12px',
                    }}
                    formatter={(val: unknown, name: unknown) => [
                      formatPrice(Number(val), symbolGapHistory[0]?.decimals ?? 2),
                      String(name),
                    ]}
                  />
                  <Legend
                    content={() => (
                      <div className="flex items-center justify-center gap-5 pt-1 text-[11px] font-sans">
                        <span className="inline-flex items-center gap-1.5 text-terminal-accent font-medium">
                          <span className="w-2.5 h-2.5 rounded-sm bg-[#ffcf01] inline-block" />
                          Đóng cửa T6
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-terminal-up font-medium">
                          <span className="w-2.5 h-2.5 rounded-sm bg-[#0ecb81] inline-block" />
                          Mở cửa T2
                        </span>
                      </div>
                    )}
                  />
                  <Bar dataKey="friday_close" name="Đóng cửa T6" fill="#ffcf01" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="monday_open" name="Mở cửa T2" fill="#0ecb81" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div
              className={`xl:col-span-5 relative bg-terminal-bg border border-terminal-border rounded-xl overflow-hidden transition-all duration-300 ${
                !expandGapTable && symbolGapHistory.length > 5 ? 'h-56' : ''
              }`}
            >
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-[11px] text-slate-500 border-b border-terminal-border">
                    <tr>
                      <th className="text-left px-3 py-2">Tuần</th>
                      <th className="text-right px-3 py-2 text-terminal-accent">Đóng T6</th>
                      <th className="text-right px-3 py-2 text-terminal-up">Mở T2</th>
                      <th className="text-right px-3 py-2">Chênh lệch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-terminal-border/50 font-mono">
                    {[...symbolGapHistory].reverse().map((item) => {
                      const up = item.gap_diff >= 0;
                      return (
                        <tr key={item.week_key} className="hover:bg-terminal-hover/40">
                          <td className="px-3 py-2 text-[11px] text-slate-300 whitespace-nowrap">
                            {item.week_label}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-200">
                            {formatPrice(item.friday_close, item.decimals)}
                          </td>
                          <td className="px-3 py-2 text-right text-white font-bold">
                            {formatPrice(item.monday_open, item.decimals)}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-bold whitespace-nowrap ${
                              up ? 'text-terminal-up' : 'text-terminal-down'
                            }`}
                          >
                            {up ? '+' : ''}
                            {item.gap_pct.toFixed(2)}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {symbolGapHistory.length > 5 && !expandGapTable && (
                <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-terminal-bg via-terminal-bg/90 to-transparent flex items-end justify-center pb-2">
                  <button
                    type="button"
                    onClick={() => setExpandGapTable(true)}
                    className="px-3 py-1 rounded-full bg-terminal-panel/95 hover:bg-terminal-hover border border-terminal-border text-[11px] font-medium text-terminal-accent flex items-center gap-1 shadow-lg backdrop-blur-sm transition"
                  >
                    <span>Xem thêm ({symbolGapHistory.length} tuần)</span>
                    <ChevronDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {symbolGapHistory.length > 5 && expandGapTable && (
                <div className="py-1.5 border-t border-terminal-border/60 flex justify-center bg-terminal-bg">
                  <button
                    type="button"
                    onClick={() => setExpandGapTable(false)}
                    className="px-3 py-1 rounded-full hover:bg-terminal-hover text-[11px] text-slate-400 hover:text-white flex items-center gap-1 transition"
                  >
                    <span>Thu gọn</span>
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-slate-500">
            Chưa có đủ dữ liệu nến 1h của các tuần gần đây cho mã {gapSymbol}.
          </div>
        )}
      </div>

      {/* 2. Trade Replay: Left = Placed Trades List | Right = Mini Chart with Entry / TP / SL / Exit */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* LEFT: Trade List */}
        <div className="lg:col-span-4 bg-terminal-panel border border-terminal-border rounded-xl flex flex-col h-[540px] overflow-hidden">
          <div className="px-4 py-3 border-b border-terminal-border flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                Danh sách lệnh ({filteredTrades.length})
              </h2>
              <p className="text-[10px] text-slate-500">Bấm lệnh để soi vị trí mở, TP/SL &amp; điểm dừng</p>
            </div>
            <div className="flex items-center bg-terminal-bg p-0.5 rounded-lg border border-terminal-border text-[10px]">
              {[
                { id: 'all' as const, label: 'Tất cả' },
                { id: 'win' as const, label: 'Lãi' },
                { id: 'loss' as const, label: 'Lỗ' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTradeFilter(opt.id)}
                  className={`px-2 py-1 rounded transition ${
                    tradeFilter === opt.id
                      ? 'bg-terminal-accent text-black font-bold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-terminal-border/60">
            {filteredTrades.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Chưa có lệnh nào trong danh sách.
              </div>
            ) : (
              filteredTrades.map((t) => {
                const isSelected = selectedTrade?.id === t.id;
                const isOpen = t.status === 'OPEN';
                const pnl = isOpen ? t.floating_pnl_usd ?? 0 : t.pnl_usd;
                const resVi = isOpen
                  ? { label: 'Đang chạy', colorClass: 'text-sky-400' }
                  : formatCloseReasonVi(t.close_reason, t.pnl_usd, t.breakeven_moved);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedTradeId(t.id)}
                    className={`w-full px-3.5 py-2.5 text-left transition flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-terminal-accent/10 border-l-2 border-l-terminal-accent'
                        : 'hover:bg-terminal-hover/60 border-l-2 border-l-transparent'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="font-mono font-bold text-slate-400">#{t.id}</span>
                        <span className="font-bold text-white">B{t.bot_id}</span>
                        <span className="font-mono font-bold text-terminal-accent">{t.symbol}</span>
                        <span
                          className={`inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.2 rounded ${
                            t.side === 'BUY'
                              ? 'bg-emerald-500/15 text-terminal-up'
                              : 'bg-red-500/15 text-terminal-down'
                          }`}
                        >
                          {t.side === 'BUY' ? (
                            <TrendingUp className="w-2.5 h-2.5" />
                          ) : (
                            <TrendingDown className="w-2.5 h-2.5" />
                          )}
                          {t.side}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        {formatVnDateTime(t.opened_at)} •{' '}
                        <span className={`font-sans font-semibold ${resVi.colorClass}`}>
                          {resVi.label}
                        </span>
                      </div>
                    </div>

                    <div
                      className={`font-mono text-xs font-black shrink-0 ${
                        pnl > 0
                          ? 'text-terminal-up'
                          : pnl < 0
                          ? 'text-terminal-down'
                          : 'text-slate-400'
                      }`}
                    >
                      {formatSignedUsd(pnl)}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT: Mini Candlestick Replay Chart */}
        <div className="lg:col-span-8 bg-terminal-panel border border-terminal-border rounded-xl p-4 flex flex-col h-[540px] gap-3">
          {selectedTrade ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-terminal-border">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs text-slate-400">#{selectedTrade.id}</span>
                    <span className="text-sm font-bold text-white">
                      Bot #{selectedTrade.bot_id} • {selectedTrade.symbol}
                    </span>
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                        selectedTrade.side === 'BUY'
                          ? 'bg-emerald-500/15 text-terminal-up'
                          : 'bg-red-500/15 text-terminal-down'
                      }`}
                    >
                      {selectedTrade.side}
                    </span>
                    <span
                      className={`font-mono text-sm font-black ${
                        (selectedTrade.status === 'OPEN'
                          ? selectedTrade.floating_pnl_usd ?? 0
                          : selectedTrade.pnl_usd) >= 0
                          ? 'text-terminal-up'
                          : 'text-terminal-down'
                      }`}
                    >
                      {formatSignedUsd(
                        selectedTrade.status === 'OPEN'
                          ? selectedTrade.floating_pnl_usd ?? 0
                          : selectedTrade.pnl_usd
                      )}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <span>Mở: {formatVnDateTime(selectedTrade.opened_at)}</span>
                    {selectedTrade.closed_at && (
                      <span>Đóng: {formatVnDateTime(selectedTrade.closed_at)}</span>
                    )}
                    <span>
                      AI {selectedTrade.ai_score > 0 ? '+' : ''}
                      {selectedTrade.ai_score} • TA {selectedTrade.ta_score > 0 ? '+' : ''}
                      {selectedTrade.ta_score}
                    </span>
                  </div>
                </div>

                {onInspectTrade && (
                  <button
                    type="button"
                    onClick={() => onInspectTrade(selectedTrade)}
                    title="Xem hồ sơ chi tiết và 5 link bài báo gốc của lệnh này"
                    className="px-3 py-1.5 rounded-lg bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-xs text-terminal-accent flex items-center gap-1.5 transition"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Hồ sơ &amp; Tin tức</span>
                  </button>
                )}
              </div>

              {/* Quick Entry / SL / TP / Exit Strip */}
              {(() => {
                const dec = replayData?.decimals ?? 2;
                const { slUsd, tpUsd } = calcSlTpUsd(selectedTrade);
                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
                    <div className="bg-terminal-bg border border-terminal-border rounded-lg px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-500 font-sans">Giá vào (Entry)</div>
                      <div className="text-terminal-accent font-bold">
                        {formatPrice(selectedTrade.entry_price, dec)}
                      </div>
                    </div>
                    <div className="bg-terminal-bg border border-terminal-border rounded-lg px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-500 font-sans">Chốt lời (TP)</div>
                      <div className="text-terminal-up font-bold">
                        {formatPrice(selectedTrade.tp_price, dec)} ({formatSignedUsd(tpUsd)})
                      </div>
                    </div>
                    <div className="bg-terminal-bg border border-terminal-border rounded-lg px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-500 font-sans">Cắt lỗ (SL)</div>
                      <div className="text-terminal-down font-bold">
                        {formatPrice(selectedTrade.sl_price, dec)} ({formatSignedUsd(slUsd)})
                      </div>
                    </div>
                    <div className="bg-terminal-bg border border-terminal-border rounded-lg px-2.5 py-1.5">
                      <div className="text-[10px] text-slate-500 font-sans">
                        {selectedTrade.status === 'OPEN' ? 'Giá hiện tại' : 'Điểm dừng / Đóng'}
                      </div>
                      <div className="text-white font-bold">
                        {formatPrice(
                          selectedTrade.status === 'OPEN'
                            ? selectedTrade.current_price ?? selectedTrade.entry_price
                            : selectedTrade.exit_price,
                          dec
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Candlestick Chart */}
              <div className="flex-1 min-h-0 relative">
                {loadingReplay ? (
                  <div className="w-full h-full flex items-center justify-center gap-2 text-xs text-slate-400 bg-terminal-bg rounded-xl border border-terminal-border">
                    <Loader2 className="w-4 h-4 animate-spin text-terminal-accent" />
                    <span>Đang dựng lại biểu đồ nến 15m cho lệnh #{selectedTrade.id}...</span>
                  </div>
                ) : replayError ? (
                  <div className="w-full h-full flex items-center justify-center text-xs text-terminal-down bg-terminal-bg rounded-xl border border-terminal-border p-4">
                    {replayError}
                  </div>
                ) : replayData && replayData.candles.length > 0 ? (
                  <TradeReplayChart
                    trade={selectedTrade}
                    candles={replayData.candles}
                    decimals={replayData.decimals}
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-slate-500 bg-terminal-bg rounded-xl border border-terminal-border">
                    Chưa có dữ liệu nến 15m cho khoảng thời gian của lệnh này.
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
              Chọn 1 lệnh ở danh sách bên trái để xem biểu đồ chi tiết.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
