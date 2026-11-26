'use client';
import Link from 'next/link';
import type { DailyChallenge, Holding, PortfolioSummary, Quote } from '@stocksprout/shared';
import { money, pct, price, shares, timeAgo, tone } from '@/lib/format';
import { Change, LivePrice, StockLogo } from './ui';

export function PortfolioHero({ p, title = 'My portfolio' }: { p: PortfolioSummary; title?: string }) {
  return (
    <div className="card overflow-hidden">
      <div className="bg-gradient-to-br from-brand to-sky p-6 text-white">
        <p className="font-bold opacity-90">{title}</p>
        <p className="tabular text-4xl font-extrabold sm:text-5xl" data-testid="total-value">{money(p.totalValue)}</p>
        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 font-bold">
          <span className="tabular">Today {money(p.dayPl, { sign: true })} ({pct(p.dayPlPct)})</span>
          <span className="tabular">All time {money(p.totalPl, { sign: true })} ({pct(p.totalReturnPct)})</span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-4">
        <div><p className="text-xs font-bold uppercase text-muted">Cash to spend</p><p className="tabular text-lg font-extrabold" data-testid="cash">{money(p.buyingPower)}</p>
          {p.reservedCash > 0 && <p className="text-xs text-muted">{money(p.reservedCash)} saved for limit orders</p>}</div>
        <div><p className="text-xs font-bold uppercase text-muted">Invested (cost)</p><p className="tabular text-lg font-extrabold">{money(p.investedCost)}</p></div>
        <div><p className="text-xs font-bold uppercase text-muted">Stocks worth</p><p className="tabular text-lg font-extrabold">{money(p.holdingsValue)}</p></div>
        <div><p className="text-xs font-bold uppercase text-muted">Profit / loss</p><p className={`tabular text-lg font-extrabold ${tone(p.totalPl)}`}>{money(p.totalPl, { sign: true })}</p></div>
      </div>
      <p className="px-5 pb-4 text-xs text-muted">
        Prices updated {timeAgo(p.pricesAsOf)} · {p.feed.label}
        {p.missingPrices.length > 0 && <span className="text-down"> · No live price for {p.missingPrices.join(', ')} (valued at cost)</span>}
      </p>
    </div>
  );
}

export function HoldingRow({ h }: { h: Holding }) {
  return (
    <Link href={`/stock/?s=${h.symbol}`} className="flex items-center gap-3 rounded-xl p-3 transition hover:bg-raised">
      <StockLogo symbol={h.symbol} />
      <div className="min-w-0 flex-1">
        <p className="font-extrabold">{h.symbol}</p>
        <p className="truncate text-sm text-muted">{shares(h.quantity)} shares · avg {price(h.avgCost)}</p>
      </div>
      <div className="text-right">
        <p className="tabular font-extrabold">{money(h.marketValue)}</p>
        <p className={`tabular text-sm font-bold ${tone(h.unrealizedPl)}`}>{money(h.unrealizedPl, { sign: true })} ({pct(h.unrealizedPlPct)})</p>
      </div>
    </Link>
  );
}

export function QuoteRow({ symbol, name, quote, right }: { symbol: string; name: string; quote: Quote | undefined | null; right?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-xl p-3 transition hover:bg-raised">
      <Link href={`/stock/?s=${symbol}`} className="flex min-w-0 flex-1 items-center gap-3">
        <StockLogo symbol={symbol} />
        <div className="min-w-0">
          <p className="font-extrabold">{symbol}</p>
          <p className="truncate text-sm text-muted">{name}</p>
        </div>
      </Link>
      <div className="text-right">
        <LivePrice value={quote?.price} className="font-extrabold" />
        <div className="text-sm"><Change quote={quote} /></div>
      </div>
      {right}
    </div>
  );
}

export function ChallengeCard({ c }: { c: DailyChallenge & { totalCompleted?: number } }) {
  return (
    <Link href={c.href} className={`card flex items-center gap-4 p-5 transition hover:-translate-y-0.5 ${c.completed ? 'border-up/40' : ''}`}>
      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-accent/20 text-3xl">{c.completed ? '✅' : c.emoji}</div>
      <div className="min-w-0">
        <p className="text-xs font-bold uppercase text-accent">Daily challenge</p>
        <p className="font-extrabold">{c.title}</p>
        <p className="text-sm text-muted">{c.completed ? 'Completed — nice work! Come back tomorrow.' : c.description}</p>
      </div>
      {c.totalCompleted !== undefined && <span className="chip ml-auto shrink-0 bg-raised">🔥 {c.totalCompleted}</span>}
    </Link>
  );
}
