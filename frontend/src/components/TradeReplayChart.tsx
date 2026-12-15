import React, { useEffect, useRef } from 'react';
import {
  CandlestickData,
  ColorType,
  LineStyle,
  SeriesMarker,
  Time,
  UTCTimestamp,
  createChart,
} from 'lightweight-charts';
import { BotTrade, Candle } from '../types';
import {
  calcSlTpUsd,
  formatCloseReasonVi,
  formatPrice,
  formatSignedUsd,
  formatVnDateTime,
} from '../api';

interface TradeReplayChartProps {
  trade: BotTrade;
  candles: Candle[];
  decimals: number;
}

function findNearestCandleTime(candles: Candle[], targetTs: number): UTCTimestamp | null {
  if (candles.length === 0) return null;
  let best = candles[0];
  let minDiff = Math.abs(candles[0].time - targetTs);
  for (const c of candles) {
    const diff = Math.abs(c.time - targetTs);
    if (diff < minDiff) {
      minDiff = diff;
      best = c;
    }
  }
  return best.time as UTCTimestamp;
}

export const TradeReplayChart: React.FC<TradeReplayChartProps> = ({
  trade,
  candles,
  decimals,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || candles.length === 0) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0b0e11' },
        textColor: '#94a3b8',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#161c24' },
        horzLines: { color: '#161c24' },
      },
      crosshair: { mode: 0 },
      rightPriceScale: {
        borderColor: '#1f2630',
        scaleMargins: { top: 0.14, bottom: 0.14 },
      },
      timeScale: {
        borderColor: '#1f2630',
        timeVisible: true,
        secondsVisible: false,
      },
      localization: {
        locale: 'vi-VN',
        timeFormatter: (ts: number) => formatVnDateTime(ts),
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
      width: el.clientWidth,
      height: el.clientHeight || 380,
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#0ecb81',
      downColor: '#f6465d',
      borderUpColor: '#0ecb81',
      borderDownColor: '#f6465d',
      wickUpColor: '#0ecb81',
      wickDownColor: '#f6465d',
      priceFormat: {
        type: 'price',
        precision: decimals,
        minMove: Number((1 / Math.pow(10, decimals)).toFixed(decimals)),
      },
    });

    const dedup = new Map<number, Candle>();
    for (const c of candles) {
      dedup.set(c.time, c);
    }
    const sorted = Array.from(dedup.values()).sort((a, b) => a.time - b.time);

    const seriesData: CandlestickData[] = sorted.map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    candleSeries.setData(seriesData);

    // Draw Entry, TP, SL horizontal lines
    const { slUsd, tpUsd } = calcSlTpUsd(trade);
    candleSeries.createPriceLine({
      price: trade.entry_price,
      color: '#ffcf01',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: `Entry ${formatPrice(trade.entry_price, decimals)}`,
    });
    candleSeries.createPriceLine({
      price: trade.tp_price,
      color: '#0ecb81',
      lineWidth: 2,
      lineStyle: LineStyle.Dotted,
      axisLabelVisible: true,
      title: `TP (${formatSignedUsd(tpUsd)})`,
    });
    candleSeries.createPriceLine({
      price: trade.sl_price,
      color: '#f6465d',
      lineWidth: 2,
      lineStyle: LineStyle.Dotted,
      axisLabelVisible: true,
      title: `SL (${formatSignedUsd(slUsd)})`,
    });

    // Markers for exact Open & Close points
    const markers: SeriesMarker<Time>[] = [];
    const openTime = findNearestCandleTime(sorted, trade.opened_at);
    if (openTime) {
      markers.push({
        time: openTime,
        position: trade.side === 'BUY' ? 'belowBar' : 'aboveBar',
        color: '#ffcf01',
        shape: trade.side === 'BUY' ? 'arrowUp' : 'arrowDown',
        text: `Mở ${trade.side} @ ${formatPrice(trade.entry_price, decimals)}`,
      });
    }

    if (trade.status === 'CLOSED' && trade.closed_at) {
      const closeTime = findNearestCandleTime(sorted, trade.closed_at);
      if (closeTime) {
        const resVi = formatCloseReasonVi(trade.close_reason, trade.pnl_usd, trade.breakeven_moved);
        const exitCol =
          trade.pnl_usd > 0 ? '#0ecb81' : trade.pnl_usd < 0 ? '#f6465d' : '#94a3b8';
        markers.push({
          time: closeTime,
          position: trade.side === 'BUY' ? 'aboveBar' : 'belowBar',
          color: exitCol,
          shape: 'circle',
          text: `${resVi.label} (${formatSignedUsd(trade.pnl_usd)})`,
        });
      }
    }

    markers.sort((a, b) => Number(a.time) - Number(b.time));
    candleSeries.setMarkers(markers);

    // Default 1-day (24h) visible window centered around the trade (matching /market "1 ngày")
    const firstTs = sorted[0].time;
    const lastTs = sorted[sorted.length - 1].time;
    const desiredFrom = Math.max(firstTs, trade.opened_at - 8 * 3600);
    const desiredTo = Math.min(lastTs, desiredFrom + 24 * 3600);
    if (desiredTo > desiredFrom + 3600) {
      try {
        chart.timeScale().setVisibleRange({
          from: desiredFrom as UTCTimestamp,
          to: desiredTo as UTCTimestamp,
        });
      } catch {
        chart.timeScale().fitContent();
      }
    } else {
      chart.timeScale().fitContent();
    }

    // Prevent browser page zoom on 2-finger touchpad pinch so zoom applies cleanly to chart
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        chart.applyOptions({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    });
    ro.observe(el);

    return () => {
      el.removeEventListener('wheel', onWheel);
      ro.disconnect();
      chart.remove();
    };
  }, [trade, candles, decimals]);

  return (
    <div
      ref={containerRef}
      className="w-full h-full rounded-xl border border-terminal-border overflow-hidden bg-[#0b0e11] touch-none"
    />
  );
};
