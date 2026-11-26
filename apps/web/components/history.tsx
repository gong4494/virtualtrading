'use client';
import type { LedgerEntry, Order } from '@stocksprout/shared';
import { dateTime, money, price, shares, tone } from '@/lib/format';

const STATUS: Record<string, string> = {
  filled: 'bg-up/15 text-up', open: 'bg-accent/20 text-ink', cancelled: 'bg-raised text-muted', rejected: 'bg-down/15 text-down', expired: 'bg-raised text-muted',
};

export function OrdersTable({ orders, onCancel }: { orders: Order[]; onCancel?: (id: string) => void }) {
  if (!orders.length) return <p className="py-4 text-muted">No orders yet.</p>;
  return (
    <div className="-mx-2 overflow-x-auto">
      <table className="w-full min-w-[620px] text-sm">
        <thead className="text-left text-xs uppercase text-muted">
          <tr><th className="p-2">When</th><th className="p-2">Order</th><th className="p-2">Status</th><th className="p-2 text-right">Shares</th><th className="p-2 text-right">Price</th><th className="p-2" /></tr>
        </thead>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id} className="border-t border-line align-top">
              <td className="whitespace-nowrap p-2 text-muted">{dateTime(o.createdAt)}</td>
              <td className="p-2">
                <b className={o.side === 'buy' ? 'text-up' : 'text-down'}>{o.side.toUpperCase()}</b> <b>{o.symbol}</b>{' '}
                <span className="text-muted">{o.type === 'limit' ? `limit ${price(o.limitPrice)} (${o.timeInForce === 'gtc' ? 'until cancelled' : 'today'})` : 'market'}</span>
                {o.rejectReason && o.status !== 'filled' && <p className="text-xs text-muted">{o.rejectReason}</p>}
              </td>
              <td className="p-2"><span className={`chip ${STATUS[o.status]}`}>{o.status}</span></td>
              <td className="tabular p-2 text-right">{o.status === 'filled' ? shares(o.filledQuantity) : o.quantity !== null ? shares(o.quantity) : money(o.notional)}</td>
              <td className="tabular p-2 text-right">{o.filledAvgPrice ? price(o.filledAvgPrice) : '—'}</td>
              <td className="p-2 text-right">{onCancel && o.status === 'open' && <button className="font-bold text-down hover:underline" onClick={() => onCancel(o.id)}>Cancel</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const KIND: Record<string, string> = { deposit: '💵 Starting cash', buy: '🟢 Bought', sell: '🔴 Sold', reset: '🔄 Account reset' };

export function LedgerTable({ ledger }: { ledger: LedgerEntry[] }) {
  if (!ledger.length) return <p className="py-4 text-muted">No transactions yet.</p>;
  return (
    <div className="-mx-2 overflow-x-auto">
      <table className="w-full min-w-[620px] text-sm">
        <thead className="text-left text-xs uppercase text-muted">
          <tr><th className="p-2">When</th><th className="p-2">What</th><th className="p-2 text-right">Cash change</th><th className="p-2 text-right">Profit/loss</th><th className="p-2 text-right">Cash after</th></tr>
        </thead>
        <tbody>
          {ledger.map((l) => (
            <tr key={l.id} className="border-t border-line">
              <td className="whitespace-nowrap p-2 text-muted">{dateTime(l.createdAt)}</td>
              <td className="p-2">{KIND[l.kind]} {l.symbol && <b>{shares(l.quantity ?? 0)} {l.symbol} @ {price(l.price)}</b>}{l.memo && <p className="text-xs text-muted">{l.memo}</p>}</td>
              <td className={`tabular p-2 text-right font-bold ${tone(l.amount)}`}>{money(l.amount, { sign: true })}</td>
              <td className={`tabular p-2 text-right ${tone(l.realizedPl)}`}>{l.realizedPl !== null ? money(l.realizedPl, { sign: true }) : ''}</td>
              <td className="tabular p-2 text-right">{money(l.cashAfter)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
