import { EventEmitter } from 'node:events';
import {
  popularRef,
  POPULAR_SYMBOLS,
  type AssetSearchResult,
  type Bar,
  type ChartRange,
  type CompanyInfo,
  type FeedInfo,
  type MarketStatus,
  type Quote,
} from '@stocksprout/shared';
import type { Config } from '../config.js';
import { etDate, etParts, etToUtc, MarketCalendar } from './calendar.js';
import type { BarRequest, MarketDataProvider, MarketStream, ProviderAsset, ProviderSnapshot, StreamEvent } from './types.js';

export class MarketDataUnavailableError extends Error {}

interface Record_ extends ProviderSnapshot {
  fetchedAt: number;
}

type Logger = { info: (o: unknown, m?: string) => void; warn: (o: unknown, m?: string) => void; error: (o: unknown, m?: string) => void };

const round = (n: number | null, dp = 4) => (n === null || !Number.isFinite(n) ? null : Math.round(n * 10 ** dp) / 10 ** dp);

/**
 * MarketDataService owns all market data in the app:
 *  - verifies the provider entitlement and exposes an honest FeedInfo label,
 *  - keeps one upstream streaming connection and fans out to browsers,
 *  - batches + caches REST snapshots (polling symbols that are not streamed),
 *  - serves historical bars, search, company info and logos.
 */
export class MarketDataService extends EventEmitter {
  feed: FeedInfo;
  private records = new Map<string, Record_>();
  private inflight = new Map<string, Promise<void>>();
  private interest = new Map<string, number>();
  private pinned = new Set<string>();
  private stream: MarketStream | null = null;
  private assets = new Map<string, ProviderAsset>();
  private assetsLoadedAt = 0;
  private barCache = new Map<string, { at: number; bars: Bar[] }>();
  private logoCache = new Map<string, { at: number; logo: { contentType: string; body: Buffer } | null }>();
  private infoCache = new Map<string, { at: number; info: Partial<CompanyInfo> | null }>();
  private lastEmit = new Map<string, number>();
  private pendingEmit = new Map<string, NodeJS.Timeout>();
  private timers: NodeJS.Timeout[] = [];
  private lastSession: MarketStatus['session'] | null = null;

  constructor(
    readonly provider: MarketDataProvider,
    readonly calendar: MarketCalendar,
    private cfg: Pick<Config, 'STREAM_MAX_SYMBOLS' | 'POLL_INTERVAL_MS' | 'MAX_QUOTE_AGE_SECONDS'>,
    private log: Logger,
    private now: () => number = Date.now,
  ) {
    super();
    this.setMaxListeners(0);
    this.feed = {
      provider: provider.name, feed: 'none', realtime: false, delayMinutes: 0, verified: false, verifiedAt: null,
      streaming: false, label: 'Connecting to market data…', detail: 'Verifying the market data subscription.', error: null,
    };
  }

  async start(opts: { stream?: boolean; poll?: boolean } = {}): Promise<void> {
    await this.verify();
    void this.loadCalendar();
    void this.loadAssets();
    if (opts.stream !== false && this.feed.verified) this.startStream();
    if (opts.poll !== false) {
      this.timers.push(setInterval(() => void this.pollTick(), this.cfg.POLL_INTERVAL_MS));
      this.timers.push(setInterval(() => this.checkSession(), 15_000));
      // Re-verify periodically (entitlements can change, or keys may be fixed).
      this.timers.push(setInterval(() => void this.reverify(), this.feed.verified ? 6 * 3600_000 : 5 * 60_000));
    }
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    for (const t of this.pendingEmit.values()) clearTimeout(t);
    this.stream?.close();
  }

  async verify(): Promise<FeedInfo> {
    try {
      this.feed = { ...(await this.provider.verify()), streaming: this.stream?.connected ?? false };
    } catch (e) {
      this.feed = { ...this.feed, verified: false, error: (e as Error).message, label: 'Market data unavailable', detail: (e as Error).message };
    }
    this.log.info({ feed: this.feed }, 'market data entitlement');
    this.emit('feed', this.feed);
    return this.feed;
  }

  private async reverify(): Promise<void> {
    const wasVerified = this.feed.verified;
    const prevFeed = this.feed.feed;
    await this.verify();
    if (this.feed.verified && (!wasVerified || prevFeed !== this.feed.feed)) {
      this.stream?.close();
      this.stream = null;
      this.startStream();
    }
  }

