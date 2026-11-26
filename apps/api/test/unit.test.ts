import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import type { Quote } from '@stocksprout/shared';
import { etToUtc, MarketCalendar } from '../src/market/calendar.js';
import { executionPrice, limitFill } from '../src/trading/pricing.js';
import { challengeFor, weekStart } from '../src/gamification/service.js';

const cal = new MarketCalendar();
const at = (iso: string) => cal.status(new Date(iso));

describe('market calendar (America/New_York)', () => {
  it('detects regular session, pre-market, after-hours and overnight', () => {
    expect(at('2026-11-24T15:00:00Z').session).toBe('open'); // 10:00 ET
    expect(at('2026-11-24T14:29:00Z').session).toBe('pre'); // 09:29 ET
    expect(at('2026-11-24T14:30:00Z').session).toBe('open'); // 09:30 ET
    expect(at('2026-11-24T21:00:00Z').session).toBe('post'); // 16:00 ET
    expect(at('2026-11-25T01:00:00Z').session).toBe('closed'); // 20:00 ET
    expect(at('2026-11-24T08:00:00Z').session).toBe('closed'); // 03:00 ET
  });

  it('is closed on weekends and NYSE holidays', () => {
    const thx = at('2026-11-26T16:00:00Z');
    expect(thx.session).toBe('closed');
    expect(thx.holiday).toBe('Thanksgiving Day');
    expect(thx.nextOpen).toBe('2026-11-27T14:30:00.000Z');
    expect(at('2026-11-28T16:00:00Z').session).toBe('closed'); // Saturday
    expect(at('2026-12-25T16:00:00Z').holiday).toBe('Christmas Day');
  });

  it('handles early closes (1 PM ET)', () => {
    const s = at('2026-11-27T18:30:00Z'); // 13:30 ET day after Thanksgiving
    expect(s.session).toBe('post');
    expect(at('2026-11-27T17:59:00Z').session).toBe('open');
  });

  it('converts ET wall-clock to UTC across daylight saving time', () => {
    expect(etToUtc('2026-07-01', 570).toISOString()).toBe('2026-07-01T13:30:00.000Z'); // EDT
    expect(etToUtc('2026-12-01', 570).toISOString()).toBe('2026-12-01T14:30:00.000Z'); // EST
    expect(etToUtc('2026-03-09', 570).toISOString()).toBe('2026-03-09T13:30:00.000Z'); // day after DST starts
  });
});

const quote = (over: Partial<Quote>): Quote => ({
  symbol: 'AAPL', price: 100, prevClose: 99, change: 1, changePct: 1, open: 99, high: 101, low: 98, volume: 1, bid: null, ask: null,
  bidSize: null, askSize: null, lastTradeAt: new Date().toISOString(), quoteAt: null, updatedAt: new Date().toISOString(), feed: 'sip', delayed: false, ...over,
});
const A = { slippageBps: 10, defaultSpreadBps: 20, maxSpreadPct: 2 };

describe('execution pricing', () => {
  it('buys at the ask plus slippage and sells at the bid minus slippage', () => {
    const q = quote({ bid: 99.9, ask: 100.1 });
    expect(executionPrice('buy', q, A).price.toNumber()).toBe(100.2001);
    expect(executionPrice('sell', q, A).price.toNumber()).toBe(99.8001);
  });

  it('assumes a spread around the last price when bid/ask is missing or unusable', () => {
    expect(executionPrice('buy', quote({}), A).basis).toBe('last+half-spread');
    expect(executionPrice('buy', quote({}), A).base.toNumber()).toBeCloseTo(100.1);
    const wide = quote({ bid: 90, ask: 110 }); // 20% spread: ignored
    expect(executionPrice('sell', wide, A).basis).toBe('last-half-spread');
  });

  it('only fills limit orders at or better than the limit', () => {
    const q = quote({ bid: 99.9, ask: 100.1 });
    expect(limitFill('buy', new Decimal(100), q, A)).toBeNull();
    expect(limitFill('buy', new Decimal(100.15), q, A)!.toNumber()).toBe(100.15); // capped at limit
    expect(limitFill('buy', new Decimal(105), q, A)!.toNumber()).toBe(100.2001);
    expect(limitFill('sell', new Decimal(100), q, A)).toBeNull();
    expect(limitFill('sell', new Decimal(99.85), q, A)!.toNumber()).toBe(99.85);
  });
});

describe('gamification helpers', () => {
  it('rotates challenges deterministically and computes week starts', () => {
    expect(challengeFor('2026-11-24').code).toBe(challengeFor('2026-11-24').code);
    expect(weekStart('2026-11-26')).toBe('2026-11-23');
    expect(weekStart('2026-11-29')).toBe('2026-11-23'); // Sunday belongs to the week starting Monday
    expect(weekStart('2026-11-23')).toBe('2026-11-23');
  });
});
