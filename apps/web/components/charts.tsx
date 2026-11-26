'use client';
import { useEffect, useRef } from 'react';
import { createChart, type IChartApi, type ISeriesApi, type Time, type UTCTimestamp } from 'lightweight-charts';
import type { Bar, ChartRange, PerformancePoint } from '@stocksprout/shared';
import { money } from '@/lib/format';

function cssColor(name: string, alpha = 1): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim().split(/\s+/).join(',');
  return `rgba(${v},${alpha})`;
}

function useThemeVersion(cb: () => void) {
  useEffect(() => {
    const obs = new MutationObserver(cb);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, [cb]);
}

const fmtTime = (t: Time, range: ChartRange | 'perf') => {
  const d = typeof t === 'number' ? new Date(t * 1000) : new Date(String(t));
  if (range === '1D') return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (range === '1W' || range === '1M') return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: 'numeric' });
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: range === '5Y' || range === '1Y' ? '2-digit' : undefined });
};

/** Interactive price chart (TradingView Lightweight Charts). */
export function PriceChart({ bars, range, livePrice, up }: { bars: Bar[]; range: ChartRange; livePrice?: number | null; up: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<'Area'> | null>(null);
  const lastBar = useRef<Bar | null>(null);

  const paint = () => {
    if (!chart.current || !series.current) return;
    const line = cssColor(up ? 'up' : 'down');
    series.current.applyOptions({ lineColor: line, topColor: cssColor(up ? 'up' : 'down', 0.28), bottomColor: cssColor(up ? 'up' : 'down', 0.02) });
    chart.current.applyOptions({
      layout: { textColor: cssColor('muted'), background: { color: 'transparent' }, fontFamily: 'Nunito Variable, system-ui' },
      grid: { vertLines: { visible: false }, horzLines: { color: cssColor('line', 0.6) } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
      crosshair: { vertLine: { color: cssColor('muted', 0.5) }, horzLine: { color: cssColor('muted', 0.5) } },
    });
  };
  useThemeVersion(paint);

  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true,
      handleScroll: false,
      handleScale: false,
      localization: { timeFormatter: (t: Time) => fmtTime(t, range === '1D' ? '1D' : '1M') , priceFormatter: (p: number) => money(p) },
      timeScale: { timeVisible: range === '1D' || range === '1W', secondsVisible: false, tickMarkFormatter: (t: Time) => fmtTime(t, range) },
    });
    chart.current = c;
    series.current = c.addAreaSeries({ lineWidth: 2, priceLineVisible: false, lastValueVisible: true });
    paint();
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range]);

  useEffect(() => {
    if (!series.current) return;
    const data = bars.map((b) => ({ time: b.time as UTCTimestamp, value: b.close }));
    series.current.setData(data);
    lastBar.current = bars[bars.length - 1] ?? null;
    chart.current?.timeScale().fitContent();
    paint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, up]);

  // Keep the newest point in step with the live price on intraday charts.
  useEffect(() => {
    if (!series.current || !livePrice || range !== '1D' || !lastBar.current) return;
    const now = Math.floor(Date.now() / 1000);
    const bucket = now - (now % 300);
    const t = Math.max(bucket, lastBar.current.time) as UTCTimestamp;
    try {
      series.current.update({ time: t, value: livePrice });
    } catch {
      /* out-of-order update; ignore */
    }
  }, [livePrice, range]);

  return <div ref={el} className="h-64 w-full sm:h-80" aria-label="Price chart" role="img" />;
}

/** Portfolio value over time. */
export function PerformanceChart({ points, start }: { points: PerformancePoint[]; start: number }) {
  const el = useRef<HTMLDivElement>(null);
  const up = (points[points.length - 1]?.value ?? start) >= start;
  useEffect(() => {
    if (!el.current) return;
    const c = createChart(el.current, {
      autoSize: true, handleScroll: false, handleScale: false,
      layout: { textColor: cssColor('muted'), background: { color: 'transparent' }, fontFamily: 'Nunito Variable, system-ui' },
      grid: { vertLines: { visible: false }, horzLines: { color: cssColor('line', 0.6) } },
      rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false },
      localization: { priceFormatter: (p: number) => money(p, { whole: true }) },
    });
    const s = c.addAreaSeries({
      lineWidth: 2, lineColor: cssColor(up ? 'up' : 'down'), topColor: cssColor(up ? 'up' : 'down', 0.25), bottomColor: cssColor(up ? 'up' : 'down', 0.02),
      priceLineVisible: false,
    });
    const seen = new Set<string>();
    s.setData(points.filter((p) => !seen.has(p.date) && seen.add(p.date)).map((p) => ({ time: p.date as Time, value: p.value })));
    s.createPriceLine({ price: start, color: cssColor('muted', 0.6), lineStyle: 2, lineWidth: 1, axisLabelVisible: true, title: 'start' });
    c.timeScale().fitContent();
    return () => c.remove();
  }, [points, start, up]);
  return <div ref={el} className="h-56 w-full" role="img" aria-label="Portfolio value over time" />;
}

const PALETTE = ['#6D4AFF', '#00A676', '#FFB020', '#2896FF', '#E63956', '#9B5DE5', '#00BBF9', '#F15BB5', '#8AC926', '#FF924C'];

/** Allocation donut (SVG). */
export function Donut({ slices, center }: { slices: Array<{ label: string; value: number }>; center?: string }) {
  const total = slices.reduce((s, x) => s + Math.max(0, x.value), 0) || 1;
  let acc = 0;
  const R = 60;
  const C = 2 * Math.PI * R;
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <svg viewBox="0 0 160 160" className="h-40 w-40 shrink-0" role="img" aria-label="Portfolio allocation">
        <circle cx="80" cy="80" r={R} fill="none" stroke="rgb(var(--raised))" strokeWidth="22" />
        {slices.map((s, i) => {
          const frac = Math.max(0, s.value) / total;
          const dash = `${frac * C} ${C}`;
          const off = -acc * C;
          acc += frac;
          return <circle key={s.label} cx="80" cy="80" r={R} fill="none" stroke={PALETTE[i % PALETTE.length]} strokeWidth="22" strokeDasharray={dash} strokeDashoffset={off} transform="rotate(-90 80 80)" />;
        })}
        {center && <text x="80" y="86" textAnchor="middle" className="fill-ink text-[15px] font-extrabold">{center}</text>}
      </svg>
      <ul className="grid w-full grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
        {slices.map((s, i) => (
          <li key={s.label} className="flex items-center gap-2">
            <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />
            <span className="truncate font-bold">{s.label}</span>
            <span className="tabular ml-auto text-muted">{((Math.max(0, s.value) / total) * 100).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
