'use client';
import Link from 'next/link';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ACHIEVEMENT_BY_CODE, LESSONS } from '@stocksprout/shared';
import { AppShell } from '@/components/AppShell';
import { Card, ErrorBox } from '@/components/ui';
import { post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { LESSON_CONTENT } from '@/lib/content';

function Lesson() {
  const slug = useSearchParams().get('slug') ?? '';
  const { user } = useAuth();
  const idx = LESSONS.findIndex((l) => l.slug === slug);
  const lesson = LESSONS[idx];
  const content = LESSON_CONTENT[slug];
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [submitted, setSubmitted] = useState(false);
  const [earned, setEarned] = useState<string[]>([]);
  if (!lesson || !content) return <ErrorBox error="Lesson not found." />;

  const score = Math.round((content.quiz.filter((q, i) => answers[i] === q.answer).length / content.quiz.length) * 100);
  const finish = async () => {
    setSubmitted(true);
    if (user?.role === 'child') {
      const r = await post<{ earned: string[] }>(`/api/lessons/${slug}/complete`, { score }).catch(() => ({ earned: [] }));
      setEarned(r.earned);
    }
  };
  const next = LESSONS[idx + 1];

  return (
    <article className="mx-auto max-w-2xl space-y-6">
      <Link href="/learn/" className="text-sm font-bold text-brand">← All lessons</Link>
      <header>
        <div className="text-5xl">{lesson.emoji}</div>
        <h1 className="h1 mt-2">{lesson.title}</h1>
        <p className="text-muted">{lesson.minutes}-minute read</p>
      </header>
      <Card className="space-y-4 text-[17px]">{content.body}</Card>
      <Card>
        <h2 className="h2 mb-3">Quick quiz 🧠</h2>
        <div className="space-y-5">
          {content.quiz.map((q, i) => (
            <fieldset key={i}>
              <legend className="mb-2 font-bold">{i + 1}. {q.q}</legend>
              <div className="grid gap-2">
                {q.options.map((o, j) => {
                  const chosen = answers[i] === j;
                  const state = submitted ? (j === q.answer ? 'border-up bg-up/10' : chosen ? 'border-down bg-down/10' : 'border-line') : chosen ? 'border-brand bg-brand/10' : 'border-line';
                  return (
                    <label key={j} className={`flex cursor-pointer items-center gap-3 rounded-xl border-2 p-3 font-semibold ${state}`}>
                      <input type="radio" name={`q${i}`} className="accent-[rgb(var(--brand))]" checked={chosen} disabled={submitted} onChange={() => setAnswers({ ...answers, [i]: j })} />{o}
                    </label>
                  );
                })}
              </div>
              {submitted && <p className="mt-2 text-sm text-muted">{q.why}</p>}
            </fieldset>
          ))}
        </div>
        {!submitted ? (
          <button className="btn-primary mt-5 w-full" disabled={Object.keys(answers).length < content.quiz.length} onClick={finish}>Check my answers</button>
        ) : (
          <div className="mt-5 space-y-3 text-center">
            <p className="text-2xl font-extrabold">{score === 100 ? '🌟 Perfect!' : score >= 50 ? '👍 Nice work!' : '💪 Keep learning!'} {score}%</p>
            {earned.map((c) => <p key={c} className="chip mx-auto bg-accent/20 text-base">{ACHIEVEMENT_BY_CODE[c]?.emoji} New badge: {ACHIEVEMENT_BY_CODE[c]?.title}</p>)}
            {next ? <Link href={`/learn/lesson/?slug=${next.slug}`} className="btn-primary">Next: {next.title} →</Link> : <Link href="/learn/" className="btn-primary">Back to lessons</Link>}
          </div>
        )}
      </Card>
    </article>
  );
}

export default function Page() {
  return <AppShell><Suspense><Lesson /></Suspense></AppShell>;
}
