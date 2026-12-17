import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Loader2, RefreshCw, X } from 'lucide-react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  BotInfo,
  BotsOverviewResponse,
  BotTrade,
  Candle,
  Ticker,
  Timeframe,
} from './types';
import {
  fetchBotsOverview,
  fetchCandles,
  fetchSymbols,
  formatPrice,
  formatSignedUsd,
  formatVnDateTime,
  scanBotNow,
  updateBotConfig,
} from './api';
import { Header } from './components/Header';
import { Watchlist } from './components/Watchlist';
import { MarketChart } from './components/MarketChart';
import { TimeMachine } from './components/TimeMachine';
import { IntelligenceHub } from './components/IntelligenceHub';
import { BotDashboard } from './components/BotDashboard';
import { PerformanceDashboard } from './components/PerformanceDashboard';
import { ShadowDashboard } from './components/ShadowDashboard';
import { TradeAuditModal } from './components/TradeAuditModal';
import { BotDetailModal } from './components/BotDetailModal';
import { ConfirmDialogState, ConfirmModal } from './components/ConfirmModal';
import { AlgorithmsPage } from './components/AlgorithmsPage';

interface ChartRangeOption {
  id: string;
  label: string;
  timeframe: Timeframe;
  limit: number;
  seconds: number;
  tip: string;
}

const CHART_RANGES: ChartRangeOption[] = [
  { id: '1d', label: '1 ngày', timeframe: '5m', limit: 1500, seconds: 24 * 3600, tip: 'Xem 24 giờ gần nhất (nến 5 phút, kéo trái xem thêm nhiều ngày)' },
  { id: '7d', label: '7 ngày', timeframe: '15m', limit: 2000, seconds: 7 * 86400, tip: 'Xem 7 ngày gần nhất (nến 15 phút, kéo trái xem thêm tới 2 tháng)' },
  { id: '1m', label: '1 tháng', timeframe: '1h', limit: 2500, seconds: 30 * 86400, tip: 'Xem 1 tháng gần nhất (nến 1 giờ, kéo trái xem thêm tới 1 năm)' },
  { id: '3m', label: '3 tháng', timeframe: '4h', limit: 2000, seconds: 90 * 86400, tip: 'Xem 3 tháng gần nhất (nến 4 giờ, kéo trái xem thêm tới 2 năm)' },
  { id: '1y', label: '1 năm', timeframe: '1d', limit: 1500, seconds: 365 * 86400, tip: 'Xem 1 năm gần nhất (nến 1 ngày, kéo trái xem thêm tới 5 năm)' },
];