  private startStream(): void {
    this.stream = this.provider.createStream({
      onEvent: (e) => this.onStreamEvent(e),
      onStatus: ({ connected, error }) => {
        if (error) this.log.warn({ error }, 'market stream status');
        if (this.feed.streaming !== connected) {
          this.feed = { ...this.feed, streaming: connected };
          this.emit('feed', this.feed);
        }
      },
    });
    this.stream?.connect();
    this.syncStreamSymbols();
  }

  async loadCalendar(): Promise<void> {
    if (!this.provider.getCalendar) return;
    try {
      const today = etDate(new Date(this.now()));
      const start = new Date(Date.parse(today) - 10 * 86400_000).toISOString().slice(0, 10);
      const end = new Date(Date.parse(today) + 30 * 86400_000).toISOString().slice(0, 10);
      const days = await this.provider.getCalendar(start, end);
      if (!days.length) return;
      const open = new Set(days.map((d) => d.date));
      for (const d of days) {
        this.calendar.setOverride(d.date, { ...d, early: d.close < 960 });
      }
      // Weekdays inside the range that the provider omitted are holidays.
      for (let t = Date.parse(start); t <= Date.parse(end); t += 86400_000) {
        const date = new Date(t).toISOString().slice(0, 10);
        if (!open.has(date)) this.calendar.setOverride(date, null);
      }
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'calendar load failed; using built-in NYSE calendar');
    }
  }

  async loadAssets(): Promise<void> {
    try {
      const list = await this.provider.listAssets();
      if (list.length) {
        this.assets = new Map(list.map((a) => [a.symbol, a]));
        this.assetsLoadedAt = this.now();
      }
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'asset list load failed');
    }
  }

  marketStatus(): MarketStatus {
    return this.calendar.status(new Date(this.now()));
  }

  private checkSession(): void {
    const status = this.marketStatus();
    if (status.session !== this.lastSession) {
      this.lastSession = status.session;
      this.emit('market', status);
    }
  }

  // ---------- interest / streaming ----------

  addInterest(symbols: string[]): void {
    for (const s of symbols) this.interest.set(s, (this.interest.get(s) ?? 0) + 1);
    this.syncStreamSymbols();
  }

  removeInterest(symbols: string[]): void {
    for (const s of symbols) {
      const n = (this.interest.get(s) ?? 0) - 1;
      if (n <= 0) this.interest.delete(s);
      else this.interest.set(s, n);
    }
    this.syncStreamSymbols();
  }

  /** Symbols that must stay fresh regardless of viewers (e.g. open limit orders). */
  setPinned(symbols: string[]): void {
    const next = new Set(symbols);
    if (next.size === this.pinned.size && [...next].every((s) => this.pinned.has(s))) return;
    this.pinned = next;
    this.syncStreamSymbols();
  }

  private hotSymbols(): string[] {
    const byInterest = [...this.interest.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
    return [...new Set([...this.pinned, ...byInterest])];
  }

  private streamedSymbols(): Set<string> {
    if (!this.stream?.connected) return new Set();
    return new Set(this.hotSymbols().slice(0, this.cfg.STREAM_MAX_SYMBOLS));
  }

  private syncStreamSymbols(): void {
    this.stream?.setSymbols(this.hotSymbols().slice(0, this.cfg.STREAM_MAX_SYMBOLS));
  }

  private async pollTick(): Promise<void> {
    if (!this.feed.verified) return;
    const status = this.marketStatus();
    const active = status.session !== 'closed';
    const maxAge = active ? this.cfg.POLL_INTERVAL_MS : 60_000;
    const streamed = this.streamedSymbols();
    const due = this.hotSymbols().filter((s) => {
      const r = this.records.get(s);
      // Streamed symbols still get an occasional REST refresh to correct day stats.
      const age = r ? this.now() - r.fetchedAt : Infinity;
      return streamed.has(s) ? age > 60_000 : age >= maxAge;
    });
    if (!due.length) return;
    try {
      await this.refresh(due);
      for (const s of due) this.scheduleEmit(s);
    } catch (e) {
      this.log.warn({ err: (e as Error).message }, 'snapshot poll failed');
    }
  }

  private onStreamEvent(e: StreamEvent): void {
    const r = this.records.get(e.symbol);
    if (!r) return; // wait for the first REST snapshot so day stats are complete
    const regular = this.calendar.isRegularSessionOpen(new Date(this.now()));
    if (e.kind === 'trade') {
      if (r.lastTradeTime && e.time < r.lastTradeTime) return;
      r.lastPrice = e.price;
      r.lastTradeTime = e.time;
      if (regular) {
        if (r.dayHigh === null || e.price > r.dayHigh) r.dayHigh = e.price;
        if (r.dayLow === null || e.price < r.dayLow) r.dayLow = e.price;
      }
    } else if (e.kind === 'quote') {
      r.bid = e.bid;
      r.ask = e.ask;
      r.bidSize = e.bidSize;
      r.askSize = e.askSize;
      r.quoteTime = e.time;
    } else {
      r.dayOpen = e.open || r.dayOpen;
      if (Number.isFinite(e.high)) r.dayHigh = e.high;
      if (Number.isFinite(e.low)) r.dayLow = e.low;
      r.dayVolume = e.volume;
      r.dayDate = etDate(new Date(e.time));
    }
    this.scheduleEmit(e.symbol);
  }

  /** Throttle browser updates to ~3 per second per symbol. */
  private scheduleEmit(symbol: string): void {
    if (this.pendingEmit.has(symbol)) return;
    const wait = Math.max(0, 350 - (this.now() - (this.lastEmit.get(symbol) ?? 0)));
    const t = setTimeout(() => {
      this.pendingEmit.delete(symbol);
      this.lastEmit.set(symbol, this.now());
      const r = this.records.get(symbol);
      if (r) this.emit('quote', this.toQuote(r));
    }, wait);
    this.pendingEmit.set(symbol, t);
  }

  // ---------- snapshots ----------

  private requireFeed(): void {
    if (!this.feed.verified) {
      throw new MarketDataUnavailableError(this.feed.error || 'Market data provider is not connected.');
    }
  }

  private async refresh(symbols: string[]): Promise<void> {
    const need = symbols.filter((s) => !this.inflight.has(s));
    const waits = symbols.filter((s) => this.inflight.has(s)).map((s) => this.inflight.get(s)!);
    if (need.length) {
      const p = this.provider.getSnapshots(need).then((map) => {
        const at = this.now();
        for (const [sym, snap] of map) {
          const prev = this.records.get(sym);
          // Do not let an older REST snapshot overwrite a newer streamed trade.
          if (prev && prev.lastTradeTime && snap.lastTradeTime && prev.lastTradeTime > snap.lastTradeTime) {
            snap.lastPrice = prev.lastPrice;
            snap.lastTradeTime = prev.lastTradeTime;
          }
          this.records.set(sym, { ...snap, fetchedAt: at });
        }
      });
      const tracked = p.finally(() => need.forEach((s) => this.inflight.delete(s)));
      need.forEach((s) => this.inflight.set(s, tracked));
      waits.push(tracked);
    }
    await Promise.all(waits);
  }

  /** Get quotes, refreshing any older than maxAgeMs via a batched REST call. */
  async getQuotes(symbols: string[], maxAgeMs = 5_000): Promise<Map<string, Quote>> {
    this.requireFeed();
    const uniq = [...new Set(symbols.map((s) => s.toUpperCase()))];
    const streamed = this.streamedSymbols();
    const stale = uniq.filter((s) => {
      const r = this.records.get(s);
      if (!r) return true;
      const age = this.now() - r.fetchedAt;
      return streamed.has(s) ? age > 120_000 : age >= maxAgeMs;
    });
    if (stale.length) await this.refresh(stale);
    const out = new Map<string, Quote>();
    for (const s of uniq) {
      const r = this.records.get(s);
      if (r) out.set(s, this.toQuote(r));
    }
    return out;
  }

  async getQuote(symbol: string, maxAgeMs = 5_000): Promise<Quote | null> {
    return (await this.getQuotes([symbol], maxAgeMs)).get(symbol.toUpperCase()) ?? null;
  }

  /** Drop cached records (used when a test rewinds its clock). */
  forget(symbols: string[]): void {
    for (const s of symbols) this.records.delete(s);
  }

  /** Cached quote without network access (may be null). */
  peekQuote(symbol: string): Quote | null {
    const r = this.records.get(symbol);
    return r ? this.toQuote(r) : null;
  }

  /** Trading date whose session is "today" for change/day stats. */
  sessionDate(now = new Date(this.now())): string {
    const { date, minutes } = etParts(now);
    if (this.calendar.isTradingDay(date) && minutes >= 240) return date;
    return this.calendar.isTradingDay(date) ? this.calendar.previousTradingDay(date) : this.calendar.latestTradingDay(date);
  }

  toQuote(r: Record_): Quote {
    const sessionDate = this.sessionDate();
    let prevClose = r.prevClose;
    let open = r.dayOpen;
    let high = r.dayHigh;
    let low = r.dayLow;
    let volume = r.dayVolume;
    if (r.dayDate && r.dayDate < sessionDate) {
      // New session has not produced a daily bar yet (e.g. early pre-market):
      // the latest daily bar is the previous session, so its close is "previous close".
      prevClose = r.dayClose ?? r.prevClose;
      open = high = low = null;
      volume = 0;
    }
    const price = r.lastPrice ?? r.dayClose;
    const change = price !== null && prevClose ? price - prevClose : null;
    return {
      symbol: r.symbol,
      price: round(price),
      prevClose: round(prevClose),
      change: round(change),
      changePct: change !== null && prevClose ? round((change / prevClose) * 100, 3) : null,
      open: round(open),
      high: round(high),
      low: round(low),
      volume,
      bid: round(r.bid),
      ask: round(r.ask),
      bidSize: r.bidSize,
      askSize: r.askSize,
      lastTradeAt: r.lastTradeTime ? new Date(r.lastTradeTime).toISOString() : null,
      quoteAt: r.quoteTime ? new Date(r.quoteTime).toISOString() : null,
      updatedAt: new Date(Math.max(r.fetchedAt, r.lastTradeTime ?? 0)).toISOString(),
      feed: this.feed.feed,
      delayed: !this.feed.realtime,
    };
  }

  /**
   * Quote suitable for executing a simulated order: fetched fresh from the
   * provider (unless streamed within the last few seconds) and checked for age.
   */
  async getExecutionQuote(symbol: string): Promise<Quote> {
    this.requireFeed();
    const q = await this.getQuote(symbol, 2_000);
    if (!q || q.price === null) throw new MarketDataUnavailableError(`No market price is available for ${symbol} right now.`);
    return q;
  }

  quoteAgeSeconds(q: Quote): number {
    const t = Math.max(q.lastTradeAt ? Date.parse(q.lastTradeAt) : 0, q.quoteAt ? Date.parse(q.quoteAt) : 0);
    if (!t) return Infinity;
    // Delayed feeds are expected to be ~15 minutes old.
    return (this.now() - t) / 1000 - this.feed.delayMinutes * 60;
  }

  // ---------- bars ----------

  barRequest(symbol: string, range: ChartRange): BarRequest {
    const now = new Date(this.now());
    const day = 86400_000;
    switch (range) {
      case '1D': {
        const d = this.sessionDate(now);
        return { symbol, range, timeframe: { amount: 5, unit: 'minute' }, start: etToUtc(d, 240), end: now };
      }
      case '1W':
        return { symbol, range, timeframe: { amount: 30, unit: 'minute' }, start: new Date(now.getTime() - 7 * day), end: now };
      case '1M':
        return { symbol, range, timeframe: { amount: 1, unit: 'hour' }, start: new Date(now.getTime() - 31 * day), end: now };
      case '3M':
        return { symbol, range, timeframe: { amount: 1, unit: 'day' }, start: new Date(now.getTime() - 92 * day), end: now };
      case '1Y':
        return { symbol, range, timeframe: { amount: 1, unit: 'day' }, start: new Date(now.getTime() - 366 * day), end: now };
      case '5Y':
        return { symbol, range, timeframe: { amount: 1, unit: 'week' }, start: new Date(now.getTime() - 5 * 366 * day), end: now };
    }
  }

  async getBars(symbol: string, range: ChartRange): Promise<Bar[]> {
    this.requireFeed();
    const key = `${symbol}:${range}`;
    const ttl = range === '1D' ? 60_000 : range === '1W' ? 5 * 60_000 : 3600_000;
    const hit = this.barCache.get(key);
    if (hit && this.now() - hit.at < ttl) return hit.bars;
    const bars = await this.provider.getBars(this.barRequest(symbol, range));
    this.barCache.set(key, { at: this.now(), bars });
    if (this.barCache.size > 2000) this.barCache.delete(this.barCache.keys().next().value!);
    return bars;
  }

  // ---------- reference data ----------

  async search(query: string): Promise<AssetSearchResult[]> {
    const q = query.trim().toUpperCase();
    if (!q) return [];
    if (this.provider.searchAssets) {
      const res = await this.provider.searchAssets(query.trim());
      return res.map(({ symbol, name, exchange }) => ({ symbol, name, exchange }));
    }
    if (!this.assets.size || this.now() - this.assetsLoadedAt > 24 * 3600_000) await this.loadAssets();
    const scored: Array<{ a: ProviderAsset; score: number }> = [];
    for (const a of this.assets.values()) {
      if (!a.tradable) continue;
      const name = a.name.toUpperCase();
      let score = 0;
      if (a.symbol === q) score = 100;
      else if (a.symbol.startsWith(q)) score = 80 - a.symbol.length;
      else if (name.startsWith(q)) score = 60;
      else if (name.includes(` ${q}`)) score = 40;
      else if (q.length >= 3 && name.includes(q)) score = 20;
      if (score) {
        if (POPULAR_SYMBOLS.includes(a.symbol)) score += 15;
        scored.push({ a, score });
      }
    }
    scored.sort((x, y) => y.score - x.score || x.a.symbol.localeCompare(y.a.symbol));
    const results = scored.slice(0, 20).map(({ a }) => ({ symbol: a.symbol, name: a.name, exchange: a.exchange }));
    // If the asset list is unavailable, still allow the popular list to be searched.
    if (!this.assets.size) {
      return POPULAR_SYMBOLS.filter((s) => s.startsWith(q) || popularRef(s)!.name.toUpperCase().includes(q))
        .map((s) => ({ symbol: s, name: popularRef(s)!.name, exchange: null }));
    }
    return results;
  }

  /** Returns asset metadata, or null when the symbol is not a tradable US equity. */
  async getAsset(symbol: string): Promise<ProviderAsset | null> {
    this.requireFeed(); // without verified market data we cannot tell whether a symbol is tradable
    if (!this.assets.size) await this.loadAssets();
    const a = this.assets.get(symbol);
    if (a) return a;
    if (this.assets.size) return null;
    // Provider without an asset list: accept symbols that have a live snapshot.
    const q = await this.getQuote(symbol).catch(() => null);
    if (!q || q.price === null) return null;
    return { symbol, name: popularRef(symbol)?.name ?? symbol, exchange: null, tradable: true, fractionable: true };
  }

  async getCompanyInfo(symbol: string): Promise<CompanyInfo> {
    const ref = popularRef(symbol);
    const asset = await this.getAsset(symbol).catch(() => null);
    let extra: Partial<CompanyInfo> | null = null;
    if (this.provider.getCompanyInfo) {
      const hit = this.infoCache.get(symbol);
      if (hit && this.now() - hit.at < 24 * 3600_000) extra = hit.info;
      else {
        extra = await this.provider.getCompanyInfo(symbol).catch(() => null);
        this.infoCache.set(symbol, { at: this.now(), info: extra });
      }
    }
    let marketCap = extra?.marketCap ?? null;
    let marketCapEstimated = false;
    if (marketCap === null && ref?.sharesOutstanding) {
      const q = this.peekQuote(symbol);
      if (q?.price) {
        marketCap = Math.round(q.price * ref.sharesOutstanding);
        marketCapEstimated = true;
      }
    }
    return {
      symbol,
      name: ref?.name ?? extra?.name ?? asset?.name ?? symbol,
      exchange: asset?.exchange ?? extra?.exchange ?? null,
      description: ref?.description ?? extra?.description ?? null,
      sector: ref?.sector ?? extra?.sector ?? null,
      website: ref?.website ?? extra?.website ?? null,
      marketCap,
      marketCapEstimated,
      fractionable: asset?.fractionable ?? true,
      tradable: asset?.tradable ?? true,
      kidFact: ref?.kidFact ?? null,
    };
  }

  async getLogo(symbol: string): Promise<{ contentType: string; body: Buffer } | null> {
    if (!this.provider.getLogo) return null;
    const hit = this.logoCache.get(symbol);
    if (hit && this.now() - hit.at < 7 * 86400_000) return hit.logo;
    const logo = await this.provider.getLogo(symbol).catch(() => null);
    this.logoCache.set(symbol, { at: this.now(), logo });
    return logo;
  }
}
