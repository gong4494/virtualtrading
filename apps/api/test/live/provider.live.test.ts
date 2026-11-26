import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { MarketCalendar } from '../../src/market/calendar.js';
import { createProvider } from '../../src/market/factory.js';
import { MarketDataService } from '../../src/market/service.js';

/**
 * LIVE tests against the real market data provider. They run only when real
 * credentials are present (e.g. `ALPACA_API_KEY_ID=... ALPACA_API_SECRET_KEY=... pnpm test:live`)
 * and are skipped otherwise — they never fall back to fake data.
 */
const env = { ...process.env, NODE_ENV: 'test' as const };
const hasAlpaca = Boolean(process.env.ALPACA_API_KEY_ID && process.env.ALPACA_API_SECRET_KEY);
const hasMassive = Boolean(process.env.MASSIVE_API_KEY);
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };

for (const [name, enabled] of [['alpaca', hasAlpaca], ['massive', hasMassive]] as const) {
  describe.skipIf(!enabled)(`live ${name} market data`, () => {
    const cfg = loadConfig({ ...env, MARKET_DATA_PROVIDER: name });
    const svc = new MarketDataService(createProvider(cfg), new MarketCalendar(), cfg, silent);

    it('verifies the entitlement and labels the feed honestly', async () => {
      const feed = await svc.verify();
      console.log('[live] entitlement:', JSON.stringify(feed));
      expect(feed.verified).toBe(true);
      expect(['sip', 'iex', 'delayed_sip']).toContain(feed.feed);
      if (feed.feed !== 'sip') expect(feed.label).not.toContain('SIP)');
    });

    it('returns real quotes for the popular stocks', async () => {
      const quotes = await svc.getQuotes(['AAPL', 'MSFT', 'NVDA']);
      for (const q of quotes.values()) {
        console.log(`[live] ${q.symbol} ${q.price} prev=${q.prevClose} at ${q.lastTradeAt} feed=${q.feed}`);
        expect(q.price).toBeGreaterThan(0);
        expect(q.prevClose).toBeGreaterThan(0);
      }
      expect(quotes.size).toBe(3);
    });

    it('returns historical bars for every chart range', async () => {
      for (const range of ['1D', '1W', '1M', '1Y', '5Y'] as const) {
        const bars = await svc.getBars('AAPL', range);
        console.log(`[live] AAPL ${range}: ${bars.length} bars`);
        if (range !== '1D') expect(bars.length).toBeGreaterThan(3);
      }
    });

    it('streams live updates during market hours', async () => {
      if (svc.marketStatus().session === 'closed') return console.log('[live] market closed; stream check skipped');
      await svc.start({ poll: false });
      svc.addInterest(['AAPL', 'MSFT', 'NVDA', 'TSLA']);
      const got = await new Promise<boolean>((resolve) => {
        const t = setTimeout(() => resolve(false), 20_000);
        svc.once('quote', () => { clearTimeout(t); resolve(true); });
      });
      svc.stop();
      expect(got).toBe(true);
    }, 30_000);
  });
}