export default function App() {
  const navigate = useNavigate();
  const location = useLocation();

  const [tickers, setTickers] = useState<Ticker[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('USOIL');
  const [rangeId, setRangeId] = useState<string>('1d');

  const activeRange = CHART_RANGES.find((r) => r.id === rangeId) || CHART_RANGES[0];
  const timeframe: Timeframe = activeRange.timeframe;

  const [candles, setCandles] = useState<Candle[]>([]);
  const [decimals, setDecimals] = useState<number>(2);
  const [loadingChart, setLoadingChart] = useState<boolean>(false);
  const [chartError, setChartError] = useState<string | null>(null);

  const [overview, setOverview] = useState<BotsOverviewResponse | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [liveEquitySeries, setLiveEquitySeries] = useState<{ time: string; balance: number }[]>([]);

  // Focused bot overlay on chart (null = clean chart)
  const [focusedTradeId, setFocusedTradeId] = useState<number | null>(null);
  const [inspectedTradeId, setInspectedTradeId] = useState<number | null>(null);
  const [inspectedBotId, setInspectedBotId] = useState<number | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const selectedSymbolRef = useRef<string>(selectedSymbol);
  selectedSymbolRef.current = selectedSymbol;

  const syncBots = useCallback(() => {
    fetchBotsOverview()
      .then((ov) => {
        setOverview(ov);
        setOverviewError(null);
        setFocusedTradeId((prevId) => {
          if (!prevId) return null;
          return ov.open_trades.some((t) => t.id === prevId) ? prevId : null;
        });
      })
      .catch((err) => {
        setOverviewError(
          err instanceof Error && err.message
            ? err.message
            : 'Không kết nối được Backend (port 8000) hoặc lỗi đồng bộ dữ liệu.'
        );
      });
  }, []);

  useEffect(() => {
    fetchSymbols()
      .then((list) => setTickers(list))
      .catch((err) => console.error('Failed to load symbols:', err));
  }, []);

  useEffect(() => {
    syncBots();
    const id = window.setInterval(syncBots, 3000);
    return () => window.clearInterval(id);
  }, [syncBots]);

  // WebSocket live tickers feed (every 2s)
  useEffect(() => {
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let unmounted = false;

    const connect = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/prices`;
      ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!unmounted) {
          ws?.send(JSON.stringify({ subscribe: selectedSymbolRef.current }));
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'tickers' && Array.isArray(msg.data)) {
            setTickers(msg.data);
          }
        } catch {
          // ignore
        }
      };

      ws.onclose = () => {
        if (!unmounted) {
          retryTimer = window.setTimeout(connect, 3000);
        }
      };

      ws.onerror = () => ws?.close();
    };

    connect();
    return () => {
      unmounted = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, []);

  // Real-time streaming calculation:
  // - In MT5_DEMO mode: use Exness MT5 real Balance/Equity directly (synced every 3s)
  // - In PAPER mode: recompute live PnL & Equity every WebSocket tick
  const liveOverview = useMemo<BotsOverviewResponse | null>(() => {
    if (!overview) return null;
    if (
      overview.mt5_account?.connected &&
      overview.mt5_account.execution_mode === 'MT5_DEMO'
    ) {
      return {
        ...overview,
        vn_time_str: formatVnDateTime(Math.floor(Date.now() / 1000)) + ' (UTC+7)',
      };
    }
    const priceMap = new Map<string, number>();
    for (const tk of tickers) {
      if (tk.price !== null && tk.price !== undefined) {
        priceMap.set(tk.symbol, tk.price);
      }
    }

    const fltByBot = new Map<number, number>();
    const liveOpenTrades: BotTrade[] = overview.open_trades.map((t) => {
      const liveP = priceMap.get(t.symbol) ?? t.current_price ?? t.entry_price;
      const gross =
        t.side === 'BUY'
          ? (liveP - t.entry_price) * t.position_size
          : (t.entry_price - liveP) * t.position_size;
      const net = Number((gross - t.spread_cost).toFixed(4));
      const pct = Number(((net / Math.max(t.risk_usd, 0.01)) * 100).toFixed(2));
      fltByBot.set(t.bot_id, (fltByBot.get(t.bot_id) ?? 0) + net);
      return {
        ...t,
        current_price: liveP,
        floating_pnl_usd: net,
        floating_pnl_pct: pct,
      };
    });

    let totalBalance = 0;
    let totalFloating = 0;
    let totalInitial = 0;
    const liveBots: BotInfo[] = overview.bots.map((b) => {
      const flt = Number((fltByBot.get(b.id) ?? 0).toFixed(4));
      const equity = Number((b.balance + flt).toFixed(4));
      const pnlUsd = Number((equity - b.initial_balance).toFixed(4));
      const pnlPct =
        b.initial_balance > 0 ? Number(((pnlUsd / b.initial_balance) * 100).toFixed(2)) : 0;
      totalInitial += b.initial_balance;
      totalBalance += b.balance;
      totalFloating += flt;
      return {
        ...b,
        floating_pnl_usd: flt,
        equity,
        total_pnl_usd: pnlUsd,
        total_pnl_pct: pnlPct,
      };
    });

    const totalEquity = Number((totalBalance + totalFloating).toFixed(4));
    const totalPnlUsd = Number((totalEquity - totalInitial).toFixed(4));
    const totalPnlPct =
      totalInitial > 0 ? Number(((totalPnlUsd / totalInitial) * 100).toFixed(2)) : 0;

    return {
      ...overview,
      vn_time_str: formatVnDateTime(Math.floor(Date.now() / 1000)) + ' (UTC+7)',
      bots: liveBots,
      open_trades: liveOpenTrades,
      summary: {
        ...overview.summary,
        total_floating: Number(totalFloating.toFixed(4)),
        total_equity: totalEquity,
        total_pnl_usd: totalPnlUsd,
        total_pnl_pct: totalPnlPct,
      },
    };
  }, [overview, tickers]);

  // Append streaming equity point whenever live total_equity ticks
  useEffect(() => {
    if (!liveOverview) return;
    const nowLabel = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());
    const eqVal = Number(liveOverview.summary.total_equity.toFixed(2));

    setLiveEquitySeries((prev) => {
      if (prev.length === 0) {
        const base = liveOverview.equity_curve.map((pt) => ({
          time: formatVnDateTime(pt.timestamp).slice(0, 16),
          balance: pt.total_balance,
        }));
        return [...base, { time: nowLabel, balance: eqVal }].slice(-45);
      }
      const next = [...prev, { time: nowLabel, balance: eqVal }];
      return next.slice(-45);
    });
  }, [liveOverview?.summary.total_equity, tickers]);

  const loadCandles = useCallback(
    async (sym: string, tf: Timeframe, limit = 300, silent = false) => {
      if (!silent) {
        setLoadingChart(true);
        setChartError(null);
      }
      try {
        const res = await fetchCandles(sym, tf, limit);
        setCandles(res.candles);
        setDecimals(res.decimals);
      } catch (err: unknown) {
        if (!silent) {
          setChartError(err instanceof Error ? err.message : 'Lỗi tải biểu đồ');
        }
      } finally {
        if (!silent) setLoadingChart(false);
      }
    },
    []
  );

  useEffect(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ subscribe: selectedSymbol }));
    }
  }, [selectedSymbol]);

  const isMarketPage = location.pathname.startsWith('/market');
  useEffect(() => {
    if (!isMarketPage) return;
    loadCandles(selectedSymbol, activeRange.timeframe, activeRange.limit);
    const interval = window.setInterval(() => {
      loadCandles(selectedSymbol, activeRange.timeframe, activeRange.limit, true);
    }, 60000);
    return () => window.clearInterval(interval);
  }, [isMarketPage, selectedSymbol, activeRange.timeframe, activeRange.limit, loadCandles]);

  const bots = liveOverview?.bots ?? [];
  const openTrades = liveOverview?.open_trades ?? [];
  const closedTrades = liveOverview?.closed_trades ?? [];
  const shadowOpenTrades = liveOverview?.shadow_open_trades ?? [];
  const shadowClosedTrades = liveOverview?.shadow_closed_trades ?? [];
  const logs = liveOverview?.logs ?? [];

  const activeTicker = tickers.find((t) => t.symbol === selectedSymbol);
  const isUp = (activeTicker?.change_pct ?? 0) >= 0;

  const activeSymbolTrades = openTrades.filter((t) => t.symbol === selectedSymbol);
  const focusedTrade = activeSymbolTrades.find((t) => t.id === focusedTradeId) || null;

  const inspectedTrade = useMemo(() => {
    if (!inspectedTradeId) return null;
    return (
      openTrades.find((t) => t.id === inspectedTradeId) ||
      closedTrades.find((t) => t.id === inspectedTradeId) ||
      shadowOpenTrades.find((t) => t.id === inspectedTradeId) ||
      shadowClosedTrades.find((t) => t.id === inspectedTradeId) ||
      null
    );
  }, [inspectedTradeId, openTrades, closedTrades, shadowOpenTrades, shadowClosedTrades]);

  const inspectedBot = useMemo(() => {
    if (!inspectedBotId) return null;
    return bots.find((b) => b.id === inspectedBotId) || null;
  }, [inspectedBotId, bots]);

  const handleSelectBotTrade = (trade: BotTrade) => {
    if (isMarketPage && selectedSymbol === trade.symbol && focusedTradeId === trade.id) {
      setFocusedTradeId(null);
      return;
    }
    setSelectedSymbol(trade.symbol);
    setFocusedTradeId(trade.id);
    navigate('/market');
  };

  const handleJumpToChart = (sym: string) => {
    setSelectedSymbol(sym);
    navigate('/market');
  };

  const handleQuickToggleBot = (bot: BotInfo) => {
    const nextState = !bot.enabled;
    setConfirmDialog({
      title: nextState ? `Bật ${bot.name}?` : `Tắt ${bot.name}?`,
      message: nextState
        ? `Bot #${bot.id} sẽ tự động quét 10 thị trường và gửi lệnh lên Exness MT5 Demo trong khung giờ hoạt động.`
        : `Bot #${bot.id} sẽ ngừng mở lệnh mới (lệnh đang chạy trên Exness vẫn giữ nguyên tới SL/TP).`,
      confirmLabel: nextState ? 'Bật Bot' : 'Tắt Bot',
      variant: nextState ? 'primary' : 'danger',
      onConfirm: async () => {
        try {
          await updateBotConfig(bot.id, { enabled: nextState });
          syncBots();
        } catch (err) {
          console.error(err);
        }
      },
    });
  };

  const handleQuickScanBot = (bot: BotInfo) => {
    setConfirmDialog({
      title: `Quét tín hiệu ngay cho Bot #${bot.id}?`,
      message: `Hệ thống sẽ quét Top 10 thị trường ngay lập tức (bỏ qua khung giờ) và sẽ MỞ LỆNH THẬT trên Exness MT5 Demo nếu có mã đủ ngưỡng đồng thuận.`,
      confirmLabel: 'Quét ngay',
      variant: 'primary',
      onConfirm: async () => {
        try {
          await scanBotNow(bot.id, true);
          syncBots();
        } catch (err) {
          console.error(err);
        }
      },
    });
  };

  const marketView = (
    <div className="flex-1 flex overflow-hidden">
      <Watchlist
        tickers={tickers}
        selectedSymbol={selectedSymbol}
        onSelectSymbol={(sym) => {
          setSelectedSymbol(sym);
          setFocusedTradeId(null);
        }}
        openTrades={openTrades}
        focusedTradeId={focusedTradeId}
        onSelectBotTrade={handleSelectBotTrade}
      />

      <main className="flex-1 flex flex-col overflow-hidden bg-terminal-bg">
        {/* Clean Symbol Bar */}
        <div className="h-13 bg-terminal-panel/70 border-b border-terminal-border px-4 py-2 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-4 flex-wrap">
            <div className="flex items-baseline gap-2.5">
              <h1 className="text-sm font-bold text-white">{selectedSymbol}</h1>
              <span className="font-mono text-base font-bold text-white">
                {formatPrice(activeTicker?.price, decimals)}
              </span>
              <span
                className={`font-mono text-xs font-semibold ${
                  isUp ? 'text-terminal-up' : 'text-terminal-down'
                }`}
              >
                {isUp ? '+' : ''}
                {(activeTicker?.change_pct ?? 0).toFixed(2)}%
              </span>
            </div>

            {/* Toggleable Bot Chips for this Symbol */}
            {activeSymbolTrades.length > 0 && (
              <div className="flex items-center gap-1.5 border-l border-terminal-border pl-4">
                {activeSymbolTrades.map((t) => {
                  const active = focusedTradeId === t.id;
                  const flt = t.floating_pnl_usd ?? 0;
                  return (
                    <button
                      key={t.id}
                      onClick={() => setFocusedTradeId(active ? null : t.id)}
                      title={
                        active
                          ? `Click để ẩn đường lệnh Bot #${t.bot_id} khỏi biểu đồ`
                          : `Click để bật đường Entry/TP/SL của Bot #${t.bot_id} trên biểu đồ`
                      }
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono border transition ${
                        active
                          ? 'bg-terminal-accent text-black font-bold border-terminal-accent'
                          : 'bg-terminal-bg hover:bg-terminal-hover text-slate-200 border-emerald-500/40'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          active ? 'bg-black' : 'bg-terminal-up animate-pulse'
                        }`}
                      />
                      <span>B{t.bot_id}</span>
                      <span
                        className={
                          active
                            ? 'text-black'
                            : flt >= 0
                            ? 'text-terminal-up'
                            : 'text-terminal-down'
                        }
                      >
                        {flt >= 0 ? '+' : ''}${flt.toFixed(2)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Time Ranges */}
          <div className="flex items-center gap-2">
            <div
              title="Chọn khoảng thời gian hiển thị trên biểu đồ"
              className="flex items-center bg-terminal-bg p-0.5 rounded-lg border border-terminal-border"
            >
              {CHART_RANGES.map((r) => (
                <button
                  key={r.id}
                  onClick={() => setRangeId(r.id)}
                  title={r.tip}
                  className={`px-2.5 py-1 rounded text-xs transition ${
                    rangeId === r.id
                      ? 'bg-terminal-accent text-black font-bold'
                      : 'text-slate-400 hover:bg-terminal-hover hover:text-slate-200'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            <button
              onClick={() => loadCandles(selectedSymbol, activeRange.timeframe, activeRange.limit)}
              title="Tải lại dữ liệu mới nhất"
              className="p-1.5 rounded-lg bg-terminal-bg border border-terminal-border text-slate-400 hover:text-white transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingChart ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Slim Focused-Bot Bar */}
        {focusedTrade && (() => {
          const flt = focusedTrade.floating_pnl_usd ?? 0;
          const isBuy = focusedTrade.side === 'BUY';
          return (
            <div className="bg-terminal-panel border-b border-terminal-accent/30 px-4 py-2 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setInspectedBotId(focusedTrade.bot_id)}
                  title={`Xem thông tin chi tiết Bot #${focusedTrade.bot_id}`}
                  className="text-sm font-bold text-white hover:text-terminal-accent transition"
                >
                  Bot #{focusedTrade.bot_id}
                </button>
                <span
                  className={`px-2.5 py-0.5 rounded-md text-xs font-mono font-bold ${
                    isBuy
                      ? 'bg-emerald-500/15 text-terminal-up border border-emerald-500/30'
                      : 'bg-red-500/15 text-terminal-down border border-red-500/30'
                  }`}
                >
                  {focusedTrade.side}
                </span>
                <span
                  title="Lãi / Lỗ thực tế của lệnh trên Exness"
                  className={`font-mono text-lg font-black tracking-tight px-2.5 py-0.5 rounded-lg ${
                    flt >= 0
                      ? 'text-terminal-up bg-emerald-500/10'
                      : 'text-terminal-down bg-red-500/10'
                  }`}
                >
                  {formatSignedUsd(flt)}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setInspectedTradeId(focusedTrade.id)}
                  title="Mở hồ sơ kiểm toán lệnh và 5 link tin tức gốc"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-[11px] text-terminal-accent"
                >
                  <FileText className="w-3 h-3" />
                  Hồ sơ &amp; Link tin
                </button>
                <button
                  onClick={() => setFocusedTradeId(null)}
                  title="Ẩn đường lệnh này khỏi biểu đồ"
                  className="p-1 rounded hover:bg-terminal-hover text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })()}

        {/* Chart */}
        <div className="flex-1 relative overflow-hidden">
          {loadingChart && candles.length === 0 ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-terminal-accent" />
              <span className="text-xs">Đang tải {selectedSymbol}...</span>
            </div>
          ) : chartError ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-red-400 p-4 text-center">
              <span className="text-xs">{chartError}</span>
              <button
                onClick={() => loadCandles(selectedSymbol, activeRange.timeframe, activeRange.limit)}
                title="Thử tải lại biểu đồ"
                className="text-xs px-3 py-1.5 rounded bg-terminal-panel border border-terminal-border text-white"
              >
                Thử lại
              </button>
            </div>
          ) : (
            <MarketChart
              symbol={selectedSymbol}
              candles={candles}
              decimals={decimals}
              timeframe={timeframe}
              rangeSeconds={activeRange.seconds}
              livePrice={activeTicker?.price ?? null}
              liveTimestamp={activeTicker?.updated_at ?? 0}
              activeTrades={focusedTrade ? [focusedTrade] : []}
            />
          )}
        </div>
      </main>
    </div>
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-terminal-bg text-[#e6edf3] overflow-hidden">
      <Header
        bots={bots}
        openTrades={openTrades}
        focusedTradeId={focusedTradeId}
        totalEquity={liveOverview ? liveOverview.summary.total_equity : null}
        onSelectBotTrade={handleSelectBotTrade}
        onInspectBot={setInspectedBotId}
      />

      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route
          path="/dashboard"
          element={
            <PerformanceDashboard
              overview={liveOverview}
              overviewError={overviewError}
              tickers={tickers}
              liveEquitySeries={liveEquitySeries}
              onRefresh={syncBots}
              onInspectTrade={(t) => setInspectedTradeId(t.id)}
              onFocusBotOnChart={handleSelectBotTrade}
              onInspectBot={setInspectedBotId}
            />
          }
        />
        <Route
          path="/shadow"
          element={
            <ShadowDashboard
              overview={liveOverview}
              tickers={tickers}
              onRefresh={syncBots}
              onInspectTrade={(t) => setInspectedTradeId(t.id)}
            />
          }
        />
        <Route path="/market" element={marketView} />
        <Route
          path="/bots"
          element={
            <BotDashboard
              tickers={tickers}
              overview={liveOverview}
              onRefresh={syncBots}
              onInspectBot={setInspectedBotId}
            />
          }
        />
        <Route path="/intel" element={<IntelligenceHub tickers={tickers} />} />
        <Route
          path="/lookup"
          element={
            <TimeMachine
              tickers={tickers}
              openTrades={openTrades}
              closedTrades={liveOverview?.closed_trades ?? []}
              onInspectTrade={(t) => setInspectedTradeId(t.id)}
            />
          }
        />
        <Route path="/algorithms" element={<AlgorithmsPage />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>

      {inspectedTrade && (
        <TradeAuditModal
          trade={inspectedTrade}
          onClose={() => setInspectedTradeId(null)}
          onJumpToChart={handleJumpToChart}
        />
      )}

      {inspectedBot && (
        <BotDetailModal
          bot={inspectedBot}
          openTrades={openTrades}
          closedTrades={closedTrades}
          logs={logs}
          onClose={() => setInspectedBotId(null)}
          onInspectTrade={(t) => setInspectedTradeId(t.id)}
          onFocusTradeOnChart={handleSelectBotTrade}
          onToggleBot={handleQuickToggleBot}
          onScanNow={handleQuickScanBot}
        />
      )}

      <ConfirmModal dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </div>
  );
}
