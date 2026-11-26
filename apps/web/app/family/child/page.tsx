'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { LESSONS, type ChildProfile, type DailyChallenge, type LedgerEntry, type Order, type PerformancePoint, type PortfolioSummary } from '@stocksprout/shared';
import { AppShell } from '@/components/AppShell';
import { Donut, PerformanceChart } from '@/components/charts';
import { LedgerTable, OrdersTable } from '@/components/history';
import { HoldingRow, PortfolioHero } from '@/components/kid';
import { Card, ErrorBox, Modal, Spinner } from '@/components/ui';
import { del, patch, post } from '@/lib/api';
import { money } from '@/lib/format';
import { useApi, usePortfolio } from '@/lib/hooks';

interface Learning {
  lessons: Array<{ slug: string; quizScore: number | null; completedAt: string }>;
  achievements: Array<{ code: string; title: string; emoji: string; earnedAt: string | null }>;
  challenge: DailyChallenge & { totalCompleted: number };
}

function Controls({ child, onSaved }: { child: ChildProfile; onSaved: () => void }) {
  const [s, setS] = useState({
    maxOrderValue: child.maxOrderValue?.toString() ?? '', dailyTradeLimit: String(child.dailyTradeLimit),
    leaderboardOptIn: child.leaderboardOptIn, tradingEnabled: child.tradingEnabled, startingBalance: String(child.startingBalance),
  });
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => {
    try {
      await patch(`/api/family/children/${child.id}`, {
        maxOrderValue: s.maxOrderValue ? Number(s.maxOrderValue) : null, dailyTradeLimit: Number(s.dailyTradeLimit),
        leaderboardOptIn: s.leaderboardOptIn, tradingEnabled: s.tradingEnabled, startingBalance: Number(s.startingBalance),
      });
      setMsg('Saved ✓');
      onSaved();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Save failed');
    }
  };
  return (
    <div className="space-y-4">
      <div><label className="label" htmlFor="sb">Virtual cash after a reset</label>
        <input id="sb" className="input" inputMode="numeric" value={s.startingBalance} onChange={(e) => setS({ ...s, startingBalance: e.target.value.replace(/\D/g, '') })} /></div>
      <div><label className="label" htmlFor="mo">Max value per order (optional)</label>
        <input id="mo" className="input" inputMode="numeric" placeholder="No limit" value={s.maxOrderValue} onChange={(e) => setS({ ...s, maxOrderValue: e.target.value.replace(/\D/g, '') })} /></div>
      <div><label className="label" htmlFor="dl">Max orders per day</label>
        <input id="dl" className="input" inputMode="numeric" value={s.dailyTradeLimit} onChange={(e) => setS({ ...s, dailyTradeLimit: e.target.value.replace(/\D/g, '') })} /></div>
      <label className="flex items-center gap-3"><input type="checkbox" className="h-4 w-4" checked={s.tradingEnabled} onChange={(e) => setS({ ...s, tradingEnabled: e.target.checked })} /> Trading allowed</label>
      <label className="flex items-center gap-3"><input type="checkbox" className="h-4 w-4" checked={s.leaderboardOptIn} onChange={(e) => setS({ ...s, leaderboardOptIn: e.target.checked })} /> Show nickname on the global leaderboard</label>
      <button className="btn-primary w-full" onClick={save}>Save controls</button>
      {msg && <p className="text-sm font-bold">{msg}</p>}
    </div>
  );
}

