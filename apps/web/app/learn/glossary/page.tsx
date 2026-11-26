'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { Card } from '@/components/ui';
import { post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { GLOSSARY } from '@/lib/content';

function WordOfTheDay() {
  const { user } = useAuth();
  const day = Math.floor(Date.now() / 86400_000);
  const word = GLOSSARY[day % GLOSSARY.length]!;
  const options = useMemo(() => {
    const others = GLOSSARY.filter((g) => g.term !== word.term);
    const picks = [others[(day * 7) % others.length]!, others[(day * 13 + 5) % others.length]!];
    const all = [word, ...picks.filter((p, i, a) => a.findIndex((x) => x.term === p.term) === i)];
    return all.sort((a, b) => a.def.localeCompare(b.def));
  }, [word, day]);
  const [pick, setPick] = useState<string | null>(null);
  const correct = pick === word.term;

  const choose = (t: string) => {
    if (pick) return;
    setPick(t);
    if (t === word.term && user?.role === 'child') void post('/api/activity', { event: 'glossary_quiz' }).catch(() => undefined);
  };

  return (
    <Card className="border-accent/40">
      <p className="text-xs font-bold uppercase text-accent">Word of the day</p>
      <p className="mb-3 text-2xl font-extrabold">{word.term}</p>
      <p className="mb-2 font-bold">What does it mean?</p>
      <div className="grid gap-2">
        {options.map((o) => (
          <button key={o.term} onClick={() => choose(o.term)}
            className={`rounded-xl border-2 p-3 text-left font-semibold ${pick ? (o.term === word.term ? 'border-up bg-up/10' : o.term === pick ? 'border-down bg-down/10' : 'border-line') : 'border-line hover:border-brand'}`}>
            {o.def}
          </button>
        ))}
      </div>
      {pick && <p className="mt-3 font-bold">{correct ? '🎉 Correct!' : `Not quite — the answer is highlighted in green.`}</p>}
    </Card>
  );
}

function Glossary() {
  const [q, setQ] = useState('');
  const list = GLOSSARY.filter((g) => `${g.term} ${g.def}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href="/learn/" className="text-sm font-bold text-brand">← Learn</Link>
      <h1 className="h1">Investing glossary 🔤</h1>
      <WordOfTheDay />
      <input className="input" placeholder="Search words…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search glossary" />
      <Card>
        <dl className="divide-y divide-line">
          {list.map((g) => (
            <div key={g.term} className="py-3"><dt className="font-extrabold">{g.term}</dt><dd className="text-muted">{g.def}</dd></div>
          ))}
        </dl>
      </Card>
    </div>
  );
}

export default function Page() {
  return <AppShell><Glossary /></AppShell>;
}
