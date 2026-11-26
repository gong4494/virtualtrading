import Link from 'next/link';

export const metadata = { title: 'Privacy & Children’s Privacy Notice — StockSprout' };

export default function Privacy() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/" className="font-bold text-brand">← StockSprout</Link>
      <h1 className="h1 mt-4">Privacy Policy &amp; Children&apos;s Privacy Notice</h1>
      <p className="mt-2 text-sm text-muted">Draft for legal review before public launch (COPPA, state children&apos;s privacy laws, GDPR-K where applicable).</p>
      <div className="mt-6 space-y-5 leading-relaxed">
        <section><h2 className="h2">What we collect</h2>
          <ul className="ml-5 list-disc">
            <li><b>Parents:</b> email address, first name, password (stored by Amazon Cognito, never by us in plain text), and a record of your consent.</li>
            <li><b>Children:</b> only a nickname, a username unique within your family, an avatar emoji, and in-app activity (virtual trades, watchlist, lessons, badges). We do <b>not</b> collect a child&apos;s email, phone number, full name, birth date, photo, location or contacts.</li>
            <li>Security logs: a one-way hash of IP addresses to prevent abuse. No raw IP addresses are stored in our database.</li>
          </ul></section>
        <section><h2 className="h2">What we don&apos;t do</h2>
          <ul className="ml-5 list-disc"><li>No advertising, no behavioural tracking, no third-party analytics, no selling or sharing of personal information.</li>
            <li>No chat or messaging between users. The optional global leaderboard (off by default; a parent must turn it on) shows only nicknames and avatars.</li></ul></section>
        <section><h2 className="h2">Parental consent &amp; controls</h2>
          <p>A parent or guardian must create the family account, confirm their email, and give consent before any child profile is created. Parents can review their child&apos;s activity, change limits, reset accounts, change passwords, and <b>permanently delete</b> a child&apos;s profile and data at any time from the Family page. Deleting a child profile removes their trades, ledger, lessons and badges.</p></section>
        <section><h2 className="h2">Security &amp; retention</h2>
          <p>Data is encrypted in transit (HTTPS) and at rest (AWS). We keep data only while the family account is active, plus encrypted database backups for up to 7 days.</p></section>
        <section><h2 className="h2">Contact</h2><p>Questions or requests: contact the operator of this site via the email listed by your deployment.</p></section>
      </div>
    </main>
  );
}
