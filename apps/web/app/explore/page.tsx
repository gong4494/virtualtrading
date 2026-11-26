'use client';
import { useEffect, useMemo, useState } from 'react';
import type { AssetSearchResult, Quote } from '@stocksprout/shared';
import { AppShell } from '@/components/AppShell';
import { QuoteRow } from '@/components/kid';
import { Card, ErrorBox, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { compact } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useQuotes } from '@/lib/live';

interface PopularStock { symbol: string; name: string; sector: string; marketCap: number | null; marketCapEstimated: boolean; quote: Quote | null }
type SortKey = 'change' | 'marketCap' | 'volume' | 'name';

function Explore() {
  const popular = useApi<{ stocks: PopularStock[] }>('/api/stocks/popular');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<AssetSearchResult[] | null>(null);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [sort, setSort] = useState<SortKey>('marketCap');
  const seeds = useMemo(() => popular.data?.stocks.map((s) => s.quote), [popular.data]);
  const live = useQuotes(popular.data?.stocks.map((s) => s.symbol) ?? [], seeds);
  const resultQuotes = useQuotes(results?.slice(0, 12).map((r) => r.symbol) ?? []);

  useEffect(() => {
    if (!q.trim()) {
      setResults(null);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api<{ results: AssetSearchResult[] }>(`/api/stocks/search?q=${encodeURIComponent(q.trim())}`, { signal: ctrl.signal })
        .then((r) => { setResults(r.results); setSearchErr(null); })
        .catch((e) => { if (e.name !== 'AbortError') setSearchErr(e.message); });
    }, 250);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]);

  const sorted = useMemo(() => {
    const list = (popular.data?.stocks ?? []).map((s) => ({ ...s, quote: live[s.symbol] ?? s.quote }));
    const val = (s: (typeof list)[number]) =>
      sort === 'change' ? s.quote?.changePct ?? -Infinity : sort === 'volume' ? s.quote?.volume ?? -1 : sort === 'marketCap' ? s.marketCap ?? -1 : 0;
    return sort === 'name' ? list.sort((a, b) => a.name.localeCompare(b.name)) : list.sort((a, b) => val(b) - val(a));
  }, [popular.data, live, sort]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">Explore stocks 🔭</h1>
        <p className="text-muted">Search thousands of US companies listed on the NYSE and Nasdaq.</p>
      </div>
      <div className="relative">
        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-lg" aria-hidden>🔎</span>
        <input className="input pl-12 text-lg" placeholder="Search by company or ticker, like “Nike” or “KO”" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search stocks" />
      </div>
      {searchErr && <ErrorBox error={searchErr} />}
      {results && (
        <Card>
          <h2 className="h2 mb-2">Results</h2>
          {results.length === 0 && <p className="text-muted">No US stocks match “{q}”. Try the company name or ticker.</p>}
          {results.map((r) => (
            <QuoteRow key={r.symbol} symbol={r.symbol} name={r.name} quote={resultQuotes[r.symbol]}
              right={r.exchange ? <span className="chip hidden bg-raised sm:inline-flex">{r.exchange}</span> : null} />
          ))}
        </Card>
      )}
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="h2">Popular companies</h2>
          <label className="flex items-center gap-2 text-sm font-bold text-muted">Sort by
            <select className="input w-auto py-1.5" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              <option value="marketCap">Company size (market cap)</option>
              <option value="change">Today&apos;s change</option>
              <option value="volume">Trading volume</option>
              <option value="name">Name</option>
            </select>
          </label>
        </div>
        {popular.error && <ErrorBox error={popular.error} onRetry={popular.reload} />}
        {!popular.data && !popular.error && <Spinner />}
        <div className="grid gap-x-6 md:grid-cols-2">
          {sorted.map((s) => (
            <QuoteRow key={s.symbol} symbol={s.symbol} name={s.name} quote={s.quote} right={
              <span className="hidden w-24 text-right text-xs text-muted xl:block" title={s.marketCapEstimated ? 'Estimated: live price × shares outstanding' : 'Market cap'}>
                {sort === 'volume' ? `Vol ${compact(s.quote?.volume)}` : s.marketCap ? `${s.marketCapEstimated ? '≈' : ''}$${compact(s.marketCap)}` : ''}
              </span>} />
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">Market caps marked ≈ are estimated from the live price × shares outstanding.</p>
      </Card>
    </div>
  );
}

export default function Page() {
  return <AppShell><Explore /></AppShell>;
}
