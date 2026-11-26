'use client';
import Link from 'next/link';
import { useMemo } from 'react';
import { popularRef, type Quote } from '@stocksprout/shared';
import { AppShell } from '@/components/AppShell';
import { QuoteRow } from '@/components/kid';
import { Card, Empty, ErrorBox, Spinner } from '@/components/ui';
import { del } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useQuotes } from '@/lib/live';

function Watchlist() {
  const list = useApi<{ symbols: string[] }>('/api/watchlist');
  const symbols = list.data?.symbols ?? [];
  const initial = useApi<{ quotes: Quote[] }>(symbols.length ? `/api/stocks/quotes?symbols=${symbols.join(',')}` : null, [symbols.join(',')]);
  const seeds = useMemo(() => initial.data?.quotes, [initial.data]);
  const quotes = useQuotes(symbols, seeds);

  const remove = async (s: string) => {
    await del(`/api/watchlist/${s}`);
    void list.reload();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">My watchlist ⭐</h1>
        <p className="text-muted">Companies you&apos;re researching. Watching is free — take your time before you buy!</p>
      </div>
      {list.error && <ErrorBox error={list.error} onRetry={list.reload} />}
      <Card>
        {!list.data ? <Spinner /> : symbols.length === 0 ? (
          <Empty emoji="👀" title="Nothing here yet">Open any stock in <Link href="/explore/" className="font-bold text-brand">Explore</Link> and tap “Add to watchlist”.</Empty>
        ) : symbols.map((s) => (
          <QuoteRow key={s} symbol={s} name={popularRef(s)?.name ?? s} quote={quotes[s]}
            right={<button aria-label={`Remove ${s}`} className="ml-2 rounded-full p-2 text-muted hover:bg-raised hover:text-down" onClick={() => remove(s)}>✕</button>} />
        ))}
        {initial.error && <ErrorBox error={initial.error} />}
      </Card>
    </div>
  );
}

export default function Page() {
  return <AppShell role="child"><Watchlist /></AppShell>;
}
