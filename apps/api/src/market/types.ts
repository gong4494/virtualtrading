import type { AssetSearchResult, Bar, ChartRange, CompanyInfo, FeedInfo } from '@stocksprout/shared';

/** Provider-neutral snapshot of a symbol. Times are epoch milliseconds. */
export interface ProviderSnapshot {
  symbol: string;
  lastPrice: number | null;
  lastTradeTime: number | null;
  bid: number | null;
  ask: number | null;
  bidSize: number | null;
  askSize: number | null;
  quoteTime: number | null;
  dayOpen: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  dayClose: number | null;
  dayVolume: number | null;
  /** ET date (YYYY-MM-DD) of the daily bar above. */
  dayDate: string | null;
  prevClose: number | null;
}

export type StreamEvent =
  | { kind: 'trade'; symbol: string; price: number; size: number; time: number }
  | { kind: 'quote'; symbol: string; bid: number; ask: number; bidSize: number; askSize: number; time: number }
  | { kind: 'daybar'; symbol: string; open: number; high: number; low: number; close: number; volume: number; time: number };

export interface StreamHandlers {
  onEvent(e: StreamEvent): void;
  onStatus(status: { connected: boolean; error?: string }): void;
}

export interface MarketStream {
  connect(): void;
  close(): void;
  setSymbols(symbols: string[]): void;
  readonly connected: boolean;
}

export interface ProviderAsset extends AssetSearchResult {
  tradable: boolean;
  fractionable: boolean;
}

export interface BarRequest {
  symbol: string;
  range: ChartRange;
  /** Timeframe chosen by the service for the range. */
  timeframe: { amount: number; unit: 'minute' | 'hour' | 'day' | 'week' };
  start: Date;
  end: Date;
}

/**
 * The market data abstraction. Implement this interface to add a provider;
 * nothing else in the application talks to a vendor API directly.
 */
export interface MarketDataProvider {
  readonly name: FeedInfo['provider'];
  /** Probe the provider with an authenticated request and report the entitlement actually granted. */
  verify(): Promise<FeedInfo>;
  getSnapshots(symbols: string[]): Promise<Map<string, ProviderSnapshot>>;
  getBars(req: BarRequest): Promise<Bar[]>;
  listAssets(): Promise<ProviderAsset[]>;
  /** Optional richer search (provider-side); otherwise the service searches listAssets(). */
  searchAssets?(query: string): Promise<ProviderAsset[]>;
  getCompanyInfo?(symbol: string): Promise<Partial<CompanyInfo> | null>;
  getLogo?(symbol: string): Promise<{ contentType: string; body: Buffer } | null>;
  /** Trading calendar days between two ET dates (optional; local calendar is the fallback). */
  getCalendar?(start: string, end: string): Promise<Array<{ date: string; open: number; close: number; preOpen: number; postClose: number }>>;
  createStream(handlers: StreamHandlers): MarketStream | null;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}
