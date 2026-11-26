import type { Bar, FeedInfo } from '@stocksprout/shared';
import { etDate } from './calendar.js';
import type { MarketDataProvider, ProviderAsset, ProviderSnapshot, StreamHandlers } from './types.js';

/**
 * TEST-ONLY provider for automated tests (unit, integration, e2e). It serves
 * prices that the test itself sets — it never generates prices and can only be
 * selected when NODE_ENV=test (enforced in loadConfig). It reports feed "test"
 * so it can never be mistaken for real market data.
 */
export class TestProvider implements MarketDataProvider {
  readonly name = 'test' as const;
  prices = new Map<string, { price: number; prevClose: number; bid?: number; ask?: number; time?: number; volume?: number }>();
  assets: ProviderAsset[] = [
    { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', tradable: true, fractionable: true },
    { symbol: 'MSFT', name: 'Microsoft Corporation', exchange: 'NASDAQ', tradable: true, fractionable: true },
    { symbol: 'NVDA', name: 'NVIDIA Corporation', exchange: 'NASDAQ', tradable: true, fractionable: true },
    { symbol: 'TSLA', name: 'Tesla, Inc.', exchange: 'NASDAQ', tradable: true, fractionable: true },
    { symbol: 'JPM', name: 'JPMorgan Chase & Co.', exchange: 'NYSE', tradable: true, fractionable: true },
    { symbol: 'DIS', name: 'Walt Disney Co', exchange: 'NYSE', tradable: true, fractionable: true },
    { symbol: 'KO', name: 'Coca-Cola Co', exchange: 'NYSE', tradable: true, fractionable: true },
    { symbol: 'XOM', name: 'Exxon Mobil Corp', exchange: 'NYSE', tradable: true, fractionable: true },
    { symbol: 'JNJ', name: 'Johnson & Johnson', exchange: 'NYSE', tradable: true, fractionable: true },
  ];
  verified = true;
  now: () => number = Date.now;
  handlers: StreamHandlers | null = null;

  set(symbol: string, price: number, prevClose = price, extra: { bid?: number; ask?: number; time?: number } = {}): void {
    this.prices.set(symbol, { price, prevClose, ...extra });
  }

  async verify(): Promise<FeedInfo> {
    return {
      provider: 'test', feed: 'test', realtime: true, delayMinutes: 0, verified: this.verified,
      verifiedAt: new Date().toISOString(), streaming: false, label: 'TEST DATA (automated tests only)',
      detail: 'Prices set by the automated test suite.', error: null,
    };
  }

  async getSnapshots(symbols: string[]): Promise<Map<string, ProviderSnapshot>> {
    const out = new Map<string, ProviderSnapshot>();
    for (const s of symbols) {
      const p = this.prices.get(s);
      if (!p) continue;
      const t = p.time ?? this.now();
      out.set(s, {
        symbol: s, lastPrice: p.price, lastTradeTime: t, bid: p.bid ?? null, ask: p.ask ?? null, bidSize: 1, askSize: 1,
        quoteTime: p.bid ? t : null, dayOpen: p.prevClose, dayHigh: Math.max(p.price, p.prevClose), dayLow: Math.min(p.price, p.prevClose),
        dayClose: p.price, dayVolume: p.volume ?? 1000, dayDate: etDate(new Date(t)), prevClose: p.prevClose,
      });
    }
    return out;
  }

  async getBars(): Promise<Bar[]> {
    return [];
  }

  async listAssets(): Promise<ProviderAsset[]> {
    return this.assets;
  }

  createStream(handlers: StreamHandlers) {
    this.handlers = handlers;
    return null;
  }
}
