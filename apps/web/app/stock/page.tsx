'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CHART_RANGES, type Bar, type ChartRange, type CompanyInfo, type FeedInfo, type MarketStatus, type Quote } from '@stocksprout/shared';
import { AppShell } from '@/components/AppShell';
import { PriceChart } from '@/components/charts';
import { TradePanel } from '@/components/TradePanel';
import { Card, Change, ErrorBox, FeedBadge, LivePrice, QuoteStats, Spinner, StockLogo } from '@/components/ui';
import { api, del, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { compact, dateTime, money, pct, shares, tone } from '@/lib/format';
import { useApi, usePortfolio } from '@/lib/hooks';
import { useFeed, useQuote } from '@/lib/live';

interface StockResp { info: CompanyInfo; quote: Quote | null; feed: FeedInfo; market: MarketStatus }
const RANGE_LABEL: Record<ChartRange, string> = { '1D': 'today', '1W': 'past week', '1M': 'past month', '3M': 'past 3 months', '1Y': 'past year', '5Y': 'past 5 years' };

function Stock() {
  const symbol = (useSearchParams().get('s') ?? '').toUpperCase();
  const { user } = useAuth();
  const isKid = user?.role === 'child';
  const { data, error, reload } = useApi<StockResp>(symbol ? `/api/stocks/${encodeURIComponent(symbol)}` : null);
  const quote = useQuote(symbol, data?.quote);
  const { market } = useFeed();
  const [range, setRange] = useState<ChartRange>('1D');
  const [bars, setBars] = useState<Bar[] | null>(null);
  const [barsErr, setBarsErr] = useState<string | null>(null);
  const { portfolio, reload: reloadPortfolio } = usePortfolio(isKid ? '/api/portfolio' : null, isKid);
  const watch = useApi<{ symbols: string[] }>(isKid ? '/api/watchlist' : null);
  const watching = watch.data?.symbols.includes(symbol) ?? false;

  useEffect(() => {
    if (!symbol) return;
    setBars(null);
    setBarsErr(null);
    api<{ bars: Bar[] }>(`/api/stocks/${encodeURIComponent(symbol)}/bars?range=${range}`)
      .then((r) => setBars(r.bars)).catch((e) => setBarsErr(e.message));
  }, [symbol, range]);

  if (!symbol) return <ErrorBox error="No stock selected." />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  const { info } = data;
  const holding = portfolio?.holdings.find((h) => h.symbol === symbol);
  const first = bars?.[0]?.open ?? bars?.[0]?.close;
  const last = quote?.price ?? bars?.[bars.length - 1]?.close;
  const rangeChange = range === '1D' ? quote?.change ?? null : first && last ? last - first : null;
  const rangePct = range === '1D' ? quote?.changePct ?? null : first && rangeChange !== null ? (rangeChange / first) * 100 : null;

  const toggleWatch = async () => {
    if (watching) await del(`/api/watchlist/${symbol}`);
    else await post('/api/watchlist', { symbol });
    void watch.reload();
  };

  return (
    <div className="space-y-6">
      <Link href="/explore/" className="text-sm font-bold text-brand">← Explore</Link>
      <div className="flex flex-wrap items-start gap-4">
        <StockLogo symbol={symbol} size={56} />
        <div className="min-w-0 flex-1">
          <h1 className="h1">{info.name}</h1>
          <p className="font-bold text-muted">{symbol}{info.exchange ? ` · ${info.exchange}` : ''}{info.sector ? ` · ${info.sector}` : ''}</p>
        </div>
        {isKid && (
          <button onClick={toggleWatch} className={watching ? 'btn-ghost' : 'btn-primary'} aria-pressed={watching}>
            {watching ? '★ On watchlist' : '☆ Add to watchlist'}
          </button>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <LivePrice value={quote?.price} className="text-4xl font-extrabold" />
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  {range === '1D' ? <Change quote={quote} /> : (
                    <span className={`tabular font-bold ${tone(rangeChange)}`}>{rangeChange !== null ? `${rangeChange >= 0 ? '▲' : '▼'} ${money(Math.abs(rangeChange))} (${pct(rangePct)})` : '—'}</span>
                  )}
                  <span className="text-sm text-muted">{RANGE_LABEL[range]}</span>
                </div>
                <p className="mt-1 text-xs text-muted" data-testid="last-updated">
                  Last updated {dateTime(quote?.lastTradeAt ?? quote?.updatedAt)}
                  {market && market.session !== 'open' && ' · market ' + market.label.toLowerCase() + ' — showing the latest available price'}
                </p>
              </div>
              <FeedBadge feed={data.feed} compact />
            </div>
            <div className="mt-4">
              {barsErr ? <ErrorBox error={barsErr} /> : !bars ? <div className="h-64 sm:h-80"><Spinner label="Loading chart…" /></div> : bars.length === 0 ? (
                <p className="flex h-64 items-center justify-center text-muted">No chart data for this period yet.</p>
              ) : <PriceChart bars={bars} range={range} livePrice={quote?.price} up={(rangeChange ?? 0) >= 0} />}
            </div>
            <div className="mt-3 flex gap-1" role="tablist" aria-label="Chart period">
              {CHART_RANGES.map((r) => (
                <button key={r} role="tab" aria-selected={range === r} onClick={() => setRange(r)}
                  className={`flex-1 rounded-full py-1.5 text-sm font-extrabold ${range === r ? 'bg-brand text-brand-ink' : 'text-muted hover:bg-raised'}`}>{r}</button>
              ))}
            </div>
            {data.feed.feed !== 'sip' && data.feed.provider === 'alpaca' && <p className="mt-2 text-xs text-muted">Chart history uses consolidated data from all US exchanges (latest 15 minutes may not be shown).</p>}
          </Card>

          <Card>
            <h2 className="h2 mb-3">Today&apos;s numbers</h2>
            <QuoteStats quote={quote} />
          </Card>

          <Card>
            <h2 className="h2 mb-2">About {info.name}</h2>
            {info.description && <p className="leading-relaxed">{info.description}</p>}
            {info.kidFact && <p className="mt-3 rounded-xl bg-accent/15 p-3"><b>💡 Fun fact:</b> {info.kidFact}</p>}
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div><dt className="font-bold text-muted">Market cap</dt><dd className="font-extrabold">{info.marketCap ? `${info.marketCapEstimated ? '≈ ' : ''}$${compact(info.marketCap)}` : '—'}</dd></div>
              <div><dt className="font-bold text-muted">Sector</dt><dd className="font-extrabold">{info.sector ?? '—'}</dd></div>
              <div><dt className="font-bold text-muted">Website</dt><dd className="font-extrabold">{info.website ?? '—'}</dd></div>
              <div><dt className="font-bold text-muted">Fractional shares</dt><dd className="font-extrabold">{info.fractionable ? 'Yes' : 'Whole shares only'}</dd></div>
            </dl>
            {info.marketCapEstimated && <p className="mt-2 text-xs text-muted">≈ Estimated: live price × approximate shares outstanding.</p>}
          </Card>
        </div>

        <div className="space-y-6">
          {isKid ? (
            <>
              {holding && (
                <Card>
                  <h2 className="h2 mb-2">You own</h2>
                  <p className="tabular text-2xl font-extrabold">{shares(holding.quantity)} shares</p>
                  <p className="tabular">Worth {money(holding.marketValue)} · <span className={tone(holding.unrealizedPl)}>{money(holding.unrealizedPl, { sign: true })} ({pct(holding.unrealizedPlPct)})</span></p>
                </Card>
              )}
              <TradePanel symbol={symbol} quote={quote} ownedQty={holding?.quantity ?? 0} buyingPower={portfolio?.buyingPower ?? 0}
                market={market ?? data.market} fractionable={info.fractionable} onFilled={() => void reloadPortfolio()} />
            </>
          ) : (
            <Card><p className="text-sm text-muted">👀 Parents can browse prices. Trading happens in your kids&apos; accounts.</p></Card>
          )}
        </div>
      </div>
    </div>
  );
}

export default function Page() {
  return <AppShell><Suspense fallback={<Spinner />}><Stock /></Suspense></AppShell>;
}
