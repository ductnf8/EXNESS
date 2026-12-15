import React from 'react';
import { ExternalLink, LineChart, TrendingDown, TrendingUp, X } from 'lucide-react';
import { BotTrade } from '../types';
import { calcSlTpUsd, explainTradeOutcome, formatSignedUsd, formatVnDateTime } from '../api';

interface TradeAuditModalProps {
  trade: BotTrade;
  onClose: () => void;
  onJumpToChart?: (symbol: string) => void;
}

function parseReasonBullets(summary: string): { label: string; value: string; tone?: string }[] {
  if (!summary) return [];
  const items: { label: string; value: string; tone?: string }[] = [];
  let text = summary.trim();

  // Extract leading [Hybrid AI+TA] / [Momentum Breakout]
  const modeMatch = text.match(/^\[(Hybrid AI\+TA|Momentum Breakout)\]\s*/);
  if (modeMatch) {
    items.push({ label: 'Chiến lược', value: modeMatch[1], tone: 'text-sky-300' });
    text = text.slice(modeMatch[0].length);
  }

  // Extract trailing [SHADOW - Chạy nháp] or [Exness #... | ... lot]
  const tailTags = text.match(/\[[^\]]+\]\s*$/g);
  const execTags: string[] = [];
  while (true) {
    const m = text.match(/\s*(\[(?:SHADOW[^\]]*|Exness[^\]]*)\])\s*$/);
    if (!m) break;
    execTags.unshift(m[1].replace(/^\[|\]$/g, ''));
    text = text.slice(0, m.index).trim();
  }
  void tailTags;

  // Extract skipped fallback note "(Đã tự động bỏ qua mã rủi ro cao: ...)"
  let skippedNote = '';
  const skipMatch = text.match(/\((Đã tự động bỏ qua[^)]+)\)/);
  if (skipMatch) {
    skippedNote = skipMatch[1].replace(/^Đã tự động bỏ qua mã rủi ro cao:\s*/i, '');
    text = text.replace(skipMatch[0], '').trim();
  }

  // Split main decision before "→" and after "→"
  const arrowIdx = text.indexOf('→');
  if (arrowIdx !== -1) {
    const left = text.slice(0, arrowIdx).trim();
    if (left) items.push({ label: 'Chọn thị trường', value: left, tone: 'text-white' });
    text = text.slice(arrowIdx + 1).trim();
  }

  // Split SL/TP sentence from score/TA sentence
  const slIdx = text.search(/(?:Mức SL\/TP|SL\s*=)/);
  if (slIdx !== -1) {
    const scorePart = text.slice(0, slIdx).replace(/\.\s*$/, '').trim();
    const slPart = text.slice(slIdx).replace(/\.\s*$/, '').trim();
    if (scorePart) {
      // Split technical details after "—" if present
      const dashIdx = scorePart.indexOf('—');
      if (dashIdx !== -1) {
        const sHead = scorePart.slice(0, dashIdx).trim();
        const sTech = scorePart.slice(dashIdx + 1).replace(/\)\s*$/, '').trim();
        items.push({ label: 'Điểm tổng hợp', value: sHead.replace(/\($/, '').trim() });
        if (sTech) items.push({ label: 'Chỉ báo kỹ thuật', value: sTech, tone: 'text-slate-300' });
      } else {
        items.push({ label: 'Điểm tổng hợp', value: scorePart });
      }
    }
    if (slPart) {
      items.push({ label: 'SL / TP & Rủi ro', value: slPart, tone: 'text-terminal-accent' });
    }
  } else if (text) {
    items.push({ label: 'Chi tiết', value: text });
  }

  if (skippedNote) {
    items.push({ label: 'Đã bỏ qua mã khác', value: skippedNote, tone: 'text-amber-300' });
  }
  if (execTags.length > 0) {
    const joined = execTags.join(' • ');
    items.push({
      label: 'Khớp lệnh',
      value: joined,
      tone: joined.includes('SHADOW') ? 'text-violet-300' : 'text-terminal-up',
    });
  }

  return items;
}

