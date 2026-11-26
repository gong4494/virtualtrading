'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { post } from '@/lib/api';
import { useAuth } from '@/lib/auth';

function SignupForm() {
  const params = useSearchParams();
  const [step, setStep] = useState<'form' | 'confirm'>(params.get('confirm') ? 'confirm' : 'form');
  const [email, setEmail] = useState(params.get('confirm') ?? '');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [isParent, setIsParent] = useState(false);
  const [agrees, setAgrees] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { setUser } = useAuth();
  const router = useRouter();

  const register = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await post('/api/auth/register', { email, password, displayName, consent: { isParentOrGuardian: isParent, agreesToTerms: agrees } });
      if (r.needsConfirmation) setStep('confirm');
      else {
        setUser(r.user);
        router.replace('/family/?welcome=1');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-up failed');
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/api/auth/confirm', { email, code });
      if (password) {
        const r = await post('/api/auth/login', { kind: 'parent', email, password });
        setUser(r.user);
        router.replace('/family/?welcome=1');
      } else router.replace('/login/?parent=1');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Confirmation failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
      <Link href="/" className="mb-6 flex items-center gap-2 text-xl font-extrabold"><span className="text-2xl">🌱</span>StockSprout</Link>
      <div className="card p-6">
        {step === 'form' ? (
          <>
            <h1 className="h1">Create your family account</h1>
            <p className="mb-5 mt-1 text-sm text-muted">For parents and guardians. You&apos;ll add your kids&apos; profiles next — kids don&apos;t need an email.</p>
            <form onSubmit={register} className="space-y-4">
              <div><label className="label" htmlFor="name">Your first name</label>
                <input id="name" required maxLength={40} className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></div>
              <div><label className="label" htmlFor="email">Email</label>
                <input id="email" type="email" required autoComplete="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
              <div><label className="label" htmlFor="pw">Password</label>
                <input id="pw" type="password" required minLength={10} autoComplete="new-password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
                <p className="mt-1 text-xs text-muted">At least 10 characters, including letters and a number.</p></div>
              <label className="flex gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 accent-[rgb(var(--brand))]" checked={isParent} onChange={(e) => setIsParent(e.target.checked)} />
                <span>I am a parent or legal guardian and I am 18 or older.</span></label>
              <label className="flex gap-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 accent-[rgb(var(--brand))]" checked={agrees} onChange={(e) => setAgrees(e.target.checked)} />
                <span>I agree to the <Link href="/terms/" className="font-bold text-brand" target="_blank">Terms</Link> and <Link href="/privacy/" className="font-bold text-brand" target="_blank">Privacy Policy</Link>, including the children&apos;s privacy notice.</span></label>
              {error && <p className="rounded-xl bg-down/10 p-3 text-sm font-bold text-down" role="alert">{error}</p>}
              <button className="btn-primary w-full text-lg" disabled={busy || !isParent || !agrees}>{busy ? 'Creating…' : 'Create account'}</button>
            </form>
          </>
        ) : (
          <>
            <h1 className="h1">Check your email 📬</h1>
            <p className="mb-5 mt-1 text-sm text-muted">We sent a confirmation code to <b>{email}</b>. Enter it below to verify you own this address.</p>
            <form onSubmit={confirm} className="space-y-4">
              {!email && <input type="email" className="input" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />}
              <input inputMode="numeric" required className="input tabular text-center text-2xl tracking-[0.4em]" maxLength={10} value={code} onChange={(e) => setCode(e.target.value.trim())} aria-label="Confirmation code" />
              {error && <p className="rounded-xl bg-down/10 p-3 text-sm font-bold text-down" role="alert">{error}</p>}
              {info && <p className="text-sm text-up">{info}</p>}
              <button className="btn-primary w-full" disabled={busy}>{busy ? 'Checking…' : 'Confirm email'}</button>
              <button type="button" className="w-full text-sm font-bold text-brand" onClick={() => post('/api/auth/resend', { email }).then(() => setInfo('A new code is on its way.'))}>Send a new code</button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}

export default function SignupPage() {
  return <Suspense><SignupForm /></Suspense>;
}
