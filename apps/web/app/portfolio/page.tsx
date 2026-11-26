'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { LedgerEntry, Order, PerformancePoint } from '@stocksprout/shared';
import { AppShell } from '@/components/AppShell';
import { Donut, PerformanceChart } from '@/components/charts';
import { LedgerTable, OrdersTable } from '@/components/history';
import { PortfolioHero } from '@/components/kid';
import { Card, Empty, ErrorBox, Spinner, StockLogo } from '@/components/ui';
import { del } from '@/lib/api';
import { money, pct, price, shares, tone } from '@/lib/format';
import { useActivity, useApi, usePortfolio } from '@/lib/hooks';
import { useOrderEvents } from '@/lib/live';

function Portfolio() {
  useActivity('view_portfolio');
  const { portfolio, error, reload } = usePortfolio();
  const perf = useApi<{ points: PerformancePoint[] }>('/api/portfolio/performance');
  const orders = useApi<{ orders: Order[] }>('/api/orders');
  const ledger = useApi<{ ledger: LedgerEntry[] }>('/api/ledger');
  const [tab, setTab] = useState<'orders' | 'ledger'>('orders');
  useOrderEvents(() => { void orders.reload(); void ledger.reload(); });

  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!portfolio) return <Spinner />;
  const open = orders.data?.orders.filter((o) => o.status === 'open') ?? [];
  const cancel = async (id: string) => {
    await del(`/api/orders/${id}`);
    void orders.reload();
    void reload();
  };
  const slices = [...portfolio.holdings.map((h) => ({ label: h.symbol, value: h.marketValue })), { label: 'Cash', value: portfolio.cash }];

  return (
    <div className="space-y-6">
      <h1 className="h1">My portfolio 💼</h1>
      <PortfolioHero p={portfolio} />

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <h2 className="h2 mb-3">Holdings</h2>
          {portfolio.holdings.length === 0 ? (
            <Empty emoji="🧺" title="No stocks yet"><Link href="/explore/" className="font-bold text-brand">Find a company</Link> you believe in and buy your first share.</Empty>
          ) : (
            <div className="-mx-2 overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="text-left text-xs uppercase text-muted">
                  <tr><th className="p-2">Stock</th><th className="p-2 text-right">Shares</th><th className="p-2 text-right">Price</th><th className="p-2 text-right">Value</th><th className="p-2 text-right">Today</th><th className="p-2 text-right">Total gain</th></tr>
                </thead>
                <tbody>
                  {portfolio.holdings.map((h) => (
                    <tr key={h.symbol} className="border-t border-line">
                      <td className="p-2"><Link href={`/stock/?s=${h.symbol}`} className="flex items-center gap-2 font-extrabold"><StockLogo symbol={h.symbol} size={28} />{h.symbol}</Link></td>
                      <td className="tabular p-2 text-right">{shares(h.quantity)}</td>
                      <td className="tabular p-2 text-right">{price(h.price)}</td>
                      <td className="tabular p-2 text-right font-bold">{money(h.marketValue)}</td>
                      <td className={`tabular p-2 text-right ${tone(h.dayPl)}`}>{money(h.dayPl, { sign: true })}</td>
                      <td className={`tabular p-2 text-right font-bold ${tone(h.unrealizedPl)}`}>{money(h.unrealizedPl, { sign: true })}<br /><span className="text-xs">{pct(h.unrealizedPlPct)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card className="lg:col-span-2">
          <h2 className="h2 mb-3">Where my money is</h2>
          <Donut slices={slices} center={`${portfolio.holdings.length} stocks`} />
          {portfolio.holdings.some((h) => h.allocationPct > 40) && (
            <p className="mt-4 rounded-xl bg-accent/15 p-3 text-sm">💡 More than 40% of your money is in one stock. <Link href="/learn/lesson/?slug=diversification" className="font-bold text-brand">Learn about diversification</Link>.</p>
          )}
        </Card>
      </div>

      {perf.data && perf.data.points.length > 0 && (
        <Card>
          <h2 className="h2 mb-2">Performance over time</h2>
          {perf.data.points.length > 1 ? <PerformanceChart points={perf.data.points} start={portfolio.startingBalance} /> : (
            <p className="text-muted">Your chart grows one point every trading day. Check back tomorrow!</p>
          )}
        </Card>
      )}

      {open.length > 0 && (
        <Card>
          <h2 className="h2 mb-2">Waiting limit orders ⏳</h2>
          <OrdersTable orders={open} onCancel={cancel} />
        </Card>
      )}

      <Card>
        <div className="mb-3 flex gap-1 rounded-full bg-raised p-1 sm:w-fit">
          <button className={`rounded-full px-4 py-1.5 font-bold ${tab === 'orders' ? 'bg-surface shadow-card' : 'text-muted'}`} onClick={() => setTab('orders')}>Order history</button>
          <button className={`rounded-full px-4 py-1.5 font-bold ${tab === 'ledger' ? 'bg-surface shadow-card' : 'text-muted'}`} onClick={() => setTab('ledger')}>Transactions</button>
        </div>
        {tab === 'orders' ? (orders.data ? <OrdersTable orders={orders.data.orders} onCancel={cancel} /> : <Spinner />) : (ledger.data ? <LedgerTable ledger={ledger.data.ledger} /> : <Spinner />)}
        <p className="mt-3 text-xs text-muted">Realized profit so far: <b className={tone(portfolio.realizedPl)}>{money(portfolio.realizedPl, { sign: true })}</b></p>
      </Card>
    </div>
  );
}

export default function Page() {
  return <AppShell role="child"><Portfolio /></AppShell>;
}
