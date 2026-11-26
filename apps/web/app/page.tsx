'use client';
import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';

const FEATURES = [
  { e: '📈', t: 'Real stock prices', d: 'Prices come from a licensed US market data provider — the same prices grown-ups see. We always show if data is real-time or delayed.' },
  { e: '💵', t: '$100,000 virtual cash', d: 'Practice buying and selling Apple, NVIDIA, Disney and thousands more — with pretend money only.' },
  { e: '👨‍👩‍👧', t: 'Built for families', d: 'Parents create kid profiles, set limits, and follow progress. Kids never need an email address.' },
  { e: '🎓', t: 'Learn as you go', d: 'Bite-size lessons on risk, diversification, dividends and compound growth, plus badges for smart habits.' },
];

export default function Landing() {
  const { user } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (user) router.replace(user.role === 'parent' ? '/family/' : '/dashboard/');
  }, [user, router]);

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5">
        <span className="flex items-center gap-2 text-xl font-extrabold"><span className="text-2xl">🌱</span>StockSprout</span>
        <nav className="flex gap-2">
          <Link href="/login/" className="btn-ghost">Sign in</Link>
          <Link href="/signup/" className="btn-primary hidden sm:inline-flex">Parents: get started</Link>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4">
        <section className="grid items-center gap-10 py-10 md:grid-cols-2 md:py-16">
          <div>
            <p className="chip mb-4 bg-brand/10 text-brand">For young investors ages 9–14</p>
            <h1 className="text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
              Learn to invest with <span className="text-brand">real</span> stock prices and <span className="text-up">pretend</span> money.
            </h1>
            <p className="mt-4 text-lg text-muted">
              StockSprout is a safe practice stock market. Kids get $100,000 in virtual cash, buy real companies at real market prices, and watch their portfolio grow — without risking a single real dollar.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/signup/" className="btn-primary text-lg">Create a family account</Link>
              <Link href="/login/?kid=1" className="btn-ghost text-lg">I&apos;m a kid — sign in</Link>
            </div>
          </div>
          <div className="card relative overflow-hidden p-6">
            <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-brand/10" />
            <p className="text-sm font-bold text-muted">Example portfolio</p>
            <p className="tabular text-4xl font-extrabold">$104,218.55</p>
            <p className="tabular font-bold text-up">▲ $4,218.55 (+4.22%) all time</p>
            <ul className="mt-6 space-y-3">
              {[['🍎', 'Apple', '10 shares'], ['🎮', 'NVIDIA', '20 shares'], ['🏰', 'Disney', '8 shares'], ['🏦', 'JPMorgan', '4.5 shares']].map(([e, n, s]) => (
                <li key={n} className="flex items-center gap-3 rounded-xl bg-raised p-3">
                  <span className="text-2xl">{e}</span><b>{n}</b><span className="ml-auto text-sm text-muted">{s}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-muted">Illustration only. In the app, every number is calculated from live market prices.</p>
          </div>
        </section>
        <section className="grid gap-4 pb-16 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <div key={f.t} className="card p-5">
              <div className="mb-2 text-3xl">{f.e}</div>
              <h2 className="h2">{f.t}</h2>
              <p className="mt-1 text-sm text-muted">{f.d}</p>
            </div>
          ))}
        </section>
      </main>
      <footer className="border-t border-line py-6 text-center text-xs text-muted">
        <p>StockSprout is an educational simulation. No real money is used and no real orders are placed. Not investment advice.</p>
        <p className="mt-1"><Link href="/privacy/" className="underline">Privacy &amp; children&apos;s privacy notice</Link> · <Link href="/terms/" className="underline">Terms</Link></p>
      </footer>
    </div>
  );
}
