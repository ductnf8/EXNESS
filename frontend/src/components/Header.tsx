import React from 'react';
import {
  Activity,
  Bot,
  ChevronDown,
  Clock,
  FlaskConical,
  LayoutDashboard,
  Newspaper,
} from 'lucide-react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { BotInfo, BotTrade } from '../types';

interface HeaderProps {
  bots: BotInfo[];
  openTrades: BotTrade[];
  focusedTradeId: number | null;
  totalEquity: number | null;
  onSelectBotTrade: (trade: BotTrade) => void;
  onInspectBot: (botId: number) => void;
}

const NAV_ITEMS: { to: string; label: string; tip: string; icon: React.ReactNode }[] = [
  {
    to: '/dashboard',
    label: 'Dashboard',
    tip: 'Tổng quan Lãi/Lỗ, Win Rate, Đường cong vốn và Lịch sử lệnh',
    icon: <LayoutDashboard className="w-3.5 h-3.5" />,
  },
  {
    to: '/market',
    label: 'Thị trường',
    tip: 'Biểu đồ nến Top 10 mã và theo dõi điểm vào lệnh của từng Bot',
    icon: <Activity className="w-3.5 h-3.5" />,
  },
  {
    to: '/bots',
    label: '5 Bot',
    tip: 'Bật/Tắt, cấu hình khung giờ và xem chi tiết từng Bot ($20/Bot)',
    icon: <Bot className="w-3.5 h-3.5" />,
  },
  {
    to: '/intel',
    label: 'Tin tức & AI',
    tip: 'Tổng hợp tin tức đa nguồn, lịch kinh tế và phân tích Gemini AI',
    icon: <Newspaper className="w-3.5 h-3.5" />,
  },
  {
    to: '/lookup',
    label: 'Tra cứu',
    tip: 'Tra cứu và dựng lại biểu đồ giá lịch sử theo ngày giờ Việt Nam (UTC+7)',
    icon: <Clock className="w-3.5 h-3.5" />,
  },
];

