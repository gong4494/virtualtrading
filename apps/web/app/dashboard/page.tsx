'use client';
import Link from 'next/link';
import { useMemo } from 'react';
import type { DailyChallenge, PerformancePoint, Quote } from '@stocksprout/shared';
import { AppShell } from '@/components/AppShell';
import { PerformanceChart } from '@/components/charts';
import { ChallengeCard, HoldingRow, PortfolioHero, QuoteRow } from '@/components/kid';
import { Card, Empty, ErrorBox, Spinner } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { money } from '@/lib/format';
import { useApi, usePortfolio } from '@/lib/hooks';
import { useQuotes } from '@/lib/live';

interface Popular { stocks: Array<{ symbol: string; name: string; quote: Quote | null }> }

function Dashboard() {
  const { user } = useAuth();
  const { portfolio, error, reload } = usePortfolio();
  const perf = useApi<{ points: PerformancePoint[] }>('/api/portfolio/performance');
  const challenge = useApi<{ challenge: DailyChallenge & { totalCompleted: number } }>('/api/challenges/today');
  const badges = useApi<{ achievements: Array<{ code: string; title: string; emoji: string; earnedAt: string | null }> }>('/api/achievements');
  const popular = useApi<Popular>('/api/stocks/popular');
  const seeds = useMemo(() => popular.data?.stocks.map((s) => s.quote), [popular.data]);
  const live = useQuotes(popular.data?.stocks.map((s) => s.symbol) ?? [], seeds);
  const movers = useMemo(() => [...(popular.data?.stocks ?? [])]
    .map((s) => ({ ...s, quote: live[s.symbol] ?? s.quote }))
    .sort((a, b) => Math.abs(b.quote?.changePct ?? 0) - Math.abs(a.quote?.changePct ?? 0)).slice(0, 5), [popular.data, live]);
  const earned = badges.data?.achievements.filter((a) => a.earnedAt) ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">Hi {user?.displayName}! {user?.avatar}</h1>
        <p className="text-muted">Here&apos;s how your investments are doing.</p>
      </div>
      {error && <ErrorBox error={error} onRetry={reload} />}
      {!portfolio ? !error && <Spinner /> : <PortfolioHero p={portfolio} />}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {challenge.data && <ChallengeCard c={challenge.data.challenge} />}
          <Card>
            <div className="mb-2 flex items-center justify-between"><h2 className="h2">My stocks</h2><Link href="/portfolio/" className="text-sm font-bold text-brand">See all</Link></div>
            {portfolio && portfolio.holdings.length === 0 && (
              <Empty emoji="🌱" title="Plant your first seed">
                You have {money(portfolio.cash)} of virtual cash. <Link href="/explore/" className="font-bold text-brand">Explore stocks</Link> to make your first investment!
              </Empty>
            )}
            {portfolio?.holdings.slice(0, 5).map((h) => <HoldingRow key={h.symbol} h={h} />)}
          </Card>
          {perf.data && portfolio && perf.data.points.length > 1 && (
            <Card>
              <h2 className="h2 mb-2">My portfolio over time</h2>
              <PerformanceChart points={perf.data.points} start={portfolio.startingBalance} />
            </Card>
          )}
        </div>
        <div className="space-y-6">
          <Card>
            <h2 className="h2 mb-1">Biggest movers today</h2>
            <p className="mb-2 text-xs text-muted">Popular companies moving the most</p>
            {popular.error && <ErrorBox error={popular.error} onRetry={popular.reload} />}
            {!popular.data && !popular.error && <Spinner />}
            {movers.map((s) => <QuoteRow key={s.symbol} symbol={s.symbol} name={s.name} quote={s.quote} />)}
          </Card>
          <Card>
            <div className="mb-2 flex items-center justify-between"><h2 className="h2">My badges</h2><Link href="/settings/#badges" className="text-sm font-bold text-brand">All</Link></div>
            {earned.length === 0 ? <p className="text-sm text-muted">Earn badges by learning, researching and building a diversified portfolio.</p> : (
              <div className="flex flex-wrap gap-2">{earned.map((b) => <span key={b.code} className="chip bg-raised text-sm" title={b.title}>{b.emoji} {b.title}</span>)}</div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function Page() {
  return <AppShell role="child"><Dashboard /></AppShell>;
}
