'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import { LiveProvider, useFeed } from '@/lib/live';
import { FeedBadge, MarketPill, Spinner } from './ui';

const KID_NAV = [
  { href: '/dashboard/', label: 'Dashboard', icon: '🏠' },
  { href: '/explore/', label: 'Explore Stocks', short: 'Explore', icon: '🔭' },
  { href: '/portfolio/', label: 'My Portfolio', short: 'Portfolio', icon: '💼' },
  { href: '/watchlist/', label: 'Watchlist', icon: '⭐' },
  { href: '/leaderboard/', label: 'Leaderboard', short: 'Ranks', icon: '🏆' },
  { href: '/learn/', label: 'Learn', icon: '📚' },
  { href: '/settings/', label: 'Account Settings', short: 'Settings', icon: '⚙️' },
];

const PARENT_NAV = [
  { href: '/family/', label: 'My Family', short: 'Family', icon: '👨‍👩‍👧' },
  { href: '/explore/', label: 'Explore Stocks', short: 'Explore', icon: '🔭' },
  { href: '/leaderboard/', label: 'Leaderboard', short: 'Ranks', icon: '🏆' },
  { href: '/learn/', label: 'Learn', icon: '📚' },
  { href: '/settings/', label: 'Account Settings', short: 'Settings', icon: '⚙️' },
];

function TopBar() {
  const { market } = useFeed();
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <MarketPill market={market} />
      <FeedBadge />
    </div>
  );
}

export function AppShell({ children, role }: { children: ReactNode; role?: 'parent' | 'child' }) {
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const path = usePathname();

  useEffect(() => {
    if (loading) return;
    if (!user) router.replace(`/login/?next=${encodeURIComponent(path)}`);
    else if (role && user.role !== role) router.replace(user.role === 'parent' ? '/family/' : '/dashboard/');
  }, [loading, user, role, router, path]);

  if (loading || !user || (role && user.role !== role)) return <Spinner />;
  const nav = user.role === 'parent' ? PARENT_NAV : KID_NAV;
  const active = (href: string) => path === href || (href !== '/' && path.startsWith(href));

  return (
    <LiveProvider>
      <div className="min-h-screen lg:flex">
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-line bg-surface p-4 lg:flex">
          <Link href={nav[0]!.href} className="mb-6 flex items-center gap-2 px-2 text-xl font-extrabold">
            <span className="text-2xl">🌱</span> StockSprout
          </Link>
          <nav className="flex flex-1 flex-col gap-1" aria-label="Main">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} aria-current={active(n.href) ? 'page' : undefined}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 font-bold transition ${active(n.href) ? 'bg-brand text-brand-ink' : 'text-ink hover:bg-raised'}`}>
                <span aria-hidden>{n.icon}</span>{n.label}
              </Link>
            ))}
          </nav>
          <div className="mt-4 rounded-xl bg-raised p-3">
            <p className="flex items-center gap-2 font-bold"><span className="text-2xl">{user.avatar}</span>{user.displayName}</p>
            <p className="text-xs text-muted">{user.role === 'parent' ? 'Parent' : 'Kid investor'} · Family code <b>{user.familyCode}</b></p>
            <button onClick={logout} className="mt-2 text-sm font-bold text-brand hover:underline">Sign out</button>
          </div>
        </aside>

        <div className="min-w-0 flex-1 pb-24 lg:pb-8">
          <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
              <Link href={nav[0]!.href} className="flex items-center gap-2 font-extrabold lg:hidden"><span className="text-xl">🌱</span>StockSprout</Link>
              <div className="flex items-center gap-2">
                <TopBar />
                <Link href="/settings/" aria-label="Account settings" className="rounded-full p-1.5 text-xl hover:bg-raised lg:hidden">⚙️</Link>
              </div>
            </div>
          </header>
          <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
          <p className="mx-auto max-w-6xl px-4 pb-6 text-xs text-muted">
            StockSprout is an educational simulation. All money is virtual — no real money is used and no real orders are ever placed.
          </p>
        </div>

        <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-surface/95 backdrop-blur lg:hidden" aria-label="Main">
          {nav.filter((n) => n.href !== '/settings/' || user.role === 'parent').slice(0, 6).map((n) => (
            <Link key={n.href} href={n.href} aria-current={active(n.href) ? 'page' : undefined}
              className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-bold ${active(n.href) ? 'text-brand' : 'text-muted'}`}>
              <span className="text-xl" aria-hidden>{n.icon}</span>{n.short ?? n.label}
            </Link>
          ))}
        </nav>
      </div>
    </LiveProvider>
  );
}
