'use client';
import { useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { Card, FeedBadge } from '@/components/ui';
import { patch } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { dateTime } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useFeed } from '@/lib/live';
import { useTheme, type ThemePref } from '@/lib/theme';
import { AVATARS } from '@/lib/constants';


function Settings() {
  const { user, refresh, logout } = useAuth();
  const [theme, setTheme] = useTheme();
  const [name, setName] = useState(user?.displayName ?? '');
  const [saved, setSaved] = useState(false);
  const { feed } = useFeed();
  const badges = useApi<{ achievements: Array<{ code: string; title: string; description: string; emoji: string; earnedAt: string | null }> }>(user?.role === 'child' ? '/api/achievements' : null);

  const save = async (body: Record<string, string>) => {
    await patch('/api/auth/me', body);
    await refresh();
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div className="space-y-6">
      <h1 className="h1">Account settings ⚙️</h1>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="h2 mb-3">Profile</h2>
          <label className="label" htmlFor="dn">Nickname</label>
          <div className="flex gap-2">
            <input id="dn" className="input" maxLength={user?.role === 'child' ? 24 : 40} value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn-primary" onClick={() => save({ displayName: name })} disabled={!name.trim()}>Save</button>
          </div>
          {user?.role === 'child' && <p className="mt-1 text-xs text-muted">Use a nickname — not your full real name.</p>}
          <p className="label mt-4">Avatar</p>
          <div className="flex flex-wrap gap-2">
            {AVATARS.map((a) => (
              <button key={a} onClick={() => save({ avatar: a })} aria-label={`Avatar ${a}`} aria-pressed={user?.avatar === a}
                className={`h-11 w-11 rounded-xl text-2xl ${user?.avatar === a ? 'bg-brand/20 ring-2 ring-brand' : 'bg-raised hover:bg-line'}`}>{a}</button>
            ))}
          </div>
          {saved && <p className="mt-2 text-sm font-bold text-up">Saved!</p>}
          <dl className="mt-4 space-y-1 text-sm">
            <div><dt className="inline font-bold text-muted">Username: </dt><dd className="inline">{user?.username}</dd></div>
            <div><dt className="inline font-bold text-muted">Family code: </dt><dd className="inline font-bold">{user?.familyCode}</dd></div>
          </dl>
          {user?.role === 'child' && <p className="mt-2 text-xs text-muted">Forgot your password? Ask your parent to reset it.</p>}
        </Card>
        <Card>
          <h2 className="h2 mb-3">Appearance</h2>
          <div className="flex gap-1 rounded-full bg-raised p-1">
            {(['light', 'dark', 'system'] as ThemePref[]).map((t) => (
              <button key={t} onClick={() => setTheme(t)} aria-pressed={theme === t}
                className={`flex-1 rounded-full py-2 font-bold capitalize ${theme === t ? 'bg-surface shadow-card' : 'text-muted'}`}>
                {t === 'light' ? '☀️ Light' : t === 'dark' ? '🌙 Dark' : '💻 Auto'}
              </button>
            ))}
          </div>
          <h2 className="h2 mb-2 mt-6">Market data</h2>
          <FeedBadge />
          {feed && (
            <div className="mt-2 space-y-1 text-sm text-muted">
              <p>{feed.detail}</p>
              <p>Provider: <b>{feed.provider}</b> · Verified: {feed.verified ? `yes (${dateTime(feed.verifiedAt)})` : 'no'}</p>
              {feed.error && <p className="text-down">{feed.error}</p>}
            </div>
          )}
          <button onClick={logout} className="btn-ghost mt-6 w-full">Sign out</button>
        </Card>
      </div>

      {badges.data && (
        <Card>
          <h2 className="h2 mb-3" id="badges">Badges</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {badges.data.achievements.map((a) => (
              <div key={a.code} className={`flex gap-3 rounded-xl border p-3 ${a.earnedAt ? 'border-accent/50 bg-accent/10' : 'border-line opacity-60'}`}>
                <span className={`text-3xl ${a.earnedAt ? '' : 'grayscale'}`}>{a.emoji}</span>
                <div><p className="font-extrabold">{a.title}</p><p className="text-sm text-muted">{a.description}</p>
                  {a.earnedAt && <p className="text-xs font-bold text-up">Earned {new Date(a.earnedAt).toLocaleDateString()}</p>}</div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

export default function Page() {
  return <AppShell><Settings /></AppShell>;
}