export const TradeAuditModal: React.FC<TradeAuditModalProps> = ({
  trade,
  onClose,
  onJumpToChart,
}) => {
  const curPrice = trade.current_price ?? trade.exit_price ?? trade.entry_price;
  const flt = trade.status === 'OPEN' ? (trade.floating_pnl_usd ?? 0) : trade.pnl_usd;
  const pnlUp = flt >= 0;
  const { slUsd, tpUsd } = calcSlTpUsd(trade);

  // Progress bar position between SL (0%) and TP (100%)
  const sl = trade.sl_price;
  const tp = trade.tp_price;
  const span = Math.abs(tp - sl);
  let progressPct = 50;
  let entryPct = 37.5;
  if (span > 0) {
    if (trade.side === 'BUY') {
      progressPct = ((curPrice - sl) / (tp - sl)) * 100;
      entryPct = ((trade.entry_price - sl) / (tp - sl)) * 100;
    } else {
      progressPct = ((sl - curPrice) / (sl - tp)) * 100;
      entryPct = ((sl - trade.entry_price) / (sl - tp)) * 100;
    }
  }
  progressPct = Math.max(0, Math.min(100, progressPct));
  entryPct = Math.max(5, Math.min(95, entryPct));

  const newsCount = trade.news_evidence?.length ?? 0;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[88vh] bg-terminal-panel border border-terminal-border rounded-2xl flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-terminal-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold ${
                trade.side === 'BUY'
                  ? 'bg-emerald-500/15 text-terminal-up'
                  : 'bg-red-500/15 text-terminal-down'
              }`}
            >
              {trade.side === 'BUY' ? (
                <TrendingUp className="w-3.5 h-3.5" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5" />
              )}
              {trade.side}
            </span>
            <div>
              <div className="text-sm font-bold text-white leading-tight">
                Bot #{trade.bot_id} • {trade.symbol}
              </div>
              <div className="text-[11px] text-slate-500 font-mono">
                Lệnh #{trade.id} • {formatVnDateTime(trade.opened_at)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="text-right font-mono">
              <div
                className={`text-lg font-black leading-tight ${
                  pnlUp ? 'text-terminal-up' : 'text-terminal-down'
                }`}
              >
                {formatSignedUsd(flt)}
              </div>
              <div className="text-[10px] text-slate-500">
                {trade.status === 'OPEN' ? 'Đang chạy' : trade.close_reason}
              </div>
            </div>

            {onJumpToChart && (
              <button
                type="button"
                title={`Mở biểu đồ ${trade.symbol}`}
                onClick={() => {
                  onJumpToChart(trade.symbol);
                  onClose();
                }}
                className="p-2 rounded-lg bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-terminal-accent transition"
              >
                <LineChart className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              title="Đóng cửa sổ"
              onClick={onClose}
              className="p-2 rounded-lg hover:bg-terminal-hover text-slate-400 hover:text-white transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* SL -> Entry -> TP Progress */}
          <div className="bg-terminal-bg border border-terminal-border rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between font-mono text-xs flex-wrap gap-2">
              <div>
                <div className="text-[10px] text-slate-500 font-sans">Cắt lỗ (SL)</div>
                <div className="text-terminal-down font-bold">
                  {trade.sl_price} <span>({formatSignedUsd(slUsd)})</span>
                </div>
              </div>
              <div className="text-center">
                <div className="text-[10px] text-slate-500 font-sans">Entry → Hiện tại</div>
                <div className="text-slate-300">
                  {trade.entry_price} → <strong className="text-white">{curPrice}</strong>
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-500 font-sans">Chốt lời (TP)</div>
                <div className="text-terminal-up font-bold">
                  {trade.tp_price} <span>({formatSignedUsd(tpUsd)})</span>
                </div>
              </div>
            </div>

            <div className="relative h-2.5 rounded-full bg-slate-800">
              <div
                style={{
                  left: `${Math.min(entryPct, progressPct)}%`,
                  width: `${Math.abs(progressPct - entryPct)}%`,
                }}
                className={`absolute top-0 h-full rounded-full ${
                  progressPct >= entryPct ? 'bg-terminal-up/80' : 'bg-terminal-down/80'
                }`}
              />
              <div
                style={{ left: `${entryPct}%` }}
                title={`Giá vào lệnh: ${trade.entry_price}`}
                className="absolute -top-1 w-0.5 h-4.5 bg-terminal-accent"
              />
              <div
                style={{ left: `calc(${progressPct}% - 6px)` }}
                title={`Giá hiện tại: ${curPrice}`}
                className="absolute -top-0.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-terminal-bg shadow"
              />
            </div>
          </div>

          {trade.status === 'CLOSED' && (
            <div
              className={`rounded-xl px-4 py-3 border text-xs flex items-start gap-2.5 ${
                trade.pnl_usd >= 0
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              }`}
            >
              <span className="font-bold shrink-0">
                {trade.pnl_usd >= 0 ? 'Lý do thắng:' : 'Lý do thua:'}
              </span>
              <span className="text-slate-200">{explainTradeOutcome(trade)}</span>
            </div>
          )}

          {/* Side-by-side: Reason & Metrics (Left) | News Evidence Links (Right) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Left Column: Why this market + SL/TP formula */}
            <div className="bg-terminal-bg border border-terminal-border rounded-xl p-4 space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-terminal-accent">
                Lý do chọn thị trường &amp; SL / TP
              </div>

              <div className="grid grid-cols-4 gap-2 text-center bg-terminal-panel border border-terminal-border rounded-lg py-2 px-1 font-mono">
                <div>
                  <div className="text-[10px] text-slate-500 font-sans">Lot</div>
                  <div className="text-xs font-bold text-white">{trade.position_size}</div>
                </div>
                <div className="border-l border-terminal-border">
                  <div className="text-[10px] text-slate-500 font-sans">Rủi ro</div>
                  <div className="text-xs font-bold text-terminal-accent">
                    ${trade.risk_usd.toFixed(2)}
                  </div>
                </div>
                <div className="border-l border-terminal-border">
                  <div className="text-[10px] text-slate-500 font-sans">AI 70%</div>
                  <div className="text-xs font-bold text-white">
                    {trade.ai_score > 0 ? `+${trade.ai_score}` : trade.ai_score}
                  </div>
                </div>
                <div className="border-l border-terminal-border">
                  <div className="text-[10px] text-slate-500 font-sans">TA 30%</div>
                  <div className="text-xs font-bold text-white">
                    {trade.ta_score > 0 ? `+${trade.ta_score}` : trade.ta_score}
                  </div>
                </div>
              </div>

              <ul className="space-y-1.5 text-xs leading-relaxed">
                {parseReasonBullets(trade.reason_summary).map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="text-terminal-accent mt-0.5 shrink-0">•</span>
                    <div className="min-w-0">
                      <span className="text-slate-400 font-medium">{item.label}: </span>
                      <span className={item.tone || 'text-slate-200'}>{item.value}</span>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="text-[11px] text-slate-500 font-mono pt-2 border-t border-terminal-border flex items-center justify-between">
                <span>
                  Tổng điểm:{' '}
                  <strong className="text-terminal-accent">
                    {trade.final_score > 0 ? `+${trade.final_score}` : trade.final_score}
                  </strong>
                </span>
                <span>Spread: ${trade.spread_cost.toFixed(3)}</span>
              </div>
            </div>

            {/* Right Column: News Evidence Links */}
            <div className="bg-terminal-bg border border-terminal-border rounded-xl p-4 flex flex-col">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 mb-2.5">
                Bằng chứng Tin tức &amp; Link gốc ({newsCount})
              </div>
              {newsCount > 0 ? (
                <div className="divide-y divide-terminal-border/60 flex-1 overflow-y-auto max-h-60">
                  {trade.news_evidence!.map((ev, idx) => (
                    <a
                      key={idx}
                      href={ev.url}
                      target="_blank"
                      rel="noreferrer"
                      title={`Mở bài gốc trên ${ev.source}`}
                      className="flex items-center justify-between gap-2.5 py-2 hover:bg-terminal-hover/60 px-2 rounded transition group"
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
                <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
                  Chưa có bài báo đính kèm.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
