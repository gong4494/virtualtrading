import Decimal from 'decimal.js';
import type { OrderSide, Quote } from '@stocksprout/shared';

export interface ExecutionAssumptions {
  /** Extra adverse price movement applied to every simulated fill (basis points). */
  slippageBps: number;
  /** Spread assumed when no usable bid/ask is available (basis points, full spread). */
  defaultSpreadBps: number;
  /** Quoted spreads wider than this percent of price are treated as unusable. */
  maxSpreadPct: number;
}

export interface ExecutionPrice {
  /** Marketable price before slippage (ask for buys, bid for sells, or last +/- half spread). */
  base: Decimal;
  /** Final simulated fill price including slippage. */
  price: Decimal;
  basis: 'ask' | 'bid' | 'last+half-spread' | 'last-half-spread';
}

export function usableBidAsk(q: Quote, maxSpreadPct: number): boolean {
  if (!q.bid || !q.ask || q.bid <= 0 || q.ask <= 0 || q.ask < q.bid) return false;
  const mid = (q.bid + q.ask) / 2;
  return ((q.ask - q.bid) / mid) * 100 <= maxSpreadPct;
}

/**
 * Simulated execution price for a marketable order.
 * Buys pay the ask (or last + half the assumed spread); sells receive the bid
 * (or last - half spread). Slippage is then applied against the trader.
 */
export function executionPrice(side: OrderSide, q: Quote, a: ExecutionAssumptions): ExecutionPrice {
  if (q.price === null) throw new Error('quote has no price');
  const last = new Decimal(q.price);
  const halfSpread = new Decimal(a.defaultSpreadBps).div(20_000);
  const slip = new Decimal(a.slippageBps).div(10_000);
  const useQuote = usableBidAsk(q, a.maxSpreadPct);
  if (side === 'buy') {
    const base = useQuote ? new Decimal(q.ask!) : last.mul(halfSpread.plus(1));
    return { base, price: base.mul(slip.plus(1)).toDecimalPlaces(4, Decimal.ROUND_UP), basis: useQuote ? 'ask' : 'last+half-spread' };
  }
  const base = useQuote ? new Decimal(q.bid!) : last.mul(new Decimal(1).minus(halfSpread));
  return { base, price: base.mul(new Decimal(1).minus(slip)).toDecimalPlaces(4, Decimal.ROUND_DOWN), basis: useQuote ? 'bid' : 'last-half-spread' };
}

/**
 * Limit order trigger: a buy fills when the marketable price is at or below the
 * limit; a sell when it is at or above. Fills are never worse than the limit.
 */
export function limitFill(side: OrderSide, limit: Decimal, q: Quote, a: ExecutionAssumptions): Decimal | null {
  const ex = executionPrice(side, q, a);
  if (side === 'buy') {
    if (ex.base.gt(limit)) return null;
    return Decimal.min(ex.price, limit);
  }
  if (ex.base.lt(limit)) return null;
  return Decimal.max(ex.price, limit);
}

/** Cash amounts are settled to the cent. */
export const cents = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
/** Share quantities support up to 6 decimal places (fractional shares). */
export const shares = (d: Decimal) => d.toDecimalPlaces(6, Decimal.ROUND_DOWN);
