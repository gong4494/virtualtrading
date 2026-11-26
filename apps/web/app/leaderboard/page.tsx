'use client';
import { useState } from 'react';
import type { LeaderboardRow } from '@stocksprout/shared';
import { AppShell } from '@/components/AppShell';
import { Card, Empty, ErrorBox, Spinner } from '@/components/ui';
import { money, pct, tone } from '@/lib/format';
import { useApi } from '@/lib/hooks';

const MEDAL = ['🥇', '🥈', '🥉'];

function Leaderboard() {
  const [scope, setScope] = useState<'family' | 'global'>('family');
  const [period, setPeriod] = useState<'all' | 'week'>('week');
  const { data, error, reload } = useApi<{ rows: LeaderboardRow[] }>(`/api/leaderboard?scope=${scope}&period=${period}`);
  const seg = (on: boolean) => `rounded-full px-4 py-1.5 font-bold ${on ? 'bg-surface shadow-card' : 'text-muted'}`;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">Leaderboard 🏆</h1>
        <p className="text-muted">Ranked by return (%), so everyone competes fairly. Ties go to the more diversified portfolio.</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="flex gap-1 rounded-full bg-raised p-1">
          <button className={seg(scope === 'family')} onClick={() => setScope('family')}>My family</button>
          <button className={seg(scope === 'global')} onClick={() => setScope('global')}>Everyone</button>
        </div>
        <div className="flex gap-1 rounded-full bg-raised p-1">
          <button className={seg(period === 'week')} onClick={() => setPeriod('week')}>This week</button>
          <button className={seg(period === 'all')} onClick={() => setPeriod('all')}>All time</button>
        </div>
      </div>
      {period === 'week' && <p className="rounded-xl bg-accent/15 p-3 text-sm">🗓️ <b>Weekly competition:</b> returns since the close of last week. Resets every Monday.</p>}
      {error && <ErrorBox error={error} onRetry={reload} />}
      <Card>
        {!data ? <Spinner /> : data.rows.length === 0 ? (
          <Empty emoji="🏁" title="No one here yet">{scope === 'global' ? 'Only kids whose parents turn on the global leaderboard appear here.' : 'Add kid profiles to start a family competition.'}</Empty>
        ) : (
          <ol className="space-y-1">
            {data.rows.map((r) => (
              <li key={r.userId} className={`flex items-center gap-3 rounded-xl p-3 ${r.isMe ? 'bg-brand/10 ring-2 ring-brand/30' : ''}`}>
                <span className="w-8 text-center text-xl font-extrabold">{MEDAL[r.rank - 1] ?? r.rank}</span>
                <span className="text-2xl">{r.avatar}</span>
                <span className="min-w-0 flex-1 truncate font-extrabold">{r.displayName}{r.isMe && ' (you)'}</span>
                <span className="hidden text-sm text-muted sm:block">{r.holdings} stocks</span>
                {scope === 'family' && <span className="tabular hidden w-32 text-right text-sm text-muted sm:block">{money(r.totalValue)}</span>}
                <span className={`tabular w-20 text-right font-extrabold ${tone(r.returnPct)}`}>{pct(r.returnPct)}</span>
              </li>
            ))}
          </ol>
        )}
      </Card>
      <p className="text-xs text-muted">Remember: the best investors think long-term. Taking big risks to top the chart can backfire!</p>
    </div>
  );
}

export default function Page() {
  return <AppShell><Leaderboard /></AppShell>;
}
