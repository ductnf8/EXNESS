import React, { useMemo, useState } from 'react';
import {
  FlaskConical,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { BotsOverviewResponse, BotTrade, Ticker } from '../types';
import {
  explainTradeOutcome,
  formatCloseReasonVi,
  formatSignedUsd,
  formatVnDateTime,
} from '../api';
import { ShadowHourlyAnalytics } from './ShadowHourlyAnalytics';

interface ShadowDashboardProps {
  overview: BotsOverviewResponse | null;
  tickers: Ticker[];
  onRefresh: () => void;
  onInspectTrade: (trade: BotTrade) => void;
}

export const ShadowDashboard: React.FC<ShadowDashboardProps> = ({
  overview,
  tickers,
  onRefresh,
  onInspectTrade,
}) => {
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'LAB' | 'BOTS'>('ALL');

  const symbolNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const tk of tickers) m.set(tk.symbol, tk.name);
    return m;
  }, [tickers]);

  const rawOpen = overview?.shadow_open_trades ?? [];
  const rawClosed = overview?.shadow_closed_trades ?? [];

  const filterFn = (t: BotTrade) => {
    if (sourceFilter === 'LAB') return t.bot_id === 0;
    if (sourceFilter === 'BOTS') return t.bot_id > 0;
    return true;
  };

  const openTrades = useMemo(() => rawOpen.filter(filterFn), [rawOpen, sourceFilter]);
  const closedTrades = useMemo(() => rawClosed.filter(filterFn), [rawClosed, sourceFilter]);

  // Clean sequential STT (1..M) starting from #1 strictly for Shadow trades
  const shadowSeqMap = useMemo(() => {
    const m = new Map<number, number>();
    [...rawClosed, ...rawOpen]
      .sort((a, b) => a.opened_at - b.opened_at || a.id - b.id)
      .forEach((tr, idx) => m.set(tr.id, idx + 1));
    return m;
  }, [rawClosed, rawOpen]);

  const kpis = useMemo(() => {
    const validClosed = closedTrades.filter((t) => t.close_reason !== 'MANUAL_RESET');
    const wins = validClosed.filter((t) => t.pnl_usd > 0);
    const losses = validClosed.filter((t) => t.pnl_usd < 0);
    const gWin = wins.reduce((s, t) => s + t.pnl_usd, 0);
    const gLoss = Math.abs(losses.reduce((s, t) => s + t.pnl_usd, 0));
    const closedPnl = validClosed.reduce((s, t) => s + t.pnl_usd, 0);
    const fltPnl = openTrades.reduce((s, t) => s + (t.floating_pnl_usd ?? 0), 0);
    const wr = validClosed.length > 0 ? (wins.length / validClosed.length) * 100 : 0;
    const pf = gLoss > 0 ? gWin / gLoss : gWin > 0 ? 3.0 : 0;
    return {
      totalPnl: closedPnl + fltPnl,
      closedPnl,
      fltPnl,
      wins: wins.length,
      losses: losses.length,
      closedCount: validClosed.length,
      wr,
      pf,
      labOpen: rawOpen.filter((t) => t.bot_id === 0).length,
      labClosed: rawClosed.filter((t) => t.bot_id === 0).length,
      botOpen: rawOpen.filter((t) => t.bot_id > 0).length,
      botClosed: rawClosed.filter((t) => t.bot_id > 0).length,
    };
  }, [openTrades, closedTrades, rawOpen, rawClosed]);

  // Performance breakdown by symbol
  const bySymbol = useMemo(() => {
    const map = new Map<
      string,
      { symbol: string; trades: number; wins: number; gWin: number; gLoss: number; pnl: number }
    >();
    for (const t of closedTrades) {
      if (t.close_reason === 'MANUAL_RESET') continue;
      let row = map.get(t.symbol);
      if (!row) {
        row = { symbol: t.symbol, trades: 0, wins: 0, gWin: 0, gLoss: 0, pnl: 0 };
        map.set(t.symbol, row);
      }
      row.trades += 1;
      if (t.pnl_usd > 0) {
        row.wins += 1;
        row.gWin += t.pnl_usd;
      } else if (t.pnl_usd < 0) {
        row.gLoss += Math.abs(t.pnl_usd);
      }
      row.pnl += t.pnl_usd;
    }
    return Array.from(map.values())
      .map((r) => ({
        ...r,
        wr: r.trades > 0 ? (r.wins / r.trades) * 100 : 0,
        pf: r.gLoss > 0 ? r.gWin / r.gLoss : r.gWin > 0 ? 3.0 : 0,
      }))
      .sort((a, b) => b.pnl - a.pnl);
  }, [closedTrades]);

  // Performance breakdown by Shadow source (Lab vs B1 vs B4...)
  const byActor = useMemo(() => {
    const map = new Map<
      number,
      { botId: number; label: string; open: number; trades: number; wins: number; pnl: number }
    >();
    const ensure = (id: number) => {
      let r = map.get(id);
      if (!r) {
        r = {
          botId: id,
          label: id === 0 ? 'Shadow Lab (Đa thị trường)' : `Bot #${id} (Shadow)`,
          open: 0,
          trades: 0,
          wins: 0,
          pnl: 0,
        };
        map.set(id, r);
      }
      return r;
    };
    ensure(0);
    for (const b of overview?.bots ?? []) {
      if (b.shadow_mode) ensure(b.id);
    }
    for (const t of rawOpen) {
      const r = ensure(t.bot_id);
      r.open += 1;
      r.pnl += t.floating_pnl_usd ?? 0;
    }
    for (const t of rawClosed) {
      if (t.close_reason === 'MANUAL_RESET') continue;
      const r = ensure(t.bot_id);
      r.trades += 1;
      if (t.pnl_usd > 0) r.wins += 1;
      r.pnl += t.pnl_usd;
    }
    return Array.from(map.values()).sort((a, b) => a.botId - b.botId);
  }, [rawOpen, rawClosed, overview?.bots]);

  if (!overview) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
        Đang tải dữ liệu Dashboard Shadow...
      </div>
    );
  }

  const pnlUp = kpis.totalPnl >= 0;

  return (
    <div className="flex-1 overflow-y-auto p-5 max-w-[1440px] w-full mx-auto space-y-5">
      {/* Page Title */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <FlaskConical className="w-4 h-4 text-violet-400" />
            <h1 className="text-base font-bold text-white tracking-tight">Dashboard Shadow</h1>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-violet-500/15 text-violet-300 border border-violet-500/40">
              <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-pulse" />
              Chạy nháp • 0 rủi ro vốn thật
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Theo dõi độc lập Shadow Lab (tối đa 5 mã song song) &amp; các Bot đang bật Shadow • {overview.vn_time_str}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex bg-terminal-panel p-0.5 rounded-lg border border-terminal-border text-[11px]">
            {[
              { id: 'ALL' as const, label: 'Tất cả Shadow' },
              { id: 'LAB' as const, label: 'Shadow Lab' },
              { id: 'BOTS' as const, label: 'Bot Shadow' },
            ].map((opt) => (
              <button
                key={opt.id}
                onClick={() => setSourceFilter(opt.id)}
                className={`px-2.5 py-1 rounded-md transition ${
                  sourceFilter === opt.id
                    ? 'bg-violet-500 text-white font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <button
            onClick={onRefresh}
            title="Làm mới dữ liệu Shadow"
            className="p-2 rounded-lg bg-terminal-panel border border-terminal-border text-slate-400 hover:text-white transition"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-terminal-panel border border-violet-500/30 rounded-xl p-5">
          <div className="text-xs text-slate-400">Tổng Lãi / Lỗ Shadow</div>
          <div
            className={`text-2xl font-mono font-bold mt-1.5 ${
              pnlUp ? 'text-terminal-up' : 'text-terminal-down'
            }`}
          >
            {formatSignedUsd(kpis.totalPnl)}
          </div>
          <div className="text-xs text-slate-500 font-mono mt-1">
            Đã đóng {formatSignedUsd(kpis.closedPnl)} • Đang chạy {formatSignedUsd(kpis.fltPnl)}
          </div>
        </div>

        <div className="bg-terminal-panel border border-terminal-border rounded-xl p-5">
          <div className="text-xs text-slate-400">Tỉ lệ thắng (Shadow WR)</div>
          <div className="text-2xl font-mono font-bold text-violet-300 mt-1.5">
            {kpis.wr.toFixed(1)}%
          </div>
          <div className="text-xs text-slate-500 font-mono mt-1">
            {kpis.wins} thắng • {kpis.losses} thua ({kpis.closedCount} đóng)
          </div>
        </div>

        <div className="bg-terminal-panel border border-terminal-border rounded-xl p-5">
          <div className="text-xs text-slate-400">Profit Factor (Shadow)</div>
          <div className="text-2xl font-mono font-bold text-white mt-1.5">
            {kpis.pf.toFixed(2)}
          </div>
          <div className="text-xs text-slate-500 font-mono mt-1">
            {openTrades.length} lệnh Shadow đang chạy
          </div>
        </div>

        <div className="bg-terminal-panel border border-terminal-border rounded-xl p-5">
          <div className="text-xs text-slate-400">Phân bổ Shadow</div>
          <div className="text-lg font-mono font-bold text-white mt-1.5">
            Lab {kpis.labOpen}/5 đang mở
          </div>
          <div className="text-xs text-slate-500 font-mono mt-1">
            Lab: {kpis.labClosed} đóng • Bot Shadow: {kpis.botOpen} mở / {kpis.botClosed} đóng
          </div>
        </div>
      </div>

      {/* Middle Row: Per-Symbol Performance + Actors & Limits */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Per-symbol table */}
        <div className="lg:col-span-7 bg-terminal-panel border border-terminal-border rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Hiệu suất Shadow theo Thị trường
            </h2>
            <span className="text-[11px] text-slate-500">{bySymbol.length} mã đã có lệnh đóng</span>
          </div>
          {bySymbol.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Chưa có lệnh Shadow đã đóng nào. Shadow Lab đang quét ngầm 10 thị trường mỗi 2 phút.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead className="text-[11px] text-slate-500 border-b border-terminal-border">
                <tr>
                  <th className="text-left py-2">Thị trường</th>
                  <th className="text-right py-2">Thắng / Tổng</th>
                  <th className="text-right py-2">WR</th>
                  <th className="text-right py-2">PF</th>
                  <th className="text-right py-2">Lãi / Lỗ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-terminal-border/50 font-mono">
                {bySymbol.map((s) => (
                  <tr key={s.symbol}>
                    <td className="py-2 font-sans">
                      <span className="font-bold text-terminal-accent font-mono">{s.symbol}</span>
                      {symbolNameMap.get(s.symbol) && (
                        <span className="text-[10px] text-slate-500 ml-2">
                          {symbolNameMap.get(s.symbol)}
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right text-slate-400">
                      {s.wins} / {s.trades}
                    </td>
                    <td className="py-2 text-right text-violet-300 font-bold">
                      {s.wr.toFixed(1)}%
                    </td>
                    <td className="py-2 text-right text-slate-300">{s.pf.toFixed(2)}</td>
                    <td
                      className={`py-2 text-right font-bold ${
                        s.pnl >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                      }`}
                    >
                      {formatSignedUsd(s.pnl)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Shadow actors + active guardrails */}
        <div className="lg:col-span-5 bg-terminal-panel border border-terminal-border rounded-xl p-5 flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300 mb-3">
              Hiệu suất theo nguồn chạy Shadow
            </h2>
            <table className="w-full text-xs">
              <thead className="text-[11px] text-slate-500 border-b border-terminal-border">
                <tr>
                  <th className="text-left py-2">Nguồn</th>
                  <th className="text-right py-2">Mở</th>
                  <th className="text-right py-2">Đóng (WR)</th>
                  <th className="text-right py-2">PnL</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-terminal-border/50 font-mono">
                {byActor.map((a) => {
                  const wr = a.trades > 0 ? (a.wins / a.trades) * 100 : 0;
                  return (
                    <tr key={a.botId}>
                      <td className="py-2 font-sans text-slate-200 font-medium">{a.label}</td>
                      <td className="py-2 text-right text-violet-300">{a.open}</td>
                      <td className="py-2 text-right text-slate-400">
                        {a.trades} ({wr.toFixed(0)}%)
                      </td>
                      <td
                        className={`py-2 text-right font-bold ${
                          a.pnl >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                        }`}
                      >
                        {formatSignedUsd(a.pnl)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="bg-terminal-bg border border-violet-500/25 rounded-lg p-3 text-[11px] text-slate-400 space-y-1">
            <div className="flex items-center gap-1.5 text-violet-300 font-semibold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Quy tắc giới hạn của Shadow Lab</span>
            </div>
            <div>• Chạy ngầm 24/7, tối đa <strong className="text-slate-200">5 thị trường mở cùng lúc</strong> (1 lệnh/mã).</div>
            <div>• Rủi ro giả lập <strong className="text-slate-200">$50/lệnh</strong> • Time-Stop <strong className="text-slate-200">8 giờ</strong> • SL Cooldown <strong className="text-slate-200">60 phút</strong>.</div>
            <div>• Dùng ké cache Gemini (tốn thêm <strong className="text-terminal-up">0 quota</strong>) • Đổ kết quả vào bảng Nguồn tin.</div>
          </div>
        </div>
      </div>

      {/* Hourly Analytics: Worst-Losing Markets by Hour + 2 Interactive Charts */}
      <ShadowHourlyAnalytics closedTrades={closedTrades} symbolNameMap={symbolNameMap} />

      {/* Bottom Row: Open & Closed Shadow Trades */}
      <div className="bg-terminal-panel border border-terminal-border rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-terminal-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setTab('open')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition ${
                tab === 'open'
                  ? 'bg-violet-500 text-white font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Shadow đang chạy ({openTrades.length})
            </button>
            <button
              onClick={() => setTab('closed')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition ${
                tab === 'closed'
                  ? 'bg-violet-500 text-white font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Lịch sử Shadow ({closedTrades.length})
            </button>
          </div>
          <span className="text-[11px] text-slate-500">
            Click vào bất kỳ lệnh nào để xem hồ sơ chi tiết &amp; 5 link tin tức gốc
          </span>
        </div>

        <div className="overflow-x-auto">
          {tab === 'open' ? (
            openTrades.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                Hiện chưa có lệnh Shadow nào đang mở.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-terminal-bg/60 text-[11px] text-slate-500 border-b border-terminal-border">
                  <tr>
                    <th className="text-left px-3 py-2.5 w-14">STT</th>
                    <th className="text-left px-4 py-2.5">Nguồn / Thị trường</th>
                    <th className="text-left px-4 py-2.5">Chiều</th>
                    <th className="text-right px-4 py-2.5">Entry → Hiện tại</th>
                    <th className="text-right px-4 py-2.5">SL / TP</th>
                    <th className="text-right px-4 py-2.5">Rủi ro</th>
                    <th className="text-right px-4 py-2.5">Lãi / Lỗ</th>
                    <th className="text-right px-4 py-2.5">Mở lúc</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-terminal-border/60 font-mono">
                  {openTrades.map((t) => {
                    const flt = t.floating_pnl_usd ?? 0;
                    return (
                      <tr
                        key={t.id}
                        onClick={() => onInspectTrade(t)}
                        className="hover:bg-terminal-hover/60 cursor-pointer"
                      >
                        <td className="px-3 py-3 text-slate-400 font-semibold" title={`DB ID #${t.id}`}>
                          #{shadowSeqMap.get(t.id) ?? t.id}
                        </td>
                        <td className="px-4 py-3 font-sans">
                          <span className="font-bold text-white">
                            {t.bot_id === 0 ? 'Lab' : `B${t.bot_id}`}
                          </span>
                          <span className="text-[9px] font-mono font-semibold px-1.5 py-0.5 ml-1.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/40">
                            Shadow
                          </span>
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
                          <div className="text-terminal-down">SL {t.sl_price}</div>
                          <div className="text-terminal-up">TP {t.tp_price}</div>
                        </td>
                        <td className="px-4 py-3 text-right text-slate-400">
                          ${t.risk_usd.toFixed(2)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-bold ${
                            flt >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                          }`}
                        >
                          {formatSignedUsd(flt)}
                        </td>
                        <td className="px-4 py-3 text-right text-[11px] text-slate-400">
                          {formatVnDateTime(t.opened_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : closedTrades.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Chưa có lệnh Shadow nào đã đóng.
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-terminal-bg/60 text-[11px] text-slate-500 border-b border-terminal-border">
                <tr>
                  <th className="text-left px-3 py-2.5 w-14">STT</th>
                  <th className="text-left px-4 py-2.5">Nguồn / Thị trường</th>
                  <th className="text-left px-4 py-2.5">Chiều</th>
                  <th className="text-right px-4 py-2.5">Entry → Exit</th>
                  <th className="text-left px-4 py-2.5">Kết quả</th>
                  <th className="text-right px-4 py-2.5">Lãi / Lỗ</th>
                  <th className="text-right px-4 py-2.5">Thời gian Mở / Đóng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-terminal-border/50 font-mono">
                {closedTrades.map((t) => {
                  const resVi = formatCloseReasonVi(t.close_reason, t.pnl_usd, t.breakeven_moved);
                  return (
                    <tr
                      key={t.id}
                      onClick={() => onInspectTrade(t)}
                      className="hover:bg-terminal-hover/60 cursor-pointer"
                    >
                      <td className="px-3 py-2.5 text-slate-400 font-semibold" title={`DB ID #${t.id}`}>
                        #{shadowSeqMap.get(t.id) ?? t.id}
                      </td>
                      <td className="px-4 py-2.5 font-sans">
                        <span className="font-bold text-white">
                          {t.bot_id === 0 ? 'Lab' : `B${t.bot_id}`}
                        </span>
                        <span className="text-[9px] font-mono font-semibold px-1.5 py-0.5 ml-1.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/40">
                          Shadow
                        </span>
                        <span className="text-terminal-accent font-mono ml-2">{t.symbol}</span>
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
          )}
        </div>
      </div>
    </div>
  );
};
