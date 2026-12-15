import React, { useEffect, useMemo, useState } from 'react';
import {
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
import { AlertTriangle, BarChart3, Clock } from 'lucide-react';
import { BotTrade } from '../types';
import { formatSignedUsd } from '../api';

interface ShadowHourlyAnalyticsProps {
  closedTrades: BotTrade[];
  symbolNameMap: Map<string, string>;
}

interface CellStat {
  wins: number;
  losses: number;
  trades: number;
  pnl: number;
}

/** Extract VN hour (UTC+7, 0..23) from unix timestamp in seconds */
function getVnHour(unixSec: number): number {
  const ms = (unixSec + 7 * 3600) * 1000;
  return new Date(ms).getUTCHours();
}

function fmtHour(h: number): string {
  return `${String(h).padStart(2, '0')}h`;
}

export const ShadowHourlyAnalytics: React.FC<ShadowHourlyAnalyticsProps> = ({
  closedTrades,
  symbolNameMap,
}) => {
  const validTrades = useMemo(
    () => closedTrades.filter((t) => t.close_reason !== 'MANUAL_RESET'),
    [closedTrades]
  );

  // Build matrix: hour (0..23) -> symbol -> CellStat, plus list of symbols & worst-per-hour summary
  const {
    symbols,
    hourTotals,
    matrix,
    worstHours,
    defaultHour,
    defaultSymbol,
  } = useMemo(() => {
    const symSet = new Set<string>();
    const symPnl = new Map<string, number>();
    const mat = new Map<number, Map<string, CellStat>>();
    const hTot = new Map<number, CellStat>();

    for (let h = 0; h < 24; h++) {
      mat.set(h, new Map());
      hTot.set(h, { wins: 0, losses: 0, trades: 0, pnl: 0 });
    }

    for (const t of validTrades) {
      const h = getVnHour(t.opened_at);
      symSet.add(t.symbol);
      const isWin = t.pnl_usd > 0;
      const isLoss = t.pnl_usd < 0;

      const hMap = mat.get(h)!;
      let cell = hMap.get(t.symbol);
      if (!cell) {
        cell = { wins: 0, losses: 0, trades: 0, pnl: 0 };
        hMap.set(t.symbol, cell);
      }
      cell.trades += 1;
      if (isWin) cell.wins += 1;
      else if (isLoss) cell.losses += 1;
      cell.pnl += t.pnl_usd;

      const tot = hTot.get(h)!;
      tot.trades += 1;
      if (isWin) tot.wins += 1;
      else if (isLoss) tot.losses += 1;
      tot.pnl += t.pnl_usd;

      symPnl.set(t.symbol, (symPnl.get(t.symbol) ?? 0) + t.pnl_usd);
    }

    // Sort symbols by worst PnL first so losing markets are easy to spot
    const sortedSyms = Array.from(symSet).sort(
      (a, b) => (symPnl.get(a) ?? 0) - (symPnl.get(b) ?? 0)
    );

    // For each hour that has at least 1 losing trade, identify the worst-losing symbol
    const worstList: Array<{
      hour: number;
      totalTrades: number;
      totalLosses: number;
      totalPnl: number;
      worstSymbol: string;
      worstLosses: number;
      worstTrades: number;
      worstLossRate: number;
      worstPnl: number;
    }> = [];

    for (let h = 0; h < 24; h++) {
      const tot = hTot.get(h)!;
      if (tot.trades === 0) continue;
      const hMap = mat.get(h)!;
      let worstSym = '';
      let worstCell: CellStat | null = null;
      for (const [sym, c] of hMap.entries()) {
        if (
          !worstCell ||
          c.losses > worstCell.losses ||
          (c.losses === worstCell.losses && c.pnl < worstCell.pnl)
        ) {
          worstSym = sym;
          worstCell = c;
        }
      }
      if (worstCell && worstCell.losses > 0) {
        worstList.push({
          hour: h,
          totalTrades: tot.trades,
          totalLosses: tot.losses,
          totalPnl: tot.pnl,
          worstSymbol: worstSym,
          worstLosses: worstCell.losses,
          worstTrades: worstCell.trades,
          worstLossRate: (worstCell.losses / worstCell.trades) * 100,
          worstPnl: worstCell.pnl,
        });
      }
    }

    worstList.sort((a, b) => a.totalPnl - b.totalPnl || b.totalLosses - a.totalLosses);

    const defHour = worstList.length > 0 ? worstList[0].hour : 19;
    const defSym = sortedSyms[0] ?? 'ETH/USD';

    return {
      symbols: sortedSyms,
      hourTotals: hTot,
      matrix: mat,
      worstHours: worstList,
      defaultHour: defHour,
      defaultSymbol: defSym,
    };
  }, [validTrades]);

  const [selectedHour, setSelectedHour] = useState<number>(defaultHour);
  const [selectedSymbol, setSelectedSymbol] = useState<string>(defaultSymbol);

  useEffect(() => {
    if (!hourTotals.get(selectedHour)?.trades && worstHours.length > 0) {
      setSelectedHour(worstHours[0].hour);
    }
  }, [worstHours, hourTotals, selectedHour]);

  useEffect(() => {
    if (symbols.length > 0 && !symbols.includes(selectedSymbol)) {
      setSelectedSymbol(symbols[0]);
    }
  }, [symbols, selectedSymbol]);

  // Chart 1 data: for selectedHour -> each symbol's Win% & Loss%
  const chart1Data = useMemo(() => {
    const hMap = matrix.get(selectedHour);
    if (!hMap) return [];
    return Array.from(hMap.entries())
      .map(([symbol, c]) => {
        const winPct = c.trades > 0 ? Number(((c.wins / c.trades) * 100).toFixed(1)) : 0;
        const lossPct = c.trades > 0 ? Number(((c.losses / c.trades) * 100).toFixed(1)) : 0;
        return {
          symbol,
          winPct,
          lossPct,
          wins: c.wins,
          losses: c.losses,
          trades: c.trades,
          pnl: Number(c.pnl.toFixed(2)),
        };
      })
      .sort((a, b) => b.lossPct - a.lossPct || a.pnl - b.pnl);
  }, [matrix, selectedHour]);

  // Chart 2 data: for selectedSymbol -> 00h..23h PnL ($) & Win/Loss
  const chart2Data = useMemo(() => {
    const rows: Array<{
      hourLabel: string;
      hour: number;
      pnl: number;
      wins: number;
      losses: number;
      trades: number;
      winPct: number;
    }> = [];
    for (let h = 0; h < 24; h++) {
      const c = matrix.get(h)?.get(selectedSymbol);
      const trades = c?.trades ?? 0;
      const wins = c?.wins ?? 0;
      const losses = c?.losses ?? 0;
      const pnl = Number((c?.pnl ?? 0).toFixed(2));
      rows.push({
        hourLabel: fmtHour(h),
        hour: h,
        pnl,
        wins,
        losses,
        trades,
        winPct: trades > 0 ? Number(((wins / trades) * 100).toFixed(1)) : 0,
      });
    }
    return rows;
  }, [matrix, selectedSymbol]);

  const selectedSymbolSummary = useMemo(() => {
    let wins = 0;
    let losses = 0;
    let pnl = 0;
    let worstHr = -1;
    let worstPnl = 0;
    let bestHr = -1;
    let bestPnl = 0;
    for (const r of chart2Data) {
      wins += r.wins;
      losses += r.losses;
      pnl += r.pnl;
      if (r.trades > 0 && (worstHr === -1 || r.pnl < worstPnl)) {
        worstHr = r.hour;
        worstPnl = r.pnl;
      }
      if (r.trades > 0 && (bestHr === -1 || r.pnl > bestPnl)) {
        bestHr = r.hour;
        bestPnl = r.pnl;
      }
    }
    const trades = wins + losses;
    return {
      trades,
      wins,
      losses,
      pnl,
      wr: trades > 0 ? (wins / trades) * 100 : 0,
      worstHr,
      worstPnl,
      bestHr,
      bestPnl,
    };
  }, [chart2Data]);

  if (validTrades.length === 0) {
    return null;
  }

  return (
    <div className="space-y-5">
      {/* Strip: Điểm nóng thị trường hay lỗ nhất theo khung giờ */}
      <div className="bg-terminal-panel border border-terminal-border rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-terminal-down" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
              Cảnh báo theo giờ (VN): Thị trường hay có lệnh lỗ nhất
            </h2>
          </div>
          <span className="text-[11px] text-slate-500">
            Click vào một khung giờ để soi chi tiết ở Biểu đồ 1 bên dưới
          </span>
        </div>

        {worstHours.length === 0 ? (
          <div className="text-xs text-slate-500 py-4 text-center">
            Chưa có khung giờ nào ghi nhận lệnh lỗ.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {worstHours.slice(0, 6).map((item) => {
              const active = selectedHour === item.hour;
              return (
                <button
                  key={item.hour}
                  type="button"
                  onClick={() => setSelectedHour(item.hour)}
                  className={`text-left rounded-lg p-3 border transition ${
                    active
                      ? 'bg-terminal-down/15 border-terminal-down/60'
                      : 'bg-terminal-bg border-terminal-border hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-bold text-white">
                      {fmtHour(item.hour)}:00
                    </span>
                    <span className="text-[10px] font-mono text-terminal-down font-semibold">
                      {formatSignedUsd(item.totalPnl)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-1">
                    <span className="text-[11px] font-mono font-bold text-terminal-accent">
                      {item.worstSymbol}
                    </span>
                    <span className="text-[10px] font-mono text-rose-300">
                      Lỗ {item.worstLosses}/{item.worstTrades} ({item.worstLossRate.toFixed(0)}%)
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                    Mã này: {formatSignedUsd(item.worstPnl)}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 2 Interactive Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* CHART 1: Theo giờ -> Tỉ lệ Lỗ / Lãi của từng thị trường */}
        <div className="bg-terminal-panel border border-terminal-border rounded-xl p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-violet-400" />
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Biểu đồ 1: Tỉ lệ Lãi / Lỗ từng thị trường lúc {fmtHour(selectedHour)}:00 VN
                </h2>
                <p className="text-[11px] text-slate-500">
                  So sánh % lệnh Lãi (xanh) vs % lệnh Lỗ (đỏ) của các mã mở lệnh trong khung giờ chọn
                </p>
              </div>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              {hourTotals.get(selectedHour)?.trades ?? 0} lệnh •{' '}
              <span
                className={
                  (hourTotals.get(selectedHour)?.pnl ?? 0) >= 0
                    ? 'text-terminal-up font-bold'
                    : 'text-terminal-down font-bold'
                }
              >
                {formatSignedUsd(hourTotals.get(selectedHour)?.pnl ?? 0)}
              </span>
            </span>
          </div>

          {/* 24-hour quick selector */}
          <div className="flex flex-wrap gap-1 mb-4">
            {Array.from({ length: 24 }, (_, h) => {
              const tot = hourTotals.get(h)!;
              const hasData = tot.trades > 0;
              const isSelected = selectedHour === h;
              return (
                <button
                  key={h}
                  type="button"
                  onClick={() => setSelectedHour(h)}
                  title={
                    hasData
                      ? `${fmtHour(h)}:00 — ${tot.wins}W/${tot.losses}L (${formatSignedUsd(tot.pnl)})`
                      : `${fmtHour(h)}:00 — Chưa có lệnh`
                  }
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition flex items-center gap-1 ${
                    isSelected
                      ? 'bg-violet-500 text-white border-violet-400 font-bold'
                      : hasData
                      ? 'bg-terminal-bg text-slate-300 border-terminal-border hover:border-slate-500'
                      : 'bg-terminal-bg/40 text-slate-600 border-terminal-border/40 hover:text-slate-400'
                  }`}
                >
                  <span>{fmtHour(h)}</span>
                  {hasData && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        tot.pnl >= 0 ? 'bg-terminal-up' : 'bg-terminal-down'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {chart1Data.length === 0 ? (
            <div className="h-[260px] flex items-center justify-center text-xs text-slate-500 border border-dashed border-terminal-border rounded-lg">
              Chưa có lệnh Shadow nào mở trong khung {fmtHour(selectedHour)}:00 – {fmtHour(selectedHour)}:59 VN.
            </div>
          ) : (
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={chart1Data}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" horizontal={false} />
                  <XAxis
                    type="number"
                    domain={[0, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    stroke="#334155"
                  />
                  <YAxis
                    type="category"
                    dataKey="symbol"
                    width={72}
                    tick={{ fill: '#e2e8f0', fontSize: 11, fontFamily: 'monospace' }}
                    stroke="#334155"
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const d = payload[0].payload as (typeof chart1Data)[number];
                      return (
                        <div className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs shadow-xl">
                          <div className="font-mono font-bold text-white mb-1">
                            {d.symbol} • {fmtHour(selectedHour)}:00 VN
                          </div>
                          <div className="text-terminal-up font-mono">
                            Lãi: {d.winPct}% ({d.wins}/{d.trades} lệnh)
                          </div>
                          <div className="text-terminal-down font-mono">
                            Lỗ: {d.lossPct}% ({d.losses}/{d.trades} lệnh)
                          </div>
                          <div
                            className={`mt-1 pt-1 border-t border-slate-800 font-mono font-bold ${
                              d.pnl >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                            }`}
                          >
                            Tổng PnL: {formatSignedUsd(d.pnl)}
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="winPct"
                    stackId="ratio"
                    name="Tỉ lệ Lãi (%)"
                    fill="#10b981"
                    radius={[4, 0, 0, 4]}
                    barSize={18}
                  />
                  <Bar
                    dataKey="lossPct"
                    stackId="ratio"
                    name="Tỉ lệ Lỗ (%)"
                    fill="#ef4444"
                    radius={[0, 4, 4, 0]}
                    barSize={18}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="mt-2 flex items-center justify-end gap-4 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
              Tỉ lệ Lãi (%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
              Tỉ lệ Lỗ (%)
            </span>
          </div>
        </div>

        {/* CHART 2: Chọn 1 thị trường -> Lãi / Lỗ theo từng giờ (00h..23h VN) */}
        <div className="bg-terminal-panel border border-terminal-border rounded-xl p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-terminal-accent" />
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Biểu đồ 2: Lãi / Lỗ theo giờ của {selectedSymbol}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {symbolNameMap.get(selectedSymbol) ?? selectedSymbol} • Tổng{' '}
                  {selectedSymbolSummary.trades} lệnh ({selectedSymbolSummary.wins}W/
                  {selectedSymbolSummary.losses}L, WR {selectedSymbolSummary.wr.toFixed(1)}%)
                </p>
              </div>
            </div>
            <span
              className={`text-xs font-mono font-bold ${
                selectedSymbolSummary.pnl >= 0 ? 'text-terminal-up' : 'text-terminal-down'
              }`}
            >
              {formatSignedUsd(selectedSymbolSummary.pnl)}
            </span>
          </div>

          {/* Symbol selector pills */}
          <div className="flex flex-wrap gap-1.5 mb-4">
            {symbols.map((sym) => {
              const active = selectedSymbol === sym;
              return (
                <button
                  key={sym}
                  type="button"
                  onClick={() => setSelectedSymbol(sym)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono border transition ${
                    active
                      ? 'bg-terminal-accent text-slate-950 border-terminal-accent font-bold'
                      : 'bg-terminal-bg text-slate-300 border-terminal-border hover:border-slate-500'
                  }`}
                >
                  {sym}
                </button>
              );
            })}
          </div>

          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chart2Data}
                margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                <XAxis
                  dataKey="hourLabel"
                  tick={{ fill: '#94a3b8', fontSize: 10, fontFamily: 'monospace' }}
                  interval={1}
                  stroke="#334155"
                />
                <YAxis
                  tickFormatter={(v) => `$${v}`}
                  tick={{ fill: '#94a3b8', fontSize: 11, fontFamily: 'monospace' }}
                  width={52}
                  stroke="#334155"
                />
                <ReferenceLine y={0} stroke="#475569" strokeWidth={1.2} />
                <Tooltip
                  cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const d = payload[0].payload as (typeof chart2Data)[number];
                    return (
                      <div className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs shadow-xl">
                        <div className="font-mono font-bold text-white mb-1">
                          {selectedSymbol} • {d.hourLabel}:00 – {d.hourLabel}:59 VN
                        </div>
                        {d.trades === 0 ? (
                          <div className="text-slate-500">Không có lệnh đóng trong khung giờ này</div>
                        ) : (
                          <>
                            <div
                              className={`font-mono font-bold ${
                                d.pnl >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                              }`}
                            >
                              Lãi / Lỗ: {formatSignedUsd(d.pnl)}
                            </div>
                            <div className="text-slate-300 font-mono mt-0.5">
                              {d.wins} Thắng / {d.losses} Thua (WR {d.winPct}%)
                            </div>
                          </>
                        )}
                      </div>
                    );
                  }}
                />
                <Bar dataKey="pnl" name="Lãi / Lỗ ($)" radius={[3, 3, 3, 3]}>
                  {chart2Data.map((entry) => (
                    <Cell
                      key={entry.hour}
                      fill={entry.pnl >= 0 ? '#10b981' : '#ef4444'}
                      fillOpacity={entry.trades > 0 ? 0.9 : 0.15}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
            <span>
              Giờ tốt nhất:{' '}
              {selectedSymbolSummary.bestHr >= 0 ? (
                <strong className="text-terminal-up">
                  {fmtHour(selectedSymbolSummary.bestHr)}:00 ({formatSignedUsd(selectedSymbolSummary.bestPnl)})
                </strong>
              ) : (
                '—'
              )}
            </span>
            <span>
              Giờ lỗ nặng nhất:{' '}
              {selectedSymbolSummary.worstHr >= 0 ? (
                <strong className="text-terminal-down">
                  {fmtHour(selectedSymbolSummary.worstHr)}:00 ({formatSignedUsd(selectedSymbolSummary.worstPnl)})
                </strong>
              ) : (
                '—'
              )}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
