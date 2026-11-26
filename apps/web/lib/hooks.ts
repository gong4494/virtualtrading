'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PortfolioSummary, Quote } from '@stocksprout/shared';
import { api } from './api';
import { useOrderEvents, useQuotes } from './live';

/** Simple data fetcher with reload + error state. */
export function useApi<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const id = ++seq.current;
    setLoading(true);
    try {
      const r = await api<T>(path);
      if (id === seq.current) {
        setData(r);
        setError(null);
      }
    } catch (e) {
      if (id === seq.current) setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      if (id === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

/**
 * The child's portfolio. The server computes the authoritative numbers; between
 * refreshes the display re-values holdings with streamed prices so values move
 * with the market (display only — trades are always validated server-side).
 */
export function usePortfolio(path: string | null = '/api/portfolio', live = true) {
  const { data, error, loading, reload } = useApi<{ portfolio: PortfolioSummary }>(path);
  useEffect(() => {
    if (!path) return;
    const t = setInterval(() => void reload(), 20_000);
    return () => clearInterval(t);
  }, [reload, path]);
  useOrderEvents(() => void reload());
  const p = data?.portfolio ?? null;
  const symbols = useMemo(() => (live && p ? p.holdings.map((h) => h.symbol) : []), [p, live]);
  const quotes = useQuotes(symbols);
  const view = useMemo(() => (p ? revalue(p, quotes) : null), [p, quotes]);
  return { portfolio: view, serverPortfolio: p, error, loading, reload };
}

function revalue(p: PortfolioSummary, quotes: Record<string, Quote | undefined>): PortfolioSummary {
  let holdingsValue = 0;
  let dayDelta = 0;
  let latest = p.pricesAsOf ? Date.parse(p.pricesAsOf) : 0;
  const holdings = p.holdings.map((h) => {
    const q = quotes[h.symbol];
    if (!q?.price || !h.price || (h.priceUpdatedAt && Date.parse(q.updatedAt) < Date.parse(h.priceUpdatedAt))) {
      holdingsValue += h.marketValue;
      return h;
    }
    latest = Math.max(latest, Date.parse(q.updatedAt));
    const mv = h.quantity * q.price;
    holdingsValue += mv;
    dayDelta += mv - h.marketValue;
    return { ...h, price: q.price, prevClose: q.prevClose ?? h.prevClose, marketValue: mv, unrealizedPl: mv - h.costBasis,
      unrealizedPlPct: h.costBasis ? ((mv - h.costBasis) / h.costBasis) * 100 : 0, dayPl: h.dayPl + (mv - h.marketValue) };
  });
  const totalValue = p.cash + holdingsValue;
  for (const h of holdings) h.allocationPct = totalValue ? (h.marketValue / totalValue) * 100 : 0;
  const dayPl = p.dayPl + dayDelta;
  const baseline = p.totalValue - p.dayPl;
  return {
    ...p, holdings, holdingsValue, totalValue, totalPl: totalValue - p.startingBalance,
    totalReturnPct: ((totalValue - p.startingBalance) / p.startingBalance) * 100, dayPl, dayPlPct: baseline ? (dayPl / baseline) * 100 : 0,
    pricesAsOf: latest ? new Date(latest).toISOString() : p.pricesAsOf,
  };
}

export function useActivity(event: 'view_portfolio' | 'view_stock' | 'glossary_quiz' | 'view_sector' | null) {
  useEffect(() => {
    if (!event || event === 'view_stock') return; // view_stock is recorded by the stock API itself
    api('/api/activity', { method: 'POST', body: { event } }).catch(() => undefined);
  }, [event]);
}
