'use client';
import { useEffect, useState, type ReactNode } from 'react';
import type { FeedInfo, MarketStatus, Quote } from '@stocksprout/shared';
import { popularRef } from '@stocksprout/shared';
import { useFeed, useFlash } from '@/lib/live';
import { dateTime, pct, price, timeAgo, tone } from '@/lib/format';

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`card p-5 ${className}`}>{children}</div>;
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 p-6 text-muted" role="status">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-brand border-t-transparent" />
      {label}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="rounded-xl border border-down/30 bg-down/10 p-4 text-sm text-down" role="alert">
      <p className="font-bold">Oops!</p>
      <p>{error}</p>
      {onRetry && <button className="mt-2 font-bold underline" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Empty({ emoji, title, children }: { emoji: string; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <div className="text-5xl" aria-hidden>{emoji}</div>
      <p className="text-lg font-extrabold">{title}</p>
      <div className="max-w-md text-muted">{children}</div>
    </div>
  );
}

export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="card max-h-[90vh] w-full max-w-md overflow-y-auto rounded-b-none p-6 sm:rounded-b-xl2" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="h2">{title}</h2>
          <button aria-label="Close dialog" className="rounded-full p-1 text-muted hover:bg-raised" onClick={onClose}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

const LOGO_FAIL = new Set<string>();

export function StockLogo({ symbol, size = 40 }: { symbol: string; size?: number }) {
  const [failed, setFailed] = useState(LOGO_FAIL.has(symbol));
  const color = popularRef(symbol)?.color ?? '#6D4AFF';
  if (failed) {
    return (
      <div className="flex shrink-0 items-center justify-center rounded-full font-extrabold text-white" style={{ width: size, height: size, background: color, fontSize: size * 0.38 }} aria-hidden>
        {symbol.slice(0, 1)}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/api/stocks/${encodeURIComponent(symbol)}/logo`} alt="" width={size} height={size} loading="lazy"
      className="shrink-0 rounded-full border border-line bg-white object-contain p-0.5" style={{ width: size, height: size }}
      onError={() => { LOGO_FAIL.add(symbol); setFailed(true); }} />
  );
}

export function Change({ quote, className = '' }: { quote: Quote | undefined | null; className?: string }) {
  if (!quote || quote.change === null) return <span className={`text-muted ${className}`}>—</span>;
  const up = quote.change >= 0;
  return (
    <span className={`tabular font-bold ${tone(quote.change)} ${className}`}>
      {up ? '▲' : '▼'} {price(Math.abs(quote.change))} ({pct(quote.changePct)})
    </span>
  );
}

export function LivePrice({ value, className = '' }: { value: number | null | undefined; className?: string }) {
  const flash = useFlash(value);
  return <span className={`tabular ${flash} ${className}`}>{price(value)}</span>;
}

export function MarketPill({ market }: { market: MarketStatus | null }) {
  if (!market) return null;
  const colors: Record<string, string> = { open: 'bg-up/15 text-up', pre: 'bg-accent/20 text-ink', post: 'bg-sky/15 text-sky', closed: 'bg-raised text-muted' };
  const next = market.session === 'open' ? `closes ${dateTime(market.nextClose)}` : market.nextOpen ? `opens ${dateTime(market.nextOpen)}` : '';
  return (
    <span className={`chip ${colors[market.session]}`} title={next}>
      <span className={`h-2 w-2 rounded-full ${market.session === 'open' ? 'animate-pulse bg-up' : 'bg-current opacity-60'}`} />
      Market {market.label}{market.holiday ? ` · ${market.holiday}` : ''}
    </span>
  );
}

/** Always-visible statement of where prices come from and whether they are real-time. */
export function FeedBadge({ feed, compact = false }: { feed?: FeedInfo | null; compact?: boolean }) {
  const live = useFeed();
  const f = feed ?? live.feed;
  if (!f) return null;
  const ok = f.verified;
  const cls = !ok ? 'bg-down/15 text-down' : f.realtime && f.feed === 'sip' ? 'bg-up/15 text-up' : 'bg-accent/20 text-ink';
  return (
    <span className={`chip ${cls}`} title={f.detail}>
      {ok ? (f.realtime ? '⚡' : '⏱️') : '⚠️'} <span className={compact ? '' : 'max-w-[11rem] truncate sm:max-w-none'}>{f.label}</span>
      {!compact && ok && <span className="hidden font-semibold opacity-70 sm:inline">· {f.streaming ? 'live stream' : 'refreshing'}</span>}
    </span>
  );
}

export function QuoteStats({ quote }: { quote: Quote | undefined | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 5000);
    return () => clearInterval(t);
  }, []);
  const rows: Array<[string, string, string?]> = [
    ['Previous close', price(quote?.prevClose)],
    ['Open', price(quote?.open)],
    ['Day high', price(quote?.high)],
    ['Day low', price(quote?.low)],
    ['Volume', quote?.volume !== null && quote?.volume !== undefined ? new Intl.NumberFormat('en-US').format(quote.volume) : '—',
      quote?.feed === 'iex' ? 'IEX exchange volume only' : undefined],
    ['Bid / Ask', quote?.bid && quote?.ask ? `${price(quote.bid)} / ${price(quote.ask)}` : '—'],
    ['Last trade', quote?.lastTradeAt ? `${timeAgo(quote.lastTradeAt)}` : '—', quote?.lastTradeAt ? dateTime(quote.lastTradeAt) : undefined],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
      {rows.map(([k, v, hint]) => (
        <div key={k} title={hint}>
          <dt className="text-xs font-bold uppercase tracking-wide text-muted">{k}</dt>
          <dd className="tabular font-bold">{v}{hint && k === 'Volume' && <span className="ml-1 text-xs text-muted">(IEX)</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Toast({ message, kind = 'ok', onDone }: { message: string; kind?: 'ok' | 'err'; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 4500);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <div role="status" className={`fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full px-5 py-3 font-bold text-white shadow-lg sm:bottom-8 ${kind === 'ok' ? 'bg-up' : 'bg-down'}`}>
      {message}
    </div>
  );
}

export function Stat({ label, value, sub, className = '' }: { label: string; value: ReactNode; sub?: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <p className="text-xs font-bold uppercase tracking-wide text-muted">{label}</p>
      <p className="tabular text-xl font-extrabold">{value}</p>
      {sub && <p className="tabular text-sm">{sub}</p>}
    </div>
  );
}
