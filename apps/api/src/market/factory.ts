import type { Config } from '../config.js';
import { AlpacaProvider } from './alpaca.js';
import { MassiveProvider } from './massive.js';
import { TestProvider } from './test-provider.js';
import type { MarketDataProvider } from './types.js';

/** Provider used when MARKET_DATA_PROVIDER=none: the app runs but shows "market data unavailable". */
export class NoProvider implements MarketDataProvider {
  readonly name = 'none' as const;
  async verify() {
    return {
      provider: 'none' as const, feed: 'none' as const, realtime: false, delayMinutes: 0, verified: false, verifiedAt: null,
      streaming: false, label: 'Market data unavailable', detail: 'No market data provider is configured.', error: 'not configured',
    };
  }
  async getSnapshots() { return new Map(); }
  async getBars() { return []; }
  async listAssets() { return []; }
  createStream() { return null; }
}

export function createProvider(cfg: Config): MarketDataProvider {
  switch (cfg.MARKET_DATA_PROVIDER) {
    case 'alpaca':
      return new AlpacaProvider(cfg);
    case 'massive':
      return new MassiveProvider(cfg);
    case 'test':
      // Guarded in loadConfig(): only possible when NODE_ENV=test.
      return new TestProvider();
    default:
      return new NoProvider();
  }
}
