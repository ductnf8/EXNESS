import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { BotTrade, Ticker } from '../types';
import { formatPrice } from '../api';

interface WatchlistProps {
  tickers: Ticker[];
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  openTrades: BotTrade[];
  focusedTradeId: number | null;
  onSelectBotTrade: (trade: BotTrade) => void;
}

const CATEGORIES = ['Tất cả', 'Hàng hóa', 'Crypto', 'Forex', 'Chỉ số'];

export const Watchlist: React.FC<WatchlistProps> = ({
  tickers,
  selectedSymbol,
  onSelectSymbol,
  openTrades,
  focusedTradeId,
  onSelectBotTrade,
}) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('Tất cả');

  const filtered = tickers.filter((t) => {
    const matchCat = category === 'Tất cả' || t.category === category;
    const q = search.trim().toLowerCase();
    const matchQuery =
      !q || t.symbol.toLowerCase().includes(q) || t.name.toLowerCase().includes(q);
    return matchCat && matchQuery;
  });

  return (
    <aside className="w-64 bg-terminal-panel border-r border-terminal-border flex flex-col shrink-0 h-full">
      <div className="p-3 border-b border-terminal-border space-y-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm mã..."
            className="w-full bg-terminal-bg border border-terminal-border rounded-md pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-terminal-accent"
          />
        </div>

        <div className="flex flex-wrap gap-1">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              title={`Lọc danh sách theo nhóm ${cat}`}
              className={`px-2 py-0.5 rounded text-[10px] transition ${
                category === cat
                  ? 'bg-terminal-accent/20 text-terminal-accent border border-terminal-accent/40'
                  : 'bg-terminal-bg text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-terminal-border/50">
        {filtered.map((item) => {
          const isSelected = item.symbol === selectedSymbol;
          const isUp = item.change_pct >= 0;
          const symTrades = openTrades.filter((t) => t.symbol === item.symbol);

          return (
            <div
              key={item.symbol}
              onClick={() => onSelectSymbol(item.symbol)}
              className={`px-3 py-2.5 cursor-pointer transition ${
                isSelected
                  ? 'bg-terminal-hover border-l-2 border-l-terminal-accent'
                  : 'hover:bg-terminal-hover/50 border-l-2 border-l-transparent'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-xs text-white">{item.symbol}</span>
                    {symTrades.map((t) => {
                      const active = focusedTradeId === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectBotTrade(t);
                          }}
                          title={`Bot #${t.bot_id} đang ${t.side} — Click để bật/tắt trên biểu đồ`}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[10px] font-mono border transition ${
                            active
                              ? 'bg-terminal-accent text-black font-bold border-terminal-accent'
                              : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/25'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              active ? 'bg-black' : 'bg-terminal-up animate-pulse'
                            }`}
                          />
                          B{t.bot_id}
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">{item.name}</div>
                </div>

                <div className="text-right shrink-0">
                  <div className="font-mono text-xs font-semibold text-white">
                    {formatPrice(item.price, item.decimals)}
                  </div>
                  <div
                    className={`font-mono text-[10px] mt-0.5 ${
                      isUp ? 'text-terminal-up' : 'text-terminal-down'
                    }`}
                  >
                    {isUp ? '+' : ''}
                    {item.change_pct.toFixed(2)}%
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
};
