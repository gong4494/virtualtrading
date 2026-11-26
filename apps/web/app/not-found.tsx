import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="text-6xl">🧭</div>
      <h1 className="h1">Page not found</h1>
      <p className="text-muted">This page wandered off. Let&apos;s get you back.</p>
      <Link href="/" className="btn-primary">Go home</Link>
    </main>
  );
}
