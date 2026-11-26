'use client';
import { useMemo, useState } from 'react';
import type { MarketStatus, Order, Quote } from '@stocksprout/shared';
import { ApiError, newClientOrderId, post } from '@/lib/api';
import { money, price, shares } from '@/lib/format';
import { Modal } from './ui';

interface Props {
  symbol: string;
  quote: Quote | undefined | null;
  ownedQty: number;
  buyingPower: number;
  market: MarketStatus | null;
  fractionable: boolean;
  onFilled: (o: Order) => void;
}

/** Kid-friendly order ticket: estimate → confirm → server validates & executes. */
export function TradePanel({ symbol, quote, ownedQty, buyingPower, market, fractionable, onFilled }: Props) {
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [type, setType] = useState<'market' | 'limit'>('market');
  const [mode, setMode] = useState<'shares' | 'dollars'>('shares');
  const [amount, setAmount] = useState('');
  const [limit, setLimit] = useState('');
  const [tif, setTif] = useState<'day' | 'gtc'>('day');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Order | null>(null);
  // One id per confirmation: retries/double-clicks can never create a second order.
  const [clientOrderId, setClientOrderId] = useState(newClientOrderId);

  const isOpen = market?.session === 'open';
  const effMode = type === 'limit' ? 'shares' : mode;
  const ref = side === 'buy' ? quote?.ask || quote?.price : quote?.bid || quote?.price;
  const px = type === 'limit' ? Number(limit) || null : ref ?? null;
  const n = Number(amount);
  const qty = effMode === 'shares' ? n : px ? n / px : 0;
  const est = effMode === 'shares' ? (px ? n * px : 0) : n;

  const problem = useMemo(() => {
    if (!amount || !(n > 0)) return 'Enter an amount';
    if (effMode === 'shares' && !fractionable && !Number.isInteger(n)) return `${symbol} can only be traded in whole shares`;
    if (effMode === 'dollars' && n < 1) return 'Minimum is $1.00';
    if (type === 'limit' && !(Number(limit) > 0)) return 'Enter a limit price';
    if (!px) return 'Waiting for a live price…';
    if (side === 'buy' && est > buyingPower) return `Not enough virtual cash (you have ${money(buyingPower)})`;
    if (side === 'sell' && qty > ownedQty + 1e-9) return ownedQty > 0 ? `You own ${shares(ownedQty)} shares` : `You don't own any ${symbol}`;
    if (type === 'market' && !isOpen) return 'Market is closed — use a limit order to wait for the open';
    return null;
  }, [amount, n, effMode, fractionable, symbol, type, limit, px, side, est, buyingPower, qty, ownedQty, isOpen]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { symbol, side, type, clientOrderId };
      if (effMode === 'shares') body.quantity = amount;
      else body.notional = Number(n.toFixed(2));
      if (type === 'limit') {
        body.limitPrice = limit;
        body.timeInForce = tif;
      }
      const r = await post<{ order: Order }>('/api/orders', body);
      setResult(r.order);
      setClientOrderId(newClientOrderId());
      onFilled(r.order);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not reach the server. Your order was not placed.');
      if (e instanceof ApiError && e.status !== 0) setClientOrderId(newClientOrderId());
    } finally {
      setBusy(false);
    }
  };

  const closeConfirm = () => {
    if (busy) return;
    setConfirming(false);
    if (result) setAmount('');
  };

  const tab = (active: boolean, color: string) => `flex-1 rounded-full py-2 font-extrabold transition ${active ? `${color} text-white` : 'text-muted hover:bg-raised'}`;
  const seg = (active: boolean) => `flex-1 rounded-lg py-1.5 text-sm font-bold ${active ? 'bg-surface shadow-card' : 'text-muted'}`;

  return (
    <div className="card p-5" aria-label="Trade">
      <div className="mb-4 flex gap-1 rounded-full bg-raised p-1">
        <button className={tab(side === 'buy', 'bg-up')} onClick={() => setSide('buy')} aria-pressed={side === 'buy'}>Buy</button>
        <button className={tab(side === 'sell', 'bg-down')} onClick={() => setSide('sell')} aria-pressed={side === 'sell'}>Sell</button>
      </div>

      <div className="mb-3 flex gap-1 rounded-xl bg-raised p-1">
        <button className={seg(type === 'market')} onClick={() => setType('market')}>Market order</button>
        <button className={seg(type === 'limit')} onClick={() => setType('limit')}>Limit order</button>
      </div>
      <p className="mb-4 text-xs text-muted">
        {type === 'market'
          ? 'Trade right away at the current market price (during market hours).'
          : 'Choose your price. The order waits until the market reaches it.'}
      </p>

      {type === 'market' && (
        <div className="mb-3 flex gap-1 rounded-xl bg-raised p-1">
          <button className={seg(mode === 'shares')} onClick={() => setMode('shares')}>Shares</button>
          <button className={seg(mode === 'dollars')} onClick={() => setMode('dollars')} disabled={!fractionable}>Dollars</button>
        </div>
      )}

      <label className="label" htmlFor="amt">{effMode === 'shares' ? 'Number of shares' : 'Dollar amount'}</label>
      <div className="relative mb-3">
        {effMode === 'dollars' && <span className="absolute left-4 top-1/2 -translate-y-1/2 font-bold text-muted">$</span>}
        <input id="amt" inputMode="decimal" className={`input tabular text-lg font-bold ${effMode === 'dollars' ? 'pl-8' : ''}`}
          value={amount} placeholder={effMode === 'shares' ? (fractionable ? '0.5' : '1') : '50'}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
      </div>
      {side === 'sell' && ownedQty > 0 && (
        <button className="-mt-1 mb-3 text-sm font-bold text-brand" onClick={() => { setMode('shares'); setAmount(String(ownedQty)); }}>
          Sell all ({shares(ownedQty)} shares)
        </button>
      )}

      {type === 'limit' && (
        <>
          <label className="label" htmlFor="lim">Limit price</label>
          <div className="relative mb-3">
            <span className="absolute left-4 top-1/2 -translate-y-1/2 font-bold text-muted">$</span>
            <input id="lim" inputMode="decimal" className="input tabular pl-8 text-lg font-bold" value={limit}
              placeholder={quote?.price?.toFixed(2) ?? ''} onChange={(e) => setLimit(e.target.value.replace(/[^0-9.]/g, ''))} />
          </div>
          <div className="mb-3 flex items-center gap-2 text-sm">
            <span className="font-bold text-muted">Good for</span>
            <select className="input w-auto py-1.5" value={tif} onChange={(e) => setTif(e.target.value as 'day' | 'gtc')}>
              <option value="day">Today only</option>
              <option value="gtc">Until cancelled (90 days)</option>
            </select>
          </div>
        </>
      )}

      <div className="mb-4 space-y-1 rounded-xl bg-raised p-3 text-sm">
        <div className="flex justify-between"><span className="text-muted">{type === 'limit' ? 'Your price' : side === 'buy' ? 'Est. price (ask)' : 'Est. price (bid)'}</span><b className="tabular">{price(px)}</b></div>
        {effMode === 'dollars' && <div className="flex justify-between"><span className="text-muted">Est. shares</span><b className="tabular">{qty ? shares(Number(qty.toFixed(6))) : '—'}</b></div>}
        <div className="flex justify-between"><span className="text-muted">Estimated {side === 'buy' ? 'cost' : 'value'}</span><b className="tabular">{money(est)}</b></div>
        <div className="flex justify-between"><span className="text-muted">{side === 'buy' ? 'Cash available' : 'Shares owned'}</span><b className="tabular">{side === 'buy' ? money(buyingPower) : shares(ownedQty)}</b></div>
      </div>

      <button className={`${side === 'buy' ? 'btn-buy' : 'btn-sell'} w-full text-lg`} disabled={!!problem} onClick={() => { setResult(null); setError(null); setConfirming(true); }}>
        {problem ?? `Review ${side === 'buy' ? 'buy' : 'sell'}`}
      </button>
      {result && (
        <p className="mt-3 rounded-xl bg-up/10 p-3 text-sm font-bold text-up" role="status">
          {result.status === 'filled'
            ? `🎉 Done! ${result.side === 'buy' ? 'Bought' : 'Sold'} ${shares(result.filledQuantity)} ${result.symbol} at ${price(result.filledAvgPrice)}.`
            : `⏳ Limit order placed. It will fill if ${result.symbol} reaches ${price(result.limitPrice)}.`}
        </p>
      )}

      <Modal open={confirming} onClose={closeConfirm} title={result ? 'Order placed' : 'Confirm your order'}>
        <div className="space-y-2 text-sm">
          <p className="text-base">
            {side === 'buy' ? 'Buy' : 'Sell'} <b>{effMode === 'shares' ? `${shares(n)} shares` : `${money(n)} worth`}</b> of <b>{symbol}</b>
            {type === 'limit' ? <> when the price is <b>{side === 'buy' ? 'at or below' : 'at or above'} {price(Number(limit))}</b></> : ' at the market price'}.
          </p>
          <div className="rounded-xl bg-raised p-3">
            <div className="flex justify-between"><span className="text-muted">Estimated {side === 'buy' ? 'cost' : 'value'}</span><b className="tabular">{money(est)}</b></div>
            {type === 'market' && <p className="mt-1 text-xs text-muted">The final price can be a little different because prices move every second. A small simulated trading cost (spread &amp; slippage) is included, just like in a real market.</p>}
          </div>
          <p className="text-xs text-muted">🧸 This uses virtual money only. No real money or real stock trades.</p>
          {error && <p className="rounded-xl bg-down/10 p-3 font-bold text-down" role="alert">{error}</p>}
          {result ? (
            <button className="btn-primary w-full" onClick={closeConfirm}>Close</button>
          ) : (
            <div className="flex gap-2 pt-2">
              <button className="btn-ghost flex-1" disabled={busy} onClick={closeConfirm}>Cancel</button>
              <button className={`${side === 'buy' ? 'btn-buy' : 'btn-sell'} flex-1`} disabled={busy} onClick={submit}>
                {busy ? 'Placing…' : `Confirm ${side}`}
              </button>
            </div>
          )}
          {result && <p className="font-bold text-up">✅ {result.status === 'filled' ? `Filled at ${price(result.filledAvgPrice)}` : 'Limit order is waiting'}</p>}
        </div>
      </Modal>
    </div>
  );
}
