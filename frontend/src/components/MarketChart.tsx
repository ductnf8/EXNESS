import React, { useEffect, useRef, useState } from 'react';
import {
  createChart,
  ColorType,
  IChartApi,
  IPriceLine,
  ISeriesApi,
  CandlestickData,
  HistogramData,
  LineStyle,
  UTCTimestamp,
  SeriesMarker,
  Time,
} from 'lightweight-charts';
import { BotTrade, Candle, Timeframe } from '../types';
import { calcSlTpUsd, formatPrice, formatSignedUsd, formatVnDateTime } from '../api';

const TF_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
};

const BINANCE_WS_MAP: Record<string, string> = {
  'BTC/USD': 'btcusdt',
  'ETH/USD': 'ethusdt',
  'SOL/USD': 'solusdt',
};

interface MarketChartProps {
  symbol?: string;
  candles: Candle[];
  decimals: number;
  timeframe?: Timeframe;
  rangeSeconds?: number | null;
  livePrice?: number | null;
  liveTimestamp?: number;
  activeTrades?: BotTrade[];
  highlightTimestamp?: number | null;
  highlightLabel?: string;
  height?: number;
}

export const MarketChart: React.FC<MarketChartProps> = ({
  symbol = '',
  candles,
  decimals,
  timeframe = '15m',
  rangeSeconds = null,
  livePrice = null,
  liveTimestamp = 0,
  activeTrades = [],
  highlightTimestamp = null,
  highlightLabel = 'Mốc tra cứu',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const lastCandleRef = useRef<Candle | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);

  const [hovered, setHovered] = useState<Candle | null>(null);
  const [liveBar, setLiveBar] = useState<Candle | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0b0e11' },
        textColor: '#94a3b8',
        fontSize: 12,
      },
      grid: {
        vertLines: { color: '#161c24' },
        horzLines: { color: '#161c24' },
      },
      crosshair: {
        mode: 0,
      },
      rightPriceScale: {
        borderColor: '#1f2630',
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
      height: el.clientHeight || 460,
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#0ecb81',
      downColor: '#f6465d',
      borderDownColor: '#f6465d',
      borderUpColor: '#0ecb81',
      wickDownColor: '#f6465d',
      wickUpColor: '#0ecb81',
      priceFormat: {
        type: 'price',
        precision: decimals,
        minMove: Number((1 / Math.pow(10, decimals)).toFixed(decimals)),
      },
    });

    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setHovered(null);
        return;
      }
      const bar = param.seriesData.get(candleSeries) as CandlestickData<Time> | undefined;
      if (bar) {
        setHovered({
          time: Number(param.time),
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          volume: 0,
        });
      }
    });

    // Prevent browser page zoom on 2-finger touchpad pinch so zoom applies smoothly to the chart
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
        }
      }
    });
    ro.observe(el);

    return () => {
      el.removeEventListener('wheel', onWheel);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
    };
  }, [decimals]);

  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const chart = chartRef.current;
    if (!candleSeries || !volumeSeries || !chart) return;

    // Deduplicate & sort strictly ascending by time
    const map = new Map<number, Candle>();
    for (const c of candles) {
      map.set(c.time, c);
    }
    const sorted = Array.from(map.values()).sort((a, b) => a.time - b.time);

    const candleData: CandlestickData<UTCTimestamp>[] = sorted.map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    const volumeData: HistogramData<UTCTimestamp>[] = sorted.map((c) => ({
      time: c.time as UTCTimestamp,
      value: c.volume,
      color: c.close >= c.open ? 'rgba(14, 203, 129, 0.28)' : 'rgba(246, 70, 93, 0.28)',
    }));

    candleSeries.setData(candleData);
    volumeSeries.setData(volumeData);

    const last = sorted.length > 0 ? { ...sorted[sorted.length - 1] } : null;
    lastCandleRef.current = last;
    setLiveBar(last);

    if (highlightTimestamp && sorted.length > 0) {
      const markers: SeriesMarker<Time>[] = [
        {
          time: highlightTimestamp as UTCTimestamp,
          position: 'aboveBar',
          color: '#ffcf01',
          shape: 'arrowDown',
          text: highlightLabel,
        },
      ];
      candleSeries.setMarkers(markers);
    } else {
      candleSeries.setMarkers([]);
    }

    if (rangeSeconds && sorted.length > 1) {
      const lastTs = sorted[sorted.length - 1].time;
      const firstTs = sorted[0].time;
      const fromTs = Math.max(firstTs, lastTs - rangeSeconds);
      try {
        chart.timeScale().setVisibleRange({
          from: fromTs as UTCTimestamp,
          to: lastTs as UTCTimestamp,
        });
      } catch {
        chart.timeScale().fitContent();
      }
    } else {
      chart.timeScale().fitContent();
    }
  }, [candles, highlightTimestamp, highlightLabel, rangeSeconds]);

  // Draw Entry / TP / SL horizontal lines for active bot trades on this chart
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    // Clear previous price lines
    for (const pl of priceLinesRef.current) {
      try {
        candleSeries.removePriceLine(pl);
      } catch {
        // ignore if already removed
      }
    }
    priceLinesRef.current = [];

    for (const t of activeTrades) {
      const { slUsd, tpUsd } = calcSlTpUsd(t);
      const entryLine = candleSeries.createPriceLine({
        price: t.entry_price,
        color: '#ffcf01',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `B${t.bot_id} ${t.side}`,
      });
      const tpLine = candleSeries.createPriceLine({
        price: t.tp_price,
        color: '#0ecb81',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `TP B${t.bot_id} (${formatSignedUsd(tpUsd)})`,
      });
      const slLine = candleSeries.createPriceLine({
        price: t.sl_price,
        color: '#f6465d',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `SL B${t.bot_id} (${formatSignedUsd(slUsd)})`,
      });
      priceLinesRef.current.push(entryLine, tpLine, slLine);
    }
  }, [activeTrades, decimals]);

  // Direct tick-by-tick Binance WebSocket stream for Crypto (10-30 ticks/sec directly on Canvas)
  useEffect(() => {
    const streamSym = BINANCE_WS_MAP[symbol];
    if (!streamSym) return;

    let ws: WebSocket | null = null;
    let lastUiUpdate = 0;
    try {
      ws = new WebSocket(`wss://stream.binance.com:9443/ws/${streamSym}@trade`);
      ws.onmessage = (event) => {
        const candleSeries = candleSeriesRef.current;
        const prev = lastCandleRef.current;
        if (!candleSeries || !prev) return;
        try {
          const msg = JSON.parse(event.data);
          const price = parseFloat(msg.p);
          const tsSec = Math.floor((msg.T || Date.now()) / 1000);
          if (Number.isNaN(price)) return;

          const tfSec = TF_SECONDS[timeframe] || 900;
          const bucket = Math.floor(tsSec / tfSec) * tfSec;
          const updated: Candle =
            bucket > prev.time
              ? {
                  time: bucket,
                  open: prev.close,
                  high: Math.max(prev.close, price),
                  low: Math.min(prev.close, price),
                  close: price,
                  volume: 0,
                }
              : {
                  ...prev,
                  high: Math.max(prev.high, price),
                  low: Math.min(prev.low, price),
                  close: price,
                };

          lastCandleRef.current = updated;
          // Direct Canvas update at full tick speed (zero React re-render overhead)
          candleSeries.update({
            time: updated.time as UTCTimestamp,
            open: updated.open,
            high: updated.high,
            low: updated.low,
            close: updated.close,
          });

          // Throttle OHLC header text state to 250ms so React stays ultra-light
          const nowMs = Date.now();
          if (nowMs - lastUiUpdate > 250) {
            lastUiUpdate = nowMs;
            setLiveBar(updated);
          }
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }

    return () => {
      ws?.close();
    };
  }, [symbol, timeframe]);

  // Smooth real-time tick update on the active candle (for Yahoo symbols via backend WS)
  useEffect(() => {
    if (BINANCE_WS_MAP[symbol]) return; // handled by direct Binance trade stream above
    const candleSeries = candleSeriesRef.current;
    const prev = lastCandleRef.current;
    if (!candleSeries || !prev || livePrice === null || livePrice === undefined) return;

    const tfSec = TF_SECONDS[timeframe] || 900;
    const ts = liveTimestamp && liveTimestamp > 0 ? liveTimestamp : Math.floor(Date.now() / 1000);
    const bucket = Math.floor(ts / tfSec) * tfSec;

    let updated: Candle;
    if (bucket > prev.time) {
      // Opened a new candle period
      updated = {
        time: bucket,
        open: prev.close,
        high: Math.max(prev.close, livePrice),
        low: Math.min(prev.close, livePrice),
        close: livePrice,
        volume: 0,
      };
    } else {
      updated = {
        ...prev,
        high: Math.max(prev.high, livePrice),
        low: Math.min(prev.low, livePrice),
        close: livePrice,
      };
    }

    lastCandleRef.current = updated;
    setLiveBar(updated);
    candleSeries.update({
      time: updated.time as UTCTimestamp,
      open: updated.open,
      high: updated.high,
      low: updated.low,
      close: updated.close,
    });
  }, [livePrice, liveTimestamp, timeframe]);

  const activeBar = hovered || liveBar || (candles.length > 0 ? candles[candles.length - 1] : null);

  return (
    <div className="relative w-full h-full min-h-[420px]">
      {activeBar && (
        <div className="absolute top-2 left-3 z-10 flex flex-wrap items-center gap-3 text-xs font-mono bg-terminal-bg/85 backdrop-blur px-2.5 py-1 rounded border border-terminal-border pointer-events-none">
          <span className="text-slate-400">{formatVnDateTime(activeBar.time)}</span>
          <span>
            O: <strong className="text-slate-200">{formatPrice(activeBar.open, decimals)}</strong>
          </span>
          <span>
            H: <strong className="text-terminal-up">{formatPrice(activeBar.high, decimals)}</strong>
          </span>
          <span>
            L: <strong className="text-terminal-down">{formatPrice(activeBar.low, decimals)}</strong>
          </span>
          <span>
            C:{' '}
            <strong
              className={
                activeBar.close >= activeBar.open ? 'text-terminal-up' : 'text-terminal-down'
              }
            >
              {formatPrice(activeBar.close, decimals)}
            </strong>
          </span>
        </div>
      )}
      <div ref={containerRef} className="w-full h-full touch-none" />
    </div>
  );
};
