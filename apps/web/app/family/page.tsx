'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { ChildProfile } from '@stocksprout/shared';
import { AppShell } from '@/components/AppShell';
import { Card, Empty, ErrorBox, Modal, Spinner } from '@/components/ui';
import { post } from '@/lib/api';
import { money, pct, tone } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { AVATARS } from '@/lib/constants';

type Kid = ChildProfile & { totalValue: number; totalPl: number; returnPct: number; holdings: number; lessonsCompleted: number; badges: number };
interface FamilyResp { family: { id: string; name: string; familyCode: string }; children: Kid[] }

function AddChild({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState({ displayName: '', username: '', password: '', avatar: '🦊', startingBalance: '100000', consent: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form, v: string | boolean) => setForm({ ...form, [k]: v });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/api/family/children', { ...form, startingBalance: Number(form.startingBalance), username: form.username.toLowerCase() });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create profile');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <div><label className="label" htmlFor="cn">Nickname</label>
        <input id="cn" required maxLength={24} className="input" placeholder="e.g. Sam" value={form.displayName} onChange={(e) => set('displayName', e.target.value)} />
        <p className="mt-1 text-xs text-muted">Shown on leaderboards. We recommend a nickname, not a full name.</p></div>
      <div><label className="label" htmlFor="cu">Username (for signing in)</label>
        <input id="cu" required pattern="[a-zA-Z0-9_]{3,20}" className="input" placeholder="sam_invests" value={form.username} onChange={(e) => set('username', e.target.value)} /></div>
      <div><label className="label" htmlFor="cp">Password</label>
        <input id="cp" required minLength={8} type="text" autoComplete="off" className="input" value={form.password} onChange={(e) => set('password', e.target.value)} />
        <p className="mt-1 text-xs text-muted">At least 8 characters, including a number. Share it with your child.</p></div>
      <div><p className="label">Avatar</p>
        <div className="flex flex-wrap gap-1.5">{AVATARS.map((a) => (
          <button type="button" key={a} onClick={() => set('avatar', a)} className={`h-10 w-10 rounded-lg text-xl ${form.avatar === a ? 'bg-brand/20 ring-2 ring-brand' : 'bg-raised'}`}>{a}</button>
        ))}</div></div>
      <div><label className="label" htmlFor="sb">Starting virtual cash</label>
        <select id="sb" className="input" value={form.startingBalance} onChange={(e) => set('startingBalance', e.target.value)}>
          {['10000', '25000', '50000', '100000', '250000', '1000000'].map((v) => <option key={v} value={v}>{money(Number(v), { whole: true })}{v === '100000' ? ' (recommended)' : ''}</option>)}
        </select></div>
      <label className="flex gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4" checked={form.consent} onChange={(e) => set('consent', e.target.checked)} />
        <span>As this child&apos;s parent or guardian, I consent to creating this profile and to the limited data described in the <Link href="/privacy/" target="_blank" className="font-bold text-brand">children&apos;s privacy notice</Link>.</span></label>
      {error && <p className="rounded-xl bg-down/10 p-3 text-sm font-bold text-down" role="alert">{error}</p>}
      <button className="btn-primary w-full" disabled={busy || !form.consent}>{busy ? 'Creating…' : 'Create kid profile'}</button>
    </form>
  );
}

function Family() {
  const welcome = useSearchParams().get('welcome');
  const { data, error, reload } = useApi<FamilyResp>('/api/family');
  const [adding, setAdding] = useState(false);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Spinner />;

  return (
    <div className="space-y-6">
      {welcome && data.children.length === 0 && (
        <div className="rounded-xl2 bg-up/10 p-5"><p className="text-lg font-extrabold">🎉 Welcome to StockSprout!</p><p>Next step: create a profile for each of your kids. Each one gets their own login and virtual cash.</p></div>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="h1">{data.family.name} 👨‍👩‍👧</h1>
          <p className="text-muted">Family code: <b className="tabular text-lg text-ink" data-testid="family-code">{data.family.familyCode}</b> — kids use this code plus their username to sign in.</p>
        </div>
        <button className="btn-primary" onClick={() => setAdding(true)}>+ Add a kid</button>
      </div>

      {data.children.length === 0 ? (
        <Card><Empty emoji="🧒" title="No kid profiles yet">Create a profile so your child can start investing with {money(100000, { whole: true })} of virtual cash.</Empty></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {data.children.map((k) => (
            <Link key={k.id} href={`/family/child/?id=${k.id}`} className="card p-5 transition hover:-translate-y-0.5">
              <div className="flex items-center gap-3">
                <span className="text-4xl">{k.avatar}</span>
                <div className="min-w-0 flex-1"><p className="text-lg font-extrabold">{k.displayName}</p><p className="text-sm text-muted">@{k.username}{!k.tradingEnabled && ' · trading paused'}</p></div>
                <div className="text-right"><p className="tabular font-extrabold">{money(k.totalValue)}</p><p className={`tabular text-sm font-bold ${tone(k.totalPl)}`}>{money(k.totalPl, { sign: true })} ({pct(k.returnPct)})</p></div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2 text-sm">
                <span className="chip bg-raised">💼 {k.holdings} stocks</span>
                <span className="chip bg-raised">📚 {k.lessonsCompleted} lessons</span>
                <span className="chip bg-raised">🏅 {k.badges} badges</span>
              </div>
            </Link>
          ))}
        </div>
      )}

      <Card>
        <h2 className="h2 mb-2">Parent tips</h2>
        <ul className="ml-5 list-disc space-y-1 text-sm text-muted">
          <li>Prices are real market prices; money is virtual. Nothing your kids do can cost real money.</li>
          <li>Open a child&apos;s card to see holdings, every order and transaction, learning progress, and to set limits or reset the account.</li>
          <li>The global leaderboard is off by default. When enabled, only your child&apos;s nickname and avatar are shown.</li>
        </ul>
      </Card>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add a kid profile">
        <AddChild onDone={() => { setAdding(false); void reload(); }} />
      </Modal>
    </div>
  );
}

export default function Page() {
  return <AppShell role="parent"><Suspense><Family /></Suspense></AppShell>;
}
