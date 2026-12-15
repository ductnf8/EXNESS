import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Play,
  Power,
  Radar,
  RotateCcw,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import { BotInfo, BotsOverviewResponse, Ticker } from '../types';
import {
  fetchMarketOpportunities,
  formatVnDateTime,
  MarketOpportunity,
  resetBotAccount,
  scanBotNow,
  toggleAllBots,
  updateBotConfig,
} from '../api';
import { ConfirmDialogState, ConfirmModal } from './ConfirmModal';

interface BotDashboardProps {
  tickers: Ticker[];
  overview: BotsOverviewResponse | null;
  onRefresh: () => void;
  onInspectBot: (botId: number) => void;
}

export const BotDashboard: React.FC<BotDashboardProps> = ({
  tickers,
  overview,
  onRefresh,
  onInspectBot,
}) => {
  const [busyBotId, setBusyBotId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [opportunities, setOpportunities] = useState<MarketOpportunity[]>([]);
  const [loadingOpps, setLoadingOpps] = useState<boolean>(false);
  const [selectedOpp, setSelectedOpp] = useState<MarketOpportunity | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);

  const loadOpportunities = async () => {
    setLoadingOpps(true);
    try {
      const list = await fetchMarketOpportunities();
      setOpportunities(list);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingOpps(false);
    }
  };

  useEffect(() => {
    loadOpportunities();
  }, []);

  // Edit modal state
  const [editingBot, setEditingBot] = useState<BotInfo | null>(null);
  const [editSymbol, setEditSymbol] = useState<string>('USOIL');
  const [editStart, setEditStart] = useState<number>(7);
  const [editEnd, setEditEnd] = useState<number>(11);
  const [editRisk, setEditRisk] = useState<number>(3);
  const [editMode, setEditMode] = useState<'CENT' | 'STANDARD'>('CENT');
  const [editStrategyMode, setEditStrategyMode] = useState<'HYBRID_NEWS' | 'MOMENTUM_BREAKOUT'>('HYBRID_NEWS');
  const [editShadowMode, setEditShadowMode] = useState<boolean>(false);
  const [editCloseEnd, setEditCloseEnd] = useState<boolean>(false);
  const [editMaxHold, setEditMaxHold] = useState<number>(8);
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState<boolean>(false);

  const showBanner = (type: 'ok' | 'err', text: string) => {
    setBanner({ type, text });
    window.setTimeout(() => setBanner(null), 4500);
  };

  const handleToggleBot = (bot: BotInfo) => {
    const nextState = !bot.enabled;
    setConfirmDialog({
      title: nextState ? `Bật ${bot.name}?` : `Tắt ${bot.name}?`,
      message: nextState
        ? `Bot #${bot.id} sẽ tự động quét 10 thị trường và gửi lệnh lên Exness MT5 Demo trong khung giờ ${String(bot.start_hour).padStart(2, '0')}:00–${String(bot.end_hour).padStart(2, '0')}:00 VN.`
        : `Bot #${bot.id} sẽ ngừng mở lệnh mới (các lệnh đang chạy trên Exness vẫn giữ nguyên tới khi chạm SL/TP).`,
      confirmLabel: nextState ? 'Bật Bot' : 'Tắt Bot',
      variant: nextState ? 'primary' : 'danger',
      onConfirm: async () => {
        setBusyBotId(bot.id);
        try {
          await updateBotConfig(bot.id, { enabled: nextState });
          onRefresh();
          showBanner('ok', `Bot #${bot.id}: ${nextState ? 'ĐÃ BẬT' : 'ĐÃ TẮT'}`);
        } catch (err: unknown) {
          showBanner('err', err instanceof Error ? err.message : 'Lỗi cập nhật Bot');
        } finally {
          setBusyBotId(null);
        }
      },
    });
  };

  const handleToggleAll = (enabled: boolean) => {
    setConfirmDialog({
      title: enabled ? 'Bật cả 5 Bot tự động?' : 'Tắt toàn bộ 5 Bot?',
      message: enabled
        ? 'Cả 5 Bot sẽ tự động quét thị trường và gửi lệnh lên Exness MT5 Demo theo đúng khung giờ của từng Bot.'
        : 'Toàn bộ 5 Bot sẽ ngừng mở lệnh mới. Các lệnh đang mở trên Exness vẫn tiếp tục chạy tới SL/TP.',
      confirmLabel: enabled ? 'Bật cả 5 Bot' : 'Tắt tất cả',
      variant: enabled ? 'primary' : 'danger',
      onConfirm: async () => {
        try {
          await toggleAllBots(enabled);
          onRefresh();
          showBanner('ok', enabled ? 'Đã BẬT cả 5 Bot' : 'Đã TẮT cả 5 Bot');
        } catch (err: unknown) {
          showBanner('err', err instanceof Error ? err.message : 'Lỗi bật/tắt hàng loạt');
        }
      },
    });
  };

  const handleScanNow = (bot: BotInfo) => {
    setConfirmDialog({
      title: `Quét tín hiệu ngay cho Bot #${bot.id}?`,
      message: `Hệ thống sẽ quét Top 10 thị trường ngay lập tức (bỏ qua khung giờ) và sẽ MỞ LỆNH THẬT trên Exness MT5 Demo nếu có mã đủ ngưỡng đồng thuận.`,
      confirmLabel: 'Quét ngay',
      variant: 'primary',
      onConfirm: async () => {
        setBusyBotId(bot.id);
        try {
          const res = await scanBotNow(bot.id, true);
          onRefresh();
          showBanner('ok', `Bot #${bot.id} → ${res.message}`);
        } catch (err: unknown) {
          showBanner('err', err instanceof Error ? err.message : 'Lỗi quét tín hiệu');
        } finally {
          setBusyBotId(null);
        }
      },
    });
  };

  const openEditModal = (bot: BotInfo) => {
    setEditingBot(bot);
    setEditSymbol(bot.symbol);
    setEditStart(bot.start_hour);
    setEditEnd(bot.end_hour);
    setEditRisk(bot.risk_pct);
    setEditMode(bot.account_mode);
    setEditStrategyMode(bot.strategy_mode === 'MOMENTUM_BREAKOUT' ? 'MOMENTUM_BREAKOUT' : 'HYBRID_NEWS');
    setEditShadowMode(Boolean(bot.shadow_mode));
    setEditCloseEnd(bot.close_on_session_end);
    setEditMaxHold(bot.max_hold_hours ?? 8);
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBot) return;
    setSavingEdit(true);
    setEditError(null);
    try {
      await updateBotConfig(editingBot.id, {
        symbol: editSymbol,
        start_hour: editStart,
        end_hour: editEnd,
        risk_pct: editRisk,
        account_mode: editMode,
        strategy_mode: editStrategyMode,
        shadow_mode: editShadowMode,
        close_on_session_end: editCloseEnd,
        max_hold_hours: editMaxHold,
      });
      onRefresh();
      setEditingBot(null);
      showBanner('ok', `Đã lưu cấu hình Bot #${editingBot.id}`);
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'Lỗi lưu cấu hình');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleResetBot = (bot: BotInfo) => {
    setConfirmDialog({
      title: `Reset lịch sử & quỹ Bot #${bot.id}?`,
      message: `Đặt lại số liệu theo dõi của Bot #${bot.id} về mốc ban đầu và đánh dấu đóng các lệnh đang mở trong bảng theo dõi.`,
      confirmLabel: 'Reset Bot',
      variant: 'danger',
      onConfirm: async () => {
        setBusyBotId(bot.id);
        try {
          await resetBotAccount(bot.id, 20.0);
          onRefresh();
          showBanner('ok', `Đã reset Bot #${bot.id}`);
        } catch (err: unknown) {
          showBanner('err', err instanceof Error ? err.message : 'Lỗi reset quỹ');
        } finally {
          setBusyBotId(null);
        }
      },
    });
  };

  if (!overview) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
        Đang tải danh sách 5 Bot...
      </div>
    );
  }

  const { bots, logs, summary, mt5_account } = overview;
  const allEnabled = bots.length > 0 && summary.active_bots === bots.length;
  const allDisabled = summary.active_bots === 0;

  return (
    <div className="flex-1 overflow-y-auto p-5 max-w-[1440px] w-full mx-auto space-y-5">
      {/* Clean Header & Smart Toggle Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-base font-bold text-white">Điều khiển 5 Bot</h1>
            {mt5_account?.connected && (
              <span
                title={`Đồng bộ trực tiếp với tài khoản Exness ${mt5_account.login} (${mt5_account.server})`}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono bg-emerald-500/15 text-terminal-up border border-emerald-500/40"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-terminal-up animate-pulse" />
                Exness {mt5_account.login} • ${mt5_account.balance?.toFixed(2)} • Algo{' '}
                {mt5_account.algo_trading_enabled ? 'BẬT' : 'TẮT'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {summary.active_bots}/5 đang bật • Chia đều quỹ Exness theo 5 khung giờ khác nhau
          </p>
        </div>

        <div className="flex items-center gap-2">
          {allEnabled ? (
            <button
              disabled
              title="Cả 5 Bot đều đang bật tự động giao dịch"
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-500/15 text-terminal-up border border-emerald-500/30 flex items-center gap-1.5 cursor-default"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Tất cả đã được bật
            </button>
          ) : (
            <button
              onClick={() => handleToggleAll(true)}
              title="Kích hoạt chế độ tự động giao dịch cho toàn bộ 5 Bot theo đúng khung giờ đã cài"
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-terminal-accent hover:bg-yellow-400 text-black flex items-center gap-1.5 transition"
            >
              <Power className="w-3.5 h-3.5" />
              Bật cả 5 Bot
            </button>
          )}

          {allDisabled ? (
            <button
              disabled
              title="Cả 5 Bot hiện đang tắt"
              className="px-3.5 py-2 rounded-lg text-xs font-medium bg-terminal-panel text-slate-500 border border-terminal-border cursor-default"
            >
              Đã tắt tất cả
            </button>
          ) : (
            <button
              onClick={() => handleToggleAll(false)}
              title="Tạm dừng tự động mở lệnh mới trên cả 5 Bot"
              className="px-3.5 py-2 rounded-lg text-xs font-medium bg-terminal-panel hover:bg-red-500/15 hover:text-terminal-down hover:border-red-500/30 text-slate-300 border border-terminal-border transition"
            >
              Tắt tất cả
            </button>
          )}
        </div>
      </div>

      {banner && (
        <div
          className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
            banner.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          {banner.type === 'ok' ? (
            <ShieldCheck className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {/* 5 Spacious Bot Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
        {bots.map((bot) => {
          const isBusy = busyBotId === bot.id;
          const bUp = bot.total_pnl_usd >= 0;
          const hasOpen = bot.open_positions > 0;
          return (
            <div
              key={bot.id}
              onClick={() => onInspectBot(bot.id)}
              title={`Click để xem hồ sơ chi tiết, lịch sử lệnh và nhật ký của ${bot.name}`}
              className={`relative overflow-hidden cursor-pointer rounded-xl p-4 border flex flex-col justify-between gap-4 transition ${
                hasOpen
                  ? 'bg-emerald-500/[0.07] hover:bg-emerald-500/[0.12] border-emerald-400/70 shadow-lg shadow-emerald-500/10'
                  : bot.enabled
                  ? 'bg-terminal-panel hover:bg-terminal-hover/40 border-terminal-accent/40'
                  : 'bg-terminal-panel/70 hover:bg-terminal-hover/30 border-terminal-border opacity-80'
              }`}
            >
              {hasOpen && (
                <div className="absolute top-0 left-0 right-0 h-1 bg-terminal-up" />
              )}
              {/* Card Top */}
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-sm font-bold text-white">Bot #{bot.id}</span>
                    <span
                      title={
                        bot.strategy_mode === 'MOMENTUM_BREAKOUT'
                          ? 'Chế độ Momentum Breakout: Donchian(20) + ADX ≥ 22 + Volume + 1H MTF (AI chỉ phủ quyết tin xấu mạnh)'
                          : 'Chế độ Hybrid News: 70% Tin tức/AI + 30% TA + 1H MTF + Direct News Guard'
                      }
                      className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border ${
                        bot.strategy_mode === 'MOMENTUM_BREAKOUT'
                          ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
                          : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {bot.strategy_mode === 'MOMENTUM_BREAKOUT' ? 'Breakout' : 'Tin tức + TA'}
                    </span>
                    {bot.shadow_mode && (
                      <span
                        title="Chế độ Chạy nháp (Shadow): vẫn tính toán & theo dõi SL/TP theo giá live Exness nhưng KHÔNG gửi lệnh thật lên MT5"
                        className="text-[9px] font-semibold px-1.5 py-0.5 rounded border bg-violet-500/15 text-violet-300 border-violet-500/40"
                      >
                        Shadow
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-mono text-slate-400 mt-0.5">
                    {String(bot.start_hour).padStart(2, '0')}:00–
                    {String(bot.end_hour).padStart(2, '0')}:00
                  </div>
                </div>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleBot(bot);
                  }}
                  disabled={isBusy}
                  title={bot.enabled ? 'Tắt tự động giao dịch Bot này' : 'Bật tự động giao dịch Bot này'}
                  className={`w-10 h-5 rounded-full relative transition ${
                    bot.enabled ? 'bg-terminal-up' : 'bg-slate-700'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full bg-white absolute top-0.5 transition-all ${
                      bot.enabled ? 'left-5' : 'left-0.5'
                    }`}
                  />
                </button>
              </div>

              {/* Symbol & Live Status */}
              <div className="flex items-center justify-between text-xs">
                <span
                  title={
                    bot.symbol === 'AUTO'
                      ? 'Tự động quét cả 10 thị trường khi tới giờ và chọn mã có đồng thuận tin tức mạnh nhất'
                      : `Khóa cố định chỉ giao dịch mã ${bot.symbol}`
                  }
                  className="font-mono font-bold px-2 py-0.5 rounded bg-terminal-bg border border-terminal-border text-terminal-accent"
                >
                  {bot.symbol === 'AUTO' ? 'Tự chọn (10 mã)' : bot.symbol}
                </span>
                {hasOpen ? (
                  <span
                    title="Bot đang giữ lệnh mở trên Exness"
                    className="text-terminal-up font-semibold flex items-center gap-1.5"
                  >
                    <span className="w-2 h-2 rounded-full bg-terminal-up animate-pulse" />
                    Đang có lệnh
                  </span>
                ) : bot.enabled ? (
                  bot.in_session ? (
                    <span
                      title="Đang trong khung giờ hoạt động — Bot đang quét tin tức & giá mỗi phút"
                      className="text-sky-400 font-semibold text-[11px] flex items-center gap-1.5"
                    >
                      <span className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                      Đang canh ca
                    </span>
                  ) : (
                    <span
                      title="Bot đã bật, đang chờ tới khung giờ hoạt động"
                      className="text-amber-400/90 text-[11px] flex items-center gap-1.5"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                      Chờ giờ
                    </span>
                  )
                ) : (
                  <span className="text-slate-500 text-[11px]">Đang tắt</span>
                )}
              </div>

              {/* Clean Balance */}
              <div className="bg-terminal-bg rounded-lg p-3 border border-terminal-border flex items-baseline justify-between">
                <div className="text-lg font-mono font-bold text-white">
                  ${bot.equity.toFixed(2)}
                </div>
                <div
                  className={`text-xs font-mono font-bold ${
                    bUp ? 'text-terminal-up' : 'text-terminal-down'
                  }`}
                >
                  {bUp ? '+' : ''}${bot.total_pnl_usd.toFixed(2)}
                </div>
              </div>

              {/* Actions */}
              <div className="flex items-center gap-1.5">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleScanNow(bot);
                  }}
                  disabled={isBusy}
                  title="Quét tín hiệu kỹ thuật + AI ngay lập tức để kiểm chứng Bot này"
                  className="flex-1 bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-xs text-slate-200 py-1.5 rounded-lg flex items-center justify-center gap-1.5 transition"
                >
                  {isBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3 h-3 text-terminal-accent" />
                  )}
                  Quét
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditModal(bot);
                  }}
                  title="Cài đặt mã đánh, khung giờ, rủi ro và Time-Stop"
                  className="p-2 bg-terminal-bg hover:bg-terminal-hover border border-terminal-border rounded-lg text-slate-400 hover:text-white"
                >
                  <Settings className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleResetBot(bot);
                  }}
                  title="Đặt lại quỹ ảo của Bot này về $20.00"
                  className="p-2 bg-terminal-bg hover:bg-terminal-hover border border-terminal-border rounded-lg text-slate-400 hover:text-amber-400"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Market Opportunities Ranking (News-Driven Scanner) */}
      <div className="bg-terminal-panel border border-terminal-border rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-terminal-border flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Radar className="w-4 h-4 text-terminal-accent" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Xếp hạng 10 Thị trường theo Đồng thuận Tin tức
              </h2>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Xếp theo độ mạnh |Điểm AI| từ cao xuống thấp (≥ ±15 đủ điều kiện) — Bấm vào từng mã để xem lý do ưu tiên
            </p>
          </div>
          <button
            onClick={loadOpportunities}
            disabled={loadingOpps}
            title="Quét lại độ đồng thuận tin tức của cả 10 thị trường"
            className="px-2.5 py-1 rounded-lg bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-[11px] text-slate-300 flex items-center gap-1.5"
          >
            {loadingOpps ? <Loader2 className="w-3 h-3 animate-spin" /> : <Radar className="w-3 h-3 text-terminal-accent" />}
            Quét Top 10
          </button>
        </div>

        <div className="overflow-x-auto">
          {opportunities.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              Đang quét độ đồng thuận tin tức cho Top 10 thị trường...
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-5 divide-x divide-y divide-terminal-border/50">
              {opportunities.slice(0, 10).map((op, idx) => {
                const strong = Math.abs(op.ai_score) >= 15;
                const up = op.ai_score > 0;
                const isSelected = selectedOpp?.symbol === op.symbol;
                return (
                  <button
                    key={op.symbol}
                    type="button"
                    onClick={() => setSelectedOpp(isSelected ? null : op)}
                    title={`Click để xem lý do vì sao ${op.symbol} xếp hạng #${idx + 1}`}
                    className={`p-3 text-left flex flex-col gap-1 transition hover:bg-terminal-hover/60 ${
                      isSelected
                        ? 'bg-terminal-accent/10 ring-1 ring-inset ring-terminal-accent/60'
                        : strong
                        ? 'bg-terminal-bg/40'
                        : ''
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className="text-xs font-bold text-white font-mono">
                        #{idx + 1} {op.symbol}
                      </span>
                      <span
                        className={`text-xs font-mono font-black ${
                          op.ai_score >= 15
                            ? 'text-terminal-up'
                            : op.ai_score <= -15
                            ? 'text-terminal-down'
                            : 'text-slate-500'
                        }`}
                      >
                        {op.ai_score > 0 ? `+${op.ai_score}` : op.ai_score}
                      </span>
                    </div>
                    <div className="flex items-center justify-between w-full text-[10px]">
                      <span className="text-slate-400">{op.sources_agree}</span>
                      <span
                        className={
                          strong
                            ? up
                              ? 'text-terminal-up font-semibold'
                              : 'text-terminal-down font-semibold'
                            : 'text-slate-500'
                        }
                      >
                        {strong ? (up ? 'Ưu tiên MUA' : 'Ưu tiên BÁN') : 'Trung lập'}
                      </span>
                    </div>
                    {op.summary_vi && (
                      <div className="text-[10px] text-slate-500 line-clamp-1 mt-0.5">
                        {op.summary_vi}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Expanded Reason Drawer when user clicks any ranked market */}
        {selectedOpp && (
          <div className="px-5 py-3.5 border-t border-terminal-accent/30 bg-terminal-bg/80 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-mono">
                <span className="font-bold text-terminal-accent">
                  Lý do xếp hạng {selectedOpp.symbol} ({selectedOpp.name}):
                </span>
                <span className="text-slate-300">
                  Điểm AI {selectedOpp.ai_score > 0 ? `+${selectedOpp.ai_score}` : selectedOpp.ai_score} • Tin cậy {selectedOpp.confidence}% • {selectedOpp.sources_agree}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOpp(null)}
                title="Đóng phần giải thích"
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {selectedOpp.summary_vi && (
              <p className="text-slate-200 leading-relaxed">{selectedOpp.summary_vi}</p>
            )}
            {selectedOpp.key_drivers && selectedOpp.key_drivers.length > 0 && (
              <ul className="space-y-1 text-[11px] text-slate-400">
                {selectedOpp.key_drivers.map((d, i) => (
                  <li key={i}>• {d}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Compact Activity Logs */}
      <div className="bg-terminal-panel border border-terminal-border rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-terminal-border flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Nhật ký hoạt động gần nhất
          </h2>
          <span className="text-[11px] text-slate-500">{logs.length} mục</span>
        </div>
        <div className="divide-y divide-terminal-border/50 max-h-72 overflow-y-auto">
          {logs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">Chưa có nhật ký.</div>
          ) : (
            logs.slice(0, 25).map((l) => (
              <div key={l.id} className="px-5 py-2.5 flex items-center gap-3 text-xs">
                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                  {formatVnDateTime(l.timestamp)}
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-terminal-accent shrink-0">
                  B{l.bot_id}
                </span>
                <span className="text-slate-300 truncate">{l.message}</span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Edit Bot Config Modal */}
      {editingBot && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md bg-terminal-panel border border-terminal-border rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-terminal-accent" />
                <h3 className="text-sm font-bold text-white">Cài đặt Bot #{editingBot.id}</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingBot(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">Chế độ chiến lược (Strategy Mode)</label>
                <select
                  value={editStrategyMode}
                  onChange={(e) => setEditStrategyMode(e.target.value as 'HYBRID_NEWS' | 'MOMENTUM_BREAKOUT')}
                  className="w-full bg-terminal-bg border border-terminal-border rounded-lg px-3 py-2 text-white"
                >
                  <option value="HYBRID_NEWS">Tin tức + TA (70% AI + 30% Kỹ thuật, cần đồng thuận tin)</option>
                  <option value="MOMENTUM_BREAKOUT">Momentum Breakout (Donchian 20 + ADX ≥ 22 + Volume, AI chỉ phủ quyết)</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Chế độ chọn thị trường</label>
                <select
                  value={editSymbol}
                  onChange={(e) => setEditSymbol(e.target.value)}
                  className="w-full bg-terminal-bg border border-terminal-border rounded-lg px-3 py-2 text-white"
                >
                  <option value="AUTO">AUTO — Tự săn mã đồng thuận tin tức nhất (Top 10)</option>
                  {tickers.map((t) => (
                    <option key={t.symbol} value={t.symbol}>
                      Cố định: {t.symbol} — {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Từ giờ (VN)</label>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={editStart}
                    onChange={(e) => setEditStart(Number(e.target.value))}
                    className="w-full bg-terminal-bg border border-terminal-border rounded-lg px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Đến giờ (VN)</label>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    value={editEnd}
                    onChange={(e) => setEditEnd(Number(e.target.value))}
                    className="w-full bg-terminal-bg border border-terminal-border rounded-lg px-3 py-2 text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Rủi ro / lệnh (%)</label>
                  <input
                    type="number"
                    step={0.5}
                    min={0.5}
                    max={20}
                    value={editRisk}
                    onChange={(e) => setEditRisk(Number(e.target.value))}
                    className="w-full bg-terminal-bg border border-terminal-border rounded-lg px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Time-Stop (giờ)</label>
                  <input
                    type="number"
                    min={0}
                    max={72}
                    value={editMaxHold}
                    onChange={(e) => setEditMaxHold(Number(e.target.value))}
                    className="w-full bg-terminal-bg border border-terminal-border rounded-lg px-3 py-2 text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Chế độ tài khoản</label>
                <select
                  value={editMode}
                  onChange={(e) => setEditMode(e.target.value as 'CENT' | 'STANDARD')}
                  className="w-full bg-terminal-bg border border-terminal-border rounded-lg px-3 py-2 text-white"
                >
                  <option value="CENT">CENT (Khuyên dùng cho $20)</option>
                  <option value="STANDARD">STANDARD (Min 0.01 lot)</option>
                </select>
              </div>

              <label className="flex items-center gap-2 text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={editShadowMode}
                  onChange={(e) => setEditShadowMode(e.target.checked)}
                />
                <span>Chế độ chạy nháp (Shadow — chỉ theo dõi, không gửi lệnh MT5)</span>
              </label>

              <label className="flex items-center gap-2 text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={editCloseEnd}
                  onChange={(e) => setEditCloseEnd(e.target.checked)}
                />
                <span>Đóng lệnh ngay khi hết khung giờ</span>
              </label>
            </div>

            {editError && (
              <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-400 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{editError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-terminal-border">
              <button
                type="button"
                onClick={() => setEditingBot(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs text-slate-300 hover:bg-terminal-hover"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-terminal-accent hover:bg-yellow-400 text-black flex items-center gap-1.5"
              >
                {savingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Lưu
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </div>
  );
};