export const Header: React.FC<HeaderProps> = ({
  bots,
  openTrades,
  focusedTradeId,
  totalEquity,
  onSelectBotTrade,
  onInspectBot,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const isDashboardSection = location.pathname === '/dashboard' || location.pathname === '/shadow';
  const openByBot = new Map<number, BotTrade>();
  for (const t of openTrades) {
    openByBot.set(t.bot_id, t);
  }

  return (
    <header className="relative h-14 bg-terminal-panel border-b border-terminal-border px-4 flex items-center justify-between gap-3 select-none shrink-0">
      <div className="flex items-center gap-4">
        <button
          onClick={() => navigate('/dashboard')}
          title="EXNESS Algo Terminal — Về trang Dashboard tổng quan"
          className="flex items-center gap-2.5 hover:opacity-90 transition group"
        >
          <img
            src="/logo.svg"
            alt="EXNESS Algo"
            className="w-8 h-8 rounded-lg shadow-sm group-hover:scale-105 transition-transform"
          />
          <div className="hidden sm:flex flex-col leading-none text-left">
            <span className="font-black text-xs tracking-wider text-terminal-accent">
              EXNESS
            </span>
            <span className="font-bold text-[11px] tracking-widest text-white mt-0.5">
              ALGO
            </span>
          </div>
        </button>

        <nav className="flex items-center gap-1 bg-terminal-bg p-1 rounded-lg border border-terminal-border">
          {NAV_ITEMS.map((item) => {
            if (item.to === '/dashboard') {
              return (
                <div key={item.to} className="relative group">
                  <NavLink
                    to="/dashboard"
                    title="Click về Dashboard thật • Di chuột để chọn Dashboard Thật / Shadow"
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs transition ${
                      isDashboardSection
                        ? 'bg-terminal-accent text-black font-semibold'
                        : 'text-slate-400 hover:text-white hover:bg-terminal-hover'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                    <ChevronDown className="w-3 h-3 opacity-75 transition-transform group-hover:rotate-180" />
                  </NavLink>

                  {/* Hover dropdown menu: Dashboard Thật / Dashboard Shadow */}
                  <div className="absolute left-0 top-full pt-1.5 z-50 invisible opacity-0 group-hover:visible group-hover:opacity-100 transition-all duration-150">
                    <div className="w-52 bg-terminal-panel border border-terminal-border rounded-xl shadow-2xl p-1.5 space-y-1">
                      <button
                        type="button"
                        onClick={() => navigate('/dashboard')}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-left transition ${
                          location.pathname === '/dashboard'
                            ? 'bg-emerald-500/15 text-terminal-up font-semibold border border-emerald-500/30'
                            : 'text-slate-300 hover:bg-terminal-hover hover:text-white'
                        }`}
                      >
                        <span className="w-2 h-2 rounded-full bg-terminal-up shrink-0" />
                        <div>
                          <div>Dashboard Thật (MT5)</div>
                          <div className="text-[10px] text-slate-500 font-normal">Lệnh &amp; số dư Exness</div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate('/shadow')}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs text-left transition ${
                          location.pathname === '/shadow'
                            ? 'bg-violet-500/20 text-violet-300 font-semibold border border-violet-500/40'
                            : 'text-slate-300 hover:bg-terminal-hover hover:text-white'
                        }`}
                      >
                        <FlaskConical className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                        <div>
                          <div>Dashboard Shadow</div>
                          <div className="text-[10px] text-slate-500 font-normal">Shadow Lab &amp; Bot chạy nháp</div>
                        </div>
                      </button>
                    </div>
                  </div>
                </div>
              );
            }
            return (
              <NavLink
                key={item.to}
                to={item.to}
                title={item.tip}
                className={({ isActive }) =>
                  `flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs transition ${
                    isActive
                      ? 'bg-terminal-accent text-black font-semibold'
                      : 'text-slate-400 hover:text-white hover:bg-terminal-hover'
                  }`
                }
              >
                {item.icon}
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>

      {/* Absolute Centered Big White Live Total Equity */}
      {totalEquity !== null && (
        <button
          onClick={() => navigate('/dashboard')}
          title="Tổng tài sản Exness theo thời gian thực — Click để về Dashboard"
          className="hidden md:flex items-center justify-center absolute left-1/2 -translate-x-1/2 px-4 py-1 rounded-lg bg-terminal-bg/90 hover:bg-terminal-hover border border-terminal-border font-mono text-xl font-black tracking-tight text-white transition shadow-sm"
        >
          {totalEquity.toFixed(2)} $
        </button>
      )}

      {/* 5-Bot Live Pills — Right */}
      <div className="flex items-center gap-1.5">
        {bots.length > 0 && (
          <div className="hidden xl:flex items-center gap-1.5">
            {bots.map((b) => {
              const activeTrade = openByBot.get(b.id);
              const isTrading = Boolean(activeTrade);
              const isFocused = activeTrade && focusedTradeId === activeTrade.id;
              const isWatching = b.enabled && b.in_session && !isTrading;
              const isWaiting = b.enabled && !b.in_session && !isTrading;
              const flt = activeTrade?.floating_pnl_usd ?? 0;

              return (
                <button
                  key={b.id}
                  onClick={() => {
                    if (activeTrade) {
                      onSelectBotTrade(activeTrade);
                    } else {
                      onInspectBot(b.id);
                    }
                  }}
                  title={
                    activeTrade
                      ? `Bot #${b.id} đang ${activeTrade.side} ${activeTrade.symbol} (${flt >= 0 ? '+' : ''}$${flt.toFixed(2)}) — Click để bật/tắt trên biểu đồ`
                      : `${b.name} — ${isWatching ? 'Đang canh ca' : isWaiting ? 'Chờ giờ' : 'Đang tắt'} — Click xem chi tiết`
                  }
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-mono transition border ${isFocused
                    ? 'bg-terminal-accent text-black font-bold border-terminal-accent shadow-md shadow-yellow-500/20'
                    : isTrading
                      ? 'bg-emerald-500/20 border-emerald-400/70 text-white font-bold shadow-sm shadow-emerald-500/25 hover:bg-emerald-500/30'
                      : isWatching
                        ? 'bg-sky-500/15 border-sky-400/50 text-sky-300 font-semibold hover:bg-sky-500/25'
                        : isWaiting
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-300/90 hover:bg-amber-500/20'
                          : 'bg-terminal-bg border-terminal-border text-slate-500 hover:text-slate-300'
                    }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${isFocused
                      ? 'bg-black'
                      : isTrading
                        ? 'bg-terminal-up animate-pulse shadow-[0_0_6px_#0ecb81]'
                        : isWatching
                          ? 'bg-sky-400 animate-pulse'
                          : isWaiting
                            ? 'bg-amber-400'
                            : 'bg-slate-600'
                      }`}
                  />
                  <span>B{b.id}</span>
                  {activeTrade && (
                    <span
                      className={`text-[10px] ${isFocused
                        ? 'text-black'
                        : flt >= 0
                          ? 'text-terminal-up'
                          : 'text-terminal-down'
                        }`}
                    >
                      {activeTrade.symbol} {flt >= 0 ? '+' : ''}${flt.toFixed(2)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </header>
  );
};
