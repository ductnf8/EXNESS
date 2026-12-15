import React, { useEffect, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  IChartApi,
  ISeriesApi,
  UTCTimestamp,
  createChart,
} from 'lightweight-charts';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';

export interface EquityPoint {
  ts: number; // unix seconds
  balance: number;
}

interface EquityZoomChartProps {
  points: EquityPoint[];
  rangeKey: string;
}

function formatVnShort(tsSec: number): string {
  const d = new Date(tsSec * 1000);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${mi}`;
}

function formatVnFull(tsSec: number): string {
  const d = new Date(tsSec * 1000);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}:${ss}`;
}

export const EquityZoomChart: React.FC<EquityZoomChartProps> = ({ points, rangeKey }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const hasFitRef = useRef<boolean>(false);

  const [hoverInfo, setHoverInfo] = useState<{ timeStr: string; value: number } | null>(null);

  // Build strictly ascending, deduplicated Lightweight Charts data
  const cleanData = React.useMemo(() => {
    const bySec = new Map<number, number>();
    for (const p of points) {
      const sec = Math.floor(p.ts);
      if (Number.isFinite(sec) && Number.isFinite(p.balance)) {
        bySec.set(sec, Number(p.balance.toFixed(2)));
      }
    }
    const sorted = Array.from(bySec.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([sec, val]) => ({
        time: sec as UTCTimestamp,
        value: val,
      }));
    return sorted;
  }, [points]);

  // Initialize chart once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0b0e11' },
        textColor: '#94a3b8',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#1b222c' },
        horzLines: { color: '#1b222c' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#ffcf01', width: 1, style: 2, labelBackgroundColor: '#1e293b' },
        horzLine: { color: '#ffcf01', width: 1, style: 2, labelBackgroundColor: '#1e293b' },
      },
      rightPriceScale: {
        borderColor: '#1f2630',
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: '#1f2630',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
        minBarSpacing: 2,
        tickMarkFormatter: (time: UTCTimestamp) => formatVnShort(Number(time)),
      },
      localization: {
        timeFormatter: (time: UTCTimestamp) => formatVnFull(Number(time)),
        priceFormatter: (price: number) => `$${price.toFixed(2)}`,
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
    });

    const series = chart.addAreaSeries({
      lineColor: '#0ecb81',
      topColor: 'rgba(14, 203, 129, 0.38)',
      bottomColor: 'rgba(14, 203, 129, 0.02)',
      lineWidth: 2,
      priceFormat: {
        type: 'custom',
        formatter: (p: number) => `$${p.toFixed(2)}`,
      },
    });

    chartRef.current = chart;
    seriesRef.current = series;
    hasFitRef.current = false;

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setHoverInfo(null);
        return;
      }
      const d = param.seriesData.get(series) as { value?: number } | undefined;
      if (d && typeof d.value === 'number') {
        setHoverInfo({
          timeStr: formatVnFull(Number(param.time)),
          value: d.value,
        });
      } else {
        setHoverInfo(null);
      }
    });

    const resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        chart.applyOptions({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  // Reset fit flag when range tab changes
  useEffect(() => {
    hasFitRef.current = false;
  }, [rangeKey]);

  // Update data smoothly without breaking user's current zoom
  useEffect(() => {
    if (!seriesRef.current || !chartRef.current) return;
    if (cleanData.length === 0) return;

    seriesRef.current.setData(cleanData);
    if (!hasFitRef.current) {
      chartRef.current.timeScale().fitContent();
      hasFitRef.current = true;
    }
  }, [cleanData]);

  const handleZoom = (factor: number) => {
    const ts = chartRef.current?.timeScale();
    if (!ts) return;
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    const center = (range.from + range.to) / 2;
    const halfSpan = ((range.to - range.from) / 2) * factor;
    if (halfSpan < 1.5) return;
    ts.setVisibleLogicalRange({ from: center - halfSpan, to: center + halfSpan });
  };

  const handleFit = () => {
    chartRef.current?.timeScale().fitContent();
  };

  const latestVal = cleanData.length > 0 ? cleanData[cleanData.length - 1].value : null;
  const firstVal = cleanData.length > 0 ? cleanData[0].value : null;
  const displayVal = hoverInfo?.value ?? latestVal;
  const diffFromStart =
    displayVal !== null && firstVal !== null ? displayVal - firstVal : null;

  return (
    <div className="relative w-full h-full flex flex-col gap-2">
      {/* Top HUD + Zoom controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-3 font-mono">
          {displayVal !== null && (
            <span className="text-white font-bold text-sm">
              ${displayVal.toFixed(2)}
            </span>
          )}
          {diffFromStart !== null && (
            <span
              className={`font-bold ${
                diffFromStart >= 0 ? 'text-terminal-up' : 'text-terminal-down'
              }`}
            >
              {diffFromStart >= 0 ? '+' : ''}${diffFromStart.toFixed(2)}
            </span>
          )}
          <span className="text-slate-400 text-[11px]">
            {hoverInfo ? hoverInfo.timeStr : `${cleanData.length} điểm dữ liệu (Cuộn chuột / Chụm 2 ngón để phóng to-thu nhỏ, kéo để trượt)`}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => handleZoom(0.65)}
            title="Phóng to biểu đồ"
            className="p-1.5 rounded-lg bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-slate-300 hover:text-white transition"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleZoom(1.5)}
            title="Thu nhỏ biểu đồ"
            className="p-1.5 rounded-lg bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-slate-300 hover:text-white transition"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFit}
            title="Đưa biểu đồ về vừa khung hình"
            className="px-2.5 py-1.5 rounded-lg bg-terminal-bg hover:bg-terminal-hover border border-terminal-border text-[11px] text-slate-300 hover:text-white transition inline-flex items-center gap-1"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Vừa khung</span>
          </button>
        </div>
      </div>

      {/* Smooth Lightweight Charts Canvas */}
      <div
        ref={containerRef}
        className="flex-1 w-full rounded-xl border border-terminal-border overflow-hidden bg-[#0b0e11]"
      />
    </div>
  );
};
