import Link from 'next/link';

export const metadata = { title: 'Terms — StockSprout' };

export default function Terms() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/" className="font-bold text-brand">← StockSprout</Link>
      <h1 className="h1 mt-4">Terms of Use</h1>
      <div className="mt-6 space-y-4 leading-relaxed">
        <p><b>Educational simulation only.</b> StockSprout uses virtual money. No real money is deposited, no real securities are bought or sold, and nothing on this site is investment, financial, tax or legal advice.</p>
        <p><b>Market data.</b> Prices come from a third-party market data provider and are shown for educational purposes. The site always labels whether prices are real-time or delayed and from which exchanges. Data may occasionally be unavailable or inaccurate.</p>
        <p><b>Simulated execution.</b> Simulated orders use the latest available market quote plus configurable spread and slippage assumptions; results will differ from real trading.</p>
        <p><b>Accounts.</b> Family accounts must be created by a parent or legal guardian aged 18+. Parents are responsible for their children&apos;s use of the service.</p>
        <p className="text-sm text-muted">Draft terms for review by counsel before public launch.</p>
      </div>
    </main>
  );
}