function ChildView() {
  const id = useSearchParams().get('id') ?? '';
  const router = useRouter();
  const child = useApi<{ child: ChildProfile }>(id ? `/api/family/children/${id}` : null);
  const pf = useApi<{ portfolio: PortfolioSummary; performance: PerformancePoint[] }>(id ? `/api/family/children/${id}/portfolio` : null);
  const orders = useApi<{ orders: Order[] }>(id ? `/api/family/children/${id}/orders` : null);
  const ledger = useApi<{ ledger: LedgerEntry[] }>(id ? `/api/family/children/${id}/ledger` : null);
  const learning = useApi<Learning>(id ? `/api/family/children/${id}/learning` : null);
  const [tab, setTab] = useState<'orders' | 'ledger'>('orders');
  const [dialog, setDialog] = useState<'reset' | 'password' | 'delete' | null>(null);
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  // live re-valuation of the child's holdings for the parent view
  const live = usePortfolio(id ? `/api/family/children/${id}/portfolio` : null);

  if (child.error) return <ErrorBox error={child.error} />;
  if (!child.data) return <Spinner />;
  const c = child.data.child;
  const p = live.portfolio ?? pf.data?.portfolio;
  const reloadAll = () => { void child.reload(); void pf.reload(); void orders.reload(); void ledger.reload(); void live.reload(); };

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try {
      await fn();
      setDialog(null);
      setMsg(ok);
      reloadAll();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Something went wrong');
    }
  };

  return (
    <div className="space-y-6">
      <Link href="/family/" className="text-sm font-bold text-brand">← My family</Link>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-5xl">{c.avatar}</span>
        <div className="flex-1"><h1 className="h1">{c.displayName}</h1><p className="text-muted">Signs in with family code <b>{c.familyCode}</b> and username <b>{c.username}</b></p></div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost" onClick={() => setDialog('password')}>Reset password</button>
          <button className="btn-ghost" onClick={() => setDialog('reset')}>Reset account</button>
        </div>
      </div>
      {msg && <p className="rounded-xl bg-raised p-3 font-bold">{msg}</p>}
      {p ? <PortfolioHero p={p} title={`${c.displayName}'s portfolio`} /> : <Spinner />}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <h2 className="h2 mb-2">Holdings</h2>
            {p?.holdings.length === 0 && <p className="text-muted">No stocks yet.</p>}
            {p?.holdings.map((h) => <HoldingRow key={h.symbol} h={h} />)}
            {p && p.holdings.length > 0 && <div className="mt-4"><Donut slices={[...p.holdings.map((h) => ({ label: h.symbol, value: h.marketValue })), { label: 'Cash', value: p.cash }]} /></div>}
          </Card>
          {pf.data && pf.data.performance.length > 1 && <Card><h2 className="h2 mb-2">Performance</h2><PerformanceChart points={pf.data.performance} start={pf.data.portfolio.startingBalance} /></Card>}
          <Card>
            <div className="mb-3 flex gap-1 rounded-full bg-raised p-1 sm:w-fit">
              <button className={`rounded-full px-4 py-1.5 font-bold ${tab === 'orders' ? 'bg-surface shadow-card' : 'text-muted'}`} onClick={() => setTab('orders')}>Trading history</button>
              <button className={`rounded-full px-4 py-1.5 font-bold ${tab === 'ledger' ? 'bg-surface shadow-card' : 'text-muted'}`} onClick={() => setTab('ledger')}>Transactions</button>
            </div>
            {tab === 'orders' ? (orders.data ? <OrdersTable orders={orders.data.orders} /> : <Spinner />) : (ledger.data ? <LedgerTable ledger={ledger.data.ledger} /> : <Spinner />)}
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <h2 className="h2 mb-3">Learning progress</h2>
            {learning.data ? (
              <>
                <p className="mb-2 text-sm">{learning.data.lessons.length} of {LESSONS.length} lessons · {learning.data.challenge.totalCompleted} daily challenges</p>
                <ul className="space-y-1 text-sm">
                  {LESSONS.map((l) => {
                    const done = learning.data!.lessons.find((x) => x.slug === l.slug);
                    return <li key={l.slug} className="flex justify-between"><span>{done ? '✅' : '⬜️'} {l.title}</span>{done?.quizScore !== null && done && <span className="text-muted">{done.quizScore}%</span>}</li>;
                  })}
                </ul>
                <p className="mb-1 mt-4 font-bold">Badges</p>
                <div className="flex flex-wrap gap-1.5">
                  {learning.data.achievements.filter((a) => a.earnedAt).map((a) => <span key={a.code} className="chip bg-accent/15">{a.emoji} {a.title}</span>)}
                  {!learning.data.achievements.some((a) => a.earnedAt) && <span className="text-sm text-muted">None yet</span>}
                </div>
              </>
            ) : <Spinner />}
          </Card>
          <Card>
            <h2 className="h2 mb-3">Controls</h2>
            <Controls key={`${c.id}-${c.dailyTradeLimit}-${c.maxOrderValue}-${c.tradingEnabled}-${c.leaderboardOptIn}`} child={c} onSaved={() => void child.reload()} />
          </Card>
          <Card>
            <h2 className="h2 mb-2">Privacy</h2>
            <p className="mb-3 text-sm text-muted">Permanently delete this profile and all of its data (trades, lessons, badges).</p>
            <button className="btn w-full border border-down text-down hover:bg-down/10" onClick={() => setDialog('delete')}>Delete profile</button>
          </Card>
        </div>
      </div>

      <Modal open={dialog === 'reset'} onClose={() => setDialog(null)} title="Reset account?">
        <p className="mb-4">This sells nothing — it clears all holdings and open orders and sets cash back to <b>{money(c.startingBalance)}</b>. History stays in the ledger.</p>
        <div className="flex gap-2"><button className="btn-ghost flex-1" onClick={() => setDialog(null)}>Cancel</button>
          <button className="btn-primary flex-1" onClick={() => act(() => post(`/api/family/children/${c.id}/reset`), 'Account reset ✓')}>Reset</button></div>
      </Modal>
      <Modal open={dialog === 'password'} onClose={() => setDialog(null)} title="New password">
        <input className="input mb-2" type="text" minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} placeholder="At least 8 characters, incl. a number" />
        <button className="btn-primary w-full" disabled={pw.length < 8} onClick={() => act(() => post(`/api/family/children/${c.id}/password`, { password: pw }), 'Password changed ✓')}>Set password</button>
      </Modal>
      <Modal open={dialog === 'delete'} onClose={() => setDialog(null)} title="Delete this profile?">
        <p className="mb-4">This permanently deletes <b>{c.displayName}</b> and all their data. This cannot be undone.</p>
        <div className="flex gap-2"><button className="btn-ghost flex-1" onClick={() => setDialog(null)}>Cancel</button>
          <button className="btn-sell flex-1" onClick={() => act(async () => { await del(`/api/family/children/${c.id}`); router.replace('/family/'); }, 'Deleted')}>Delete forever</button></div>
      </Modal>
    </div>
  );
}

export default function Page() {
  return <AppShell role="parent"><Suspense><ChildView /></Suspense></AppShell>;
}
