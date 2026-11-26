'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiError, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';

function LoginForm() {
  const params = useSearchParams();
  const [kind, setKind] = useState<'child' | 'parent'>(params.get('kid') === '1' ? 'child' : params.get('parent') ? 'parent' : 'child');
  const [email, setEmail] = useState('');
  const [familyCode, setFamilyCode] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { setUser } = useAuth();
  const router = useRouter();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = kind === 'parent' ? { kind, email, password } : { kind, familyCode, username, password };
      const r = await post('/api/auth/login', body);
      setUser(r.user);
      const next = params.get('next');
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : r.user.role === 'parent' ? '/family/' : '/dashboard/');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFIRM_REQUIRED') {
        router.push(`/signup/?confirm=${encodeURIComponent(email)}`);
        return;
      }
      setError(err instanceof Error ? err.message : 'Could not sign in');
    } finally {
      setBusy(false);
    }
  };

  const tab = (k: typeof kind, label: string) => (
    <button type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
      className={`flex-1 rounded-full py-2 font-extrabold ${kind === k ? 'bg-brand text-brand-ink' : 'text-muted'}`}>{label}</button>
  );

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
      <Link href="/" className="mb-6 flex items-center gap-2 text-xl font-extrabold"><span className="text-2xl">🌱</span>StockSprout</Link>
      <div className="card p-6">
        <h1 className="h1 mb-4">Welcome back!</h1>
        <div className="mb-5 flex gap-1 rounded-full bg-raised p-1">{tab('child', "I'm a kid")}{tab('parent', "I'm a parent")}</div>
        <form onSubmit={submit} className="space-y-4">
          {kind === 'parent' ? (
            <div><label className="label" htmlFor="email">Email</label>
              <input id="email" type="email" autoComplete="email" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          ) : (
            <>
              <div><label className="label" htmlFor="fc">Family code</label>
                <input id="fc" required className="input uppercase" placeholder="e.g. OTTER482" value={familyCode} onChange={(e) => setFamilyCode(e.target.value)} />
                <p className="mt-1 text-xs text-muted">Ask your parent — it&apos;s on their Family page.</p></div>
              <div><label className="label" htmlFor="un">Username</label>
                <input id="un" required autoComplete="username" className="input" value={username} onChange={(e) => setUsername(e.target.value)} /></div>
            </>
          )}
          <div><label className="label" htmlFor="pw">Password</label>
            <input id="pw" type="password" required autoComplete="current-password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          {error && <p className="rounded-xl bg-down/10 p-3 text-sm font-bold text-down" role="alert">{error}</p>}
          <button className="btn-primary w-full text-lg" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        {kind === 'parent' && <p className="mt-4 text-center text-sm text-muted">New here? <Link href="/signup/" className="font-bold text-brand">Create a family account</Link></p>}
        {kind === 'child' && <p className="mt-4 text-center text-sm text-muted">Kids can&apos;t sign up on their own — a parent creates your profile. 🙂</p>}
      </div>
    </main>
  );
}

export default function LoginPage() {
  return <Suspense><LoginForm /></Suspense>;
}
