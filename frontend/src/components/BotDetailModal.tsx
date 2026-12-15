import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  LineChart,
  Play,
  Power,
  Settings,
  TrendingDown,
  TrendingUp,
  WifiOff,
  X,
} from 'lucide-react';
import { BotInfo, BotLog, BotTrade } from '../types';
import {
  BotUptimeSlot,
  calcSlTpUsd,
  fetchBotUptime,
  formatCloseReasonVi,
  formatSignedUsd,
  formatVnDateTime,
} from '../api';

interface BotDetailModalProps {
  bot: BotInfo;
  openTrades: BotTrade[];
  closedTrades: BotTrade[];
  logs: BotLog[];
  onClose: () => void;
  onInspectTrade: (trade: BotTrade) => void;
  onFocusTradeOnChart: (trade: BotTrade) => void;
  onToggleBot?: (bot: BotInfo) => void;
  onScanNow?: (bot: BotInfo) => void;
  onOpenSettings?: (bot: BotInfo) => void;
}

export const BotDetailModal: React.FC<BotDetailModalProps> = ({
  bot,
  openTrades,
  closedTrades,
  logs,
  onClose,
  onFocusTradeOnChart,
  onToggleBot,
  onScanNow,
  onOpenSettings,
}) => {
  // Toggleable right-hand Trade Audit panel while keeping Bot popup open on the left
  const [auditTradeId, setAuditTradeId] = useState<number | null>(null);
  const [uptimeSlots, setUptimeSlots] = useState<BotUptimeSlot[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<BotUptimeSlot | null>(null);

  useEffect(() => {
    let active = true;
    fetchBotUptime(bot.id, 24)
      .then((res) => {
        if (active) {
          setUptimeSlots(res.slots || []);
          setSelectedSlot(null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [bot.id]);

  const botOpen = openTrades.filter((t) => t.bot_id === bot.id);
  const botClosed = closedTrades.filter((t) => t.bot_id === bot.id);
  const botLogs = logs.filter((l) => l.bot_id === bot.id).slice(0, 12);
  const pnlUp = bot.total_pnl_usd >= 0;

  const auditTrade: BotTrade | null = auditTradeId
    ? botOpen.find((t) => t.id === auditTradeId) ||
      botClosed.find((t) => t.id === auditTradeId) ||
      null
    : null;

  const toggleAuditTrade = (tradeId: number) => {
    setAuditTradeId((prev) => (prev === tradeId ? null : tradeId));
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full flex flex-col lg:flex-row items-stretch justify-center gap-4 transition-all duration-300 ${
          auditTrade ? 'max-w-[1320px]' : 'max-w-3xl'
        }`}
      >
        {/* LEFT POPUP: Bot Detail */}
        <div
          className={`max-h-[88vh] bg-terminal-panel border border-terminal-border rounded-xl flex flex-col overflow-hidden shadow-2xl transition-all duration-300 ${
            auditTrade ? 'w-full lg:w-[54%]' : 'w-full'
          }`}
        >
          {/* Header */}
          <div className="px-5 py-4 border-b border-terminal-border flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="w-9 h-9 rounded-lg bg-terminal-accent/15 border border-terminal-accent/40 flex items-center justify-center text-terminal-accent">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-white">{bot.name}</h3>
                  <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-terminal-bg border border-terminal-border text-terminal-accent">
                    {bot.symbol === 'AUTO' ? 'Tự chọn (10 mã)' : bot.symbol}
                  </span>
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                      botOpen.length > 0
                        ? 'bg-emerald-500/15 text-terminal-up border border-emerald-500/30'
                        : bot.enabled
                        ? bot.in_session
                          ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                          : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {botOpen.length > 0
                      ? 'Đang có lệnh'
                      : bot.enabled
                      ? bot.in_session
                        ? 'Đang canh ca'
                        : 'Chờ giờ'
                      : 'Đang tắt'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5 font-mono">
                  <Clock className="w-3 h-3 text-slate-500" />
                  <span>
                    {String(bot.start_hour).padStart(2, '0')}:00–
                    {String(bot.end_hour).padStart(2, '0')}:00 VN
                  </span>
                  <span>•</span>
                  <span>Khung {bot.timeframe}</span>
                  <span>•</span>
                  <span>Risk {bot.risk_pct}%</span>
                  <span>•</span>
                  <span>Time-Stop {bot.max_hold_hours ?? 8}h</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {onToggleBot && (
                <button
                  onClick={() => onToggleBot(bot)}
                  title={bot.enabled ? 'Tắt Bot này' : 'Bật Bot này'}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 border transition ${
                    bot.enabled
                      ? 'bg-red-500/10 text-terminal-down border-red-500/30 hover:bg-red-500/20'
                      : 'bg-emerald-500/15 text-terminal-up border-emerald-500/30 hover:bg-emerald-500/25'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  {bot.enabled ? 'Tắt' : 'Bật'}
                </button>
              )}
              {onScanNow && (
                <button
                  onClick={() => onScanNow(bot)}
                  title="Quét tín hiệu kỹ thuật + AI ngay lập tức cho Bot này"
                  className="px-2.5 py-1.5 rounded-lg text-xs bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-slate-200 flex items-center gap-1"
                >
                  <Play className="w-3 h-3 text-terminal-accent" />
                  Quét
                </button>
              )}
              {onOpenSettings && (
                <button
                  onClick={() => {
                    onClose();
                    onOpenSettings(bot);
                  }}
                  title="Mở cài đặt Bot này"
                  className="p-1.5 rounded-lg bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-slate-300 hover:text-white"
                >
                  <Settings className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                onClick={onClose}
                title="Đóng cửa sổ Bot"
                className="p-1.5 rounded-lg hover:bg-terminal-hover text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="p-5 overflow-y-auto space-y-5 text-xs">
            {/* 4 Bot KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
              <div className="bg-terminal-bg border border-terminal-border rounded-lg p-3">
                <div className="text-[11px] text-slate-400 font-sans">Số dư (Equity)</div>
                <div className="text-lg font-bold text-white mt-0.5">${bot.equity.toFixed(2)}</div>
                <div className="text-[10px] text-slate-500">Gốc ${bot.initial_balance.toFixed(2)}</div>
              </div>
              <div className="bg-terminal-bg border border-terminal-border rounded-lg p-3">
                <div className="text-[11px] text-slate-400 font-sans">Lãi / Lỗ</div>
                <div
                  className={`text-lg font-bold mt-0.5 ${
                    pnlUp ? 'text-terminal-up' : 'text-terminal-down'
                  }`}
                >
                  {pnlUp ? '+' : ''}${bot.total_pnl_usd.toFixed(2)}
                </div>
                <div className={`text-[10px] ${pnlUp ? 'text-terminal-up' : 'text-terminal-down'}`}>
                  {pnlUp ? '+' : ''}
                  {bot.total_pnl_pct.toFixed(2)}%
                </div>
              </div>
              <div className="bg-terminal-bg border border-terminal-border rounded-lg p-3">
                <div className="text-[11px] text-slate-400 font-sans">Tỉ lệ thắng</div>
                <div className="text-lg font-bold text-terminal-accent mt-0.5">
                  {bot.win_rate.toFixed(1)}%
                </div>
                <div className="text-[10px] text-slate-500">
                  {bot.wins}W / {bot.losses}L ({bot.closed_trades} lệnh)
                </div>
              </div>
              <div className="bg-terminal-bg border border-terminal-border rounded-lg p-3">
                <div className="text-[11px] text-slate-400 font-sans">Profit Factor</div>
                <div className="text-lg font-bold text-white mt-0.5">
                  {bot.profit_factor.toFixed(2)}
                </div>
                <div className="text-[10px] text-slate-500">
                  Max loss/ngày {bot.daily_max_loss_pct}%
                </div>
              </div>
            </div>

            {/* Hourly Session Health / Uptime Timeline (24h) */}
            {uptimeSlots.length > 0 && (
              <div className="bg-terminal-bg border border-terminal-border rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                    Trạng thái hoạt động theo giờ (24h gần nhất)
                  </div>
                  <div className="flex items-center gap-3 text-[10px] text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-terminal-up" /> Ổn định
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-terminal-down" /> Lỗi / Tắt máy
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {uptimeSlots.map((slot) => {
                    const isOk = slot.status === 'OK';
                    const isErr = slot.status === 'ERROR';
                    const isSelected = selectedSlot?.hour_ts === slot.hour_ts;
                    return (
                      <button
                        key={slot.hour_ts}
                        type="button"
                        onClick={() =>
                          setSelectedSlot(isSelected ? null : slot)
                        }
                        title={`${slot.date} ${slot.label} — ${slot.note}`}
                        className={`px-3 py-2 rounded-lg border font-mono text-[11px] flex flex-col items-start gap-0.5 transition text-left ${
                          isOk
                            ? 'bg-emerald-500/10 border-emerald-500/35 text-terminal-up hover:bg-emerald-500/20'
                            : isErr
                            ? 'bg-rose-500/15 border-rose-500/45 text-terminal-down hover:bg-rose-500/25'
                            : 'bg-amber-500/10 border-amber-500/40 text-amber-300 hover:bg-amber-500/20'
                        } ${isSelected ? 'ring-1 ring-white' : ''}`}
                      >
                        <div className="flex items-center gap-1.5">
                          {isOk ? (
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                          ) : isErr ? (
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                          ) : (
                            <WifiOff className="w-3 h-3 shrink-0" />
                          )}
                          <span className="font-bold">
                            ({slot.label}): {isOk ? 'OK' : isErr ? 'Lỗi' : 'Mất tín hiệu'}
                          </span>
                        </div>
                        <span className="text-[10px] opacity-75 pl-[18px]">{slot.date}</span>
                      </button>
                    );
                  })}
                </div>

                {selectedSlot && (
                  <div
                    className={`px-3 py-2 rounded-lg border text-[11px] ${
                      selectedSlot.status === 'OK'
                        ? 'bg-emerald-500/5 border-emerald-500/30 text-slate-200'
                        : 'bg-rose-500/10 border-rose-500/35 text-rose-200'
                    }`}
                  >
                    <strong className="font-mono">
                      {selectedSlot.date} ({selectedSlot.label}):
                    </strong>{' '}
                    {selectedSlot.note}
                  </div>
                )}
              </div>
            )}

            {/* Strategy / Last scan summary */}
            <div className="bg-terminal-bg border border-terminal-border rounded-lg p-3 space-y-1">
              <div className="text-[11px] font-semibold uppercase text-slate-400">
                Trạng thái phân tích gần nhất
              </div>
              <p className="text-slate-200">
                {bot.last_signal_summary || bot.strategy_note || 'Chưa có lần quét nào.'}
              </p>
            </div>

            {/* Open trades of this bot */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase text-slate-400">
                Lệnh đang chạy ({botOpen.length})
              </div>
              {botOpen.length === 0 ? (
                <div className="p-3 rounded-lg bg-terminal-bg border border-terminal-border text-slate-500">
                  Bot #{bot.id} hiện không có lệnh nào đang mở.
                </div>
              ) : (
                <div className="space-y-2">
                  {botOpen.map((t) => {
                    const flt = t.floating_pnl_usd ?? 0;
                    const { slUsd, tpUsd } = calcSlTpUsd(t);
                    const isAuditOpen = auditTradeId === t.id;
                    return (
                      <div
                        key={t.id}
                        className={`p-3 rounded-lg bg-terminal-bg border flex flex-wrap items-center justify-between gap-3 transition ${
                          isAuditOpen ? 'border-terminal-accent/70' : 'border-emerald-500/30'
                        }`}
                      >
                        <div className="flex items-center gap-3 font-mono flex-wrap">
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
                            {t.side} {t.symbol}
                          </span>
                          <span className="text-slate-300">
                            {t.entry_price} →{' '}
                            <strong className="text-white">
                              {t.current_price ?? t.entry_price}
                            </strong>
                          </span>
                          <span className="text-[11px]">
                            <span className="text-terminal-down">
                              SL {t.sl_price} ({formatSignedUsd(slUsd)})
                            </span>{' '}
                            /{' '}
                            <span className="text-terminal-up">
                              TP {t.tp_price} ({formatSignedUsd(tpUsd)})
                            </span>
                          </span>
                          <span
                            className={`font-bold ${
                              flt >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                            }`}
                          >
                            {flt >= 0 ? '+' : ''}${flt.toFixed(2)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              onClose();
                              onFocusTradeOnChart(t);
                            }}
                            title="Mở biểu đồ và hiển thị đường Entry/TP/SL của lệnh này"
                            className="px-2.5 py-1 rounded bg-terminal-panel hover:bg-terminal-hover border border-terminal-border text-[11px] text-slate-200 flex items-center gap-1"
                          >
                            <LineChart className="w-3 h-3 text-terminal-accent" />
                            Xem trên chart
                          </button>
                          <button
                            onClick={() => toggleAuditTrade(t.id)}
                            title={
                              isAuditOpen
                                ? 'Bấm để đóng bảng Hồ sơ & Link tin bên phải'
                                : 'Bấm để mở bảng Hồ sơ & Link tin ngay bên phải'
                            }
                            className={`px-2.5 py-1 rounded border text-[11px] flex items-center gap-1 transition ${
                              isAuditOpen
                                ? 'bg-terminal-accent text-black font-bold border-terminal-accent'
                                : 'bg-terminal-panel hover:bg-terminal-hover border-terminal-border text-terminal-accent'
                            }`}
                          >
                            <FileText className="w-3 h-3" />
                            Hồ sơ &amp; Link tin
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Closed trades of this bot */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase text-slate-400">
                Lịch sử lệnh của Bot #{bot.id} ({botClosed.length})
              </div>
              {botClosed.length === 0 ? (
                <div className="p-3 rounded-lg bg-terminal-bg border border-terminal-border text-slate-500">
                  Chưa có lệnh nào đã đóng.
                </div>
              ) : (
                <div className="border border-terminal-border rounded-lg overflow-hidden bg-terminal-bg">
                  <table className="w-full text-xs font-mono">
                    <thead className="text-[10px] text-slate-500 border-b border-terminal-border">
                      <tr>
                        <th className="text-left px-3 py-2">Mã / Chiều</th>
                        <th className="text-right px-3 py-2">Entry → Exit</th>
                        <th className="text-left px-3 py-2">Kết quả</th>
                        <th className="text-right px-3 py-2">PnL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-terminal-border/50">
                      {botClosed.slice(0, 10).map((t) => {
                        const isAuditOpen = auditTradeId === t.id;
                        const resVi = formatCloseReasonVi(t.close_reason, t.pnl_usd, t.breakeven_moved);
                        return (
                          <tr
                            key={t.id}
                            onClick={() => toggleAuditTrade(t.id)}
                            title="Click để bật/tắt bảng Hồ sơ & Link tin của lệnh này ở bên phải"
                            className={`cursor-pointer transition ${
                              isAuditOpen ? 'bg-terminal-accent/15' : 'hover:bg-terminal-hover'
                            }`}
                          >
                            <td className="px-3 py-2">
                              <div>
                                <span className="text-white">{t.symbol}</span>{' '}
                                <span
                                  className={
                                    t.side === 'BUY' ? 'text-terminal-up' : 'text-terminal-down'
                                  }
                                >
                                  {t.side}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {formatVnDateTime(t.opened_at)} → {t.closed_at ? formatVnDateTime(t.closed_at) : '—'}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right text-slate-300">
                              {t.entry_price} → {t.exit_price ?? '—'}
                            </td>
                            <td className={`px-3 py-2 font-sans text-[11px] font-semibold ${resVi.colorClass}`}>
                              {resVi.label}
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-bold ${
                                t.pnl_usd >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                              }`}
                            >
                              {t.pnl_usd >= 0 ? '+' : ''}${t.pnl_usd.toFixed(2)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Recent Logs */}
            {botLogs.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase text-slate-400">
                  Nhật ký gần nhất của Bot #{bot.id}
                </div>
                <div className="border border-terminal-border rounded-lg divide-y divide-terminal-border/50 bg-terminal-bg">
                  {botLogs.map((l) => (
                    <div key={l.id} className="px-3 py-2 flex items-center gap-2.5 text-[11px]">
                      <span className="font-mono text-slate-500 shrink-0">
                        {formatVnDateTime(l.timestamp)}
                      </span>
                      <span className="text-slate-300">{l.message}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT POPUP: Toggleable Trade Audit & News Links */}
        {auditTrade && (() => {
          const curPrice = auditTrade.current_price ?? auditTrade.exit_price ?? auditTrade.entry_price;
          const flt =
            auditTrade.status === 'OPEN'
              ? (auditTrade.floating_pnl_usd ?? 0)
              : auditTrade.pnl_usd;
          const { slUsd, tpUsd } = calcSlTpUsd(auditTrade);
          const newsList = auditTrade.news_evidence ?? [];

          return (
            <div className="w-full lg:w-[46%] max-h-[88vh] bg-terminal-panel border border-terminal-accent/50 rounded-xl flex flex-col overflow-hidden shadow-2xl">
              <div className="px-5 py-4 border-b border-terminal-border flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-terminal-accent" />
                    <h4 className="text-sm font-bold text-white">
                      Hồ sơ Lệnh #{auditTrade.id} • {auditTrade.symbol}
                    </h4>
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                    Mở lúc {formatVnDateTime(auditTrade.opened_at)}
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <span
                    className={`font-mono text-base font-black ${
                      flt >= 0 ? 'text-terminal-up' : 'text-terminal-down'
                    }`}
                  >
                    {formatSignedUsd(flt)}
                  </span>
                  <button
                    onClick={() => setAuditTradeId(null)}
                    title="Đóng bảng Hồ sơ & Link tin"
                    className="p-1.5 rounded-lg hover:bg-terminal-hover text-slate-400 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="p-5 overflow-y-auto space-y-4 text-xs">
                {/* Compact Price & SL/TP */}
                <div className="bg-terminal-bg border border-terminal-border rounded-xl p-3.5 grid grid-cols-3 gap-2 font-mono text-center">
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">Cắt lỗ (SL)</div>
                    <div className="text-terminal-down font-bold mt-0.5">{auditTrade.sl_price}</div>
                    <div className="text-[10px] text-terminal-down">{formatSignedUsd(slUsd)}</div>
                  </div>
                  <div className="border-x border-terminal-border">
                    <div className="text-[10px] text-slate-500 font-sans">Entry / Hiện tại</div>
                    <div className="text-white font-bold mt-0.5">{curPrice}</div>
                    <div className="text-[10px] text-slate-400">E: {auditTrade.entry_price}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 font-sans">Chốt lời (TP)</div>
                    <div className="text-terminal-up font-bold mt-0.5">{auditTrade.tp_price}</div>
                    <div className="text-[10px] text-terminal-up">{formatSignedUsd(tpUsd)}</div>
                  </div>
                </div>

                {/* Why this market + SL/TP */}
                <div className="bg-terminal-bg border border-terminal-border rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase text-terminal-accent">
                      Lý do chọn mã &amp; đặt SL/TP
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      AI {auditTrade.ai_score > 0 ? `+${auditTrade.ai_score}` : auditTrade.ai_score} | TA{' '}
                      {auditTrade.ta_score > 0 ? `+${auditTrade.ta_score}` : auditTrade.ta_score}
                    </span>
                  </div>
                  <p className="text-slate-200 leading-relaxed">{auditTrade.reason_summary}</p>
                </div>

                {/* 5 News Evidence Links */}
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase text-slate-300">
                    Bằng chứng Tin tức &amp; Link gốc ({newsList.length})
                  </div>
                  {newsList.length > 0 ? (
                    <div className="divide-y divide-terminal-border/60 border border-terminal-border rounded-xl bg-terminal-bg overflow-hidden">
                      {newsList.map((ev, idx) => (
                        <a
                          key={idx}
                          href={ev.url}
                          target="_blank"
                          rel="noreferrer"
                          title={`Mở bài gốc trên ${ev.source}`}
                          className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 hover:bg-terminal-hover transition group"
                        >
                          <div className="min-w-0">
                            <div className="text-xs text-slate-100 group-hover:text-terminal-accent font-medium line-clamp-2">
                              {ev.title}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-slate-500">
                              <span className="font-semibold text-slate-300">{ev.source}</span>
                              <span>•</span>
                              <span className="font-mono">{formatVnDateTime(ev.published_at)}</span>
                            </div>
                          </div>
                          <ExternalLink className="w-3.5 h-3.5 text-slate-500 group-hover:text-white shrink-0" />
                        </a>
                      ))}
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl border border-terminal-border bg-terminal-bg text-slate-500 text-center">
                      Chưa có bài báo đính kèm.
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};
