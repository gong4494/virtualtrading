'use client';
import Link from 'next/link';
import { LESSONS } from '@stocksprout/shared';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/lib/auth';
import { useApi } from '@/lib/hooks';

function Learn() {
  const { user } = useAuth();
  const progress = useApi<{ progress: Array<{ slug: string; quizScore: number | null }> }>(user?.role === 'child' ? '/api/lessons/progress' : null);
  const done = new Map(progress.data?.progress.map((p) => [p.slug, p.quizScore]) ?? []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">Learn 📚</h1>
        <p className="text-muted">Short lessons with a quick quiz at the end. {user?.role === 'child' && `${done.size} of ${LESSONS.length} complete.`}</p>
        {user?.role === 'child' && (
          <div className="mt-3 h-3 overflow-hidden rounded-full bg-raised"><div className="h-full rounded-full bg-up transition-all" style={{ width: `${(done.size / LESSONS.length) * 100}%` }} /></div>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {LESSONS.map((l, i) => (
          <Link key={l.slug} href={`/learn/lesson/?slug=${l.slug}`} className="card flex gap-4 p-5 transition hover:-translate-y-0.5">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-brand/10 text-3xl">{l.emoji}</div>
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase text-muted">Lesson {i + 1} · {l.minutes} min</p>
              <p className="font-extrabold">{l.title}</p>
              <p className="text-sm text-muted">{l.summary}</p>
              {done.has(l.slug) && <p className="mt-1 text-sm font-bold text-up">✅ Completed{done.get(l.slug) !== null ? ` · quiz ${done.get(l.slug)}%` : ''}</p>}
            </div>
          </Link>
        ))}
        <Link href="/learn/glossary/" className="card flex gap-4 p-5 transition hover:-translate-y-0.5">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-accent/20 text-3xl">🔤</div>
          <div><p className="text-xs font-bold uppercase text-muted">Reference</p><p className="font-extrabold">Investing glossary</p><p className="text-sm text-muted">30 money words explained simply, plus a word-of-the-day quiz.</p></div>
        </Link>
      </div>
    </div>
  );
}

export default function Page() {
  return <AppShell><Learn /></AppShell>;
}
