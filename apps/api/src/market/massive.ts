import WebSocket from 'ws';
import type { Bar, CompanyInfo, FeedInfo } from '@stocksprout/shared';
import type { Config } from '../config.js';
import { etDate } from './calendar.js';
import { backoff, fetchWithTimeout, getJson } from './http.js';
import type {
  BarRequest,
  MarketDataProvider,
  MarketStream,
  ProviderAsset,
  ProviderSnapshot,
  StreamHandlers,
} from './types.js';

/**
 * Massive (formerly Polygon.io) adapter.
 * Real-time consolidated data requires the "Stocks Advanced" plan (or a business plan);
 * Starter/Developer plans are 15-minute delayed. The REST API marks delayed
 * responses with status "DELAYED", which we use to verify the entitlement.
 */
interface MSnapshotTicker {
  ticker: string;
  updated?: number;
  day?: { o: number; h: number; l: number; c: number; v: number };
  prevDay?: { c: number };
  lastTrade?: { p: number; s: number; t: number };
  lastQuote?: { p: number; P: number; s: number; S: number; t: number };
  min?: { t?: number };
}

const nsToMs = (t?: number | null) => (t ? (t > 1e15 ? Math.floor(t / 1e6) : t) : null);

export class MassiveProvider implements MarketDataProvider {
  readonly name = 'massive' as const;
  private delayed: boolean;

  constructor(private cfg: Config) {
    this.delayed = cfg.MASSIVE_FEED === 'delayed';
  }

  private get headers() {
    return { Authorization: `Bearer ${this.cfg.MASSIVE_API_KEY ?? ''}`, Accept: 'application/json' };
  }

  private url(path: string): string {
    return `${this.cfg.MASSIVE_REST_URL}${path}`;
  }

  async verify(): Promise<FeedInfo> {
    const base = { provider: 'massive' as const, streaming: false };
    if (!this.cfg.MASSIVE_API_KEY) {
      return { ...base, feed: 'none', realtime: false, delayMinutes: 0, verified: false, verifiedAt: null,
        label: 'Market data unavailable', detail: 'Massive API key is not configured on the server.', error: 'not configured' };
    }
    try {
      const res = await fetchWithTimeout(this.url('/v2/snapshot/locale/us/markets/stocks/tickers?tickers=AAPL'), { headers: this.headers });
      if (res.status === 401 || res.status === 403) {
        const text = await res.text();
        return { ...base, feed: 'none', realtime: false, delayMinutes: 0, verified: false, verifiedAt: null,
          label: 'Market data unavailable', detail: `Massive rejected the request (HTTP ${res.status}). The snapshot endpoint needs a paid Stocks plan.`, error: text.slice(0, 200) };
      }
      const body = (await res.json()) as { status?: string };
      const delayed = body.status === 'DELAYED' || this.cfg.MASSIVE_FEED === 'delayed';
      if (delayed && this.cfg.MASSIVE_FEED === 'realtime' && !this.cfg.ALLOW_FEED_FALLBACK) {
        return { ...base, feed: 'none', realtime: false, delayMinutes: 15, verified: true, verifiedAt: new Date().toISOString(),
          label: 'Market data unavailable', detail: 'This Massive plan only provides delayed data and fallback is disabled.', error: 'delayed only' };
      }
      this.delayed = delayed;
      return {
        ...base, feed: delayed ? 'delayed_sip' : 'sip', realtime: !delayed, delayMinutes: delayed ? 15 : 0, verified: true,
        verifiedAt: new Date().toISOString(),
        label: delayed ? 'Delayed 15 min · All US exchanges' : 'Real-time · All US exchanges (SIP)',
        detail: delayed
          ? 'Consolidated prices from every US exchange via Massive, delayed by 15 minutes.'
          : 'Live consolidated prices from every US stock exchange via Massive.',
        error: delayed && this.cfg.MASSIVE_FEED === 'realtime' ? 'Requested real-time data but this Massive plan is delayed.' : null,
      };
    } catch (e) {
      return { ...base, feed: 'none', realtime: false, delayMinutes: 0, verified: false, verifiedAt: null,
        label: 'Market data unavailable', detail: (e as Error).message, error: (e as Error).message };
    }
  }

  async getSnapshots(symbols: string[]): Promise<Map<string, ProviderSnapshot>> {
    const out = new Map<string, ProviderSnapshot>();
    for (let i = 0; i < symbols.length; i += 100) {
      const chunk = symbols.slice(i, i + 100);
      const body = await getJson<{ tickers?: MSnapshotTicker[] }>(
        this.url(`/v2/snapshot/locale/us/markets/stocks/tickers?tickers=${encodeURIComponent(chunk.join(','))}`), this.headers,
      );
      for (const t of body.tickers ?? []) {
        const hasDay = t.day && t.day.c > 0;
        out.set(t.ticker, {
          symbol: t.ticker,
          lastPrice: t.lastTrade?.p ?? (hasDay ? t.day!.c : null),
          lastTradeTime: nsToMs(t.lastTrade?.t) ?? nsToMs(t.updated),
          bid: t.lastQuote?.p || null,
          ask: t.lastQuote?.P || null,
          bidSize: t.lastQuote?.s ?? null,
          askSize: t.lastQuote?.S ?? null,
          quoteTime: nsToMs(t.lastQuote?.t),
          dayOpen: hasDay ? t.day!.o : null,
          dayHigh: hasDay ? t.day!.h : null,
          dayLow: hasDay ? t.day!.l : null,
          dayClose: hasDay ? t.day!.c : null,
          dayVolume: hasDay ? t.day!.v : null,
          dayDate: hasDay && t.updated ? etDate(new Date(nsToMs(t.updated)!)) : null,
          prevClose: t.prevDay?.c || null,
        });
      }
    }
    return out;
  }

  async getBars(req: BarRequest): Promise<Bar[]> {
    const from = req.start.getTime();
    const to = req.end.getTime();
    const body = await getJson<{ results?: Array<{ t: number; o: number; h: number; l: number; c: number; v: number }> }>(
      this.url(`/v2/aggs/ticker/${encodeURIComponent(req.symbol)}/range/${req.timeframe.amount}/${req.timeframe.unit}/${from}/${to}?adjusted=true&sort=asc&limit=50000`),
      this.headers, 12_000,
    );
    return (body.results ?? []).map((b) => ({ time: Math.floor(b.t / 1000), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }));
  }

  async listAssets(): Promise<ProviderAsset[]> {
    return []; // Massive supports server-side search instead.
  }

  async searchAssets(query: string): Promise<ProviderAsset[]> {
    if (!this.cfg.MASSIVE_API_KEY) return [];
    const body = await getJson<{ results?: Array<{ ticker: string; name: string; primary_exchange?: string; type?: string }> }>(
      this.url(`/v3/reference/tickers?search=${encodeURIComponent(query)}&market=stocks&active=true&limit=20`), this.headers,
    );
    return (body.results ?? [])
      .filter((r) => !r.type || ['CS', 'ETF', 'ADRC'].includes(r.type))
      .map((r) => ({ symbol: r.ticker, name: r.name, exchange: r.primary_exchange ?? null, tradable: true, fractionable: true }));
  }

  async getCompanyInfo(symbol: string): Promise<Partial<CompanyInfo> | null> {
    if (!this.cfg.MASSIVE_API_KEY) return null;
    const body = await getJson<{ results?: { name: string; description?: string; market_cap?: number; homepage_url?: string; primary_exchange?: string; sic_description?: string } }>(
      this.url(`/v3/reference/tickers/${encodeURIComponent(symbol)}`), this.headers,
    );
    const r = body.results;
    if (!r) return null;
    return {
      name: r.name, description: r.description ?? null, marketCap: r.market_cap ?? null, marketCapEstimated: false,
      website: r.homepage_url?.replace(/^https?:\/\//, '') ?? null, exchange: r.primary_exchange ?? null,
      sector: r.sic_description ?? null,
    };
  }

  createStream(handlers: StreamHandlers): MarketStream | null {
    if (!this.cfg.MASSIVE_API_KEY) return null;
    const url = this.delayed ? this.cfg.MASSIVE_DELAYED_STREAM_URL : this.cfg.MASSIVE_STREAM_URL;
    return new MassiveStream(url, this.cfg.MASSIVE_API_KEY, handlers);
  }
}

class MassiveStream implements MarketStream {
  private ws: WebSocket | null = null;
  private symbols = new Set<string>();
  private subscribed = new Set<string>();
  private authed = false;
  private attempt = 0;
  private closed = false;
  private timer: NodeJS.Timeout | null = null;
  connected = false;

  constructor(private url: string, private key: string, private h: StreamHandlers) {}

  connect(): void {
    this.closed = false;
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.on('open', () => ws.send(JSON.stringify({ action: 'auth', params: this.key })));
    ws.on('message', (raw) => this.onMessage(raw.toString()));
    ws.on('close', () => this.onClose());
    ws.on('error', (err) => this.h.onStatus({ connected: false, error: `stream error: ${err.message}` }));
  }

  private onMessage(raw: string): void {
    let msgs: Array<Record<string, any>>;
    try {
      msgs = JSON.parse(raw);
    } catch {
      return;
    }
    for (const m of Array.isArray(msgs) ? msgs : [msgs]) {
      switch (m.ev) {
        case 'status':
          if (m.status === 'auth_success') {
            this.authed = true;
            this.connected = true;
            this.attempt = 0;
            this.subscribed.clear();
            this.h.onStatus({ connected: true });
            this.sync();
          } else if (m.status === 'auth_failed' || m.status === 'error') {
            this.h.onStatus({ connected: false, error: `Massive stream: ${m.message}` });
          }
          break;
        case 'T':
          this.h.onEvent({ kind: 'trade', symbol: m.sym, price: m.p, size: m.s, time: m.t });
          break;
        case 'Q':
          if (m.bp > 0 && m.ap > 0) this.h.onEvent({ kind: 'quote', symbol: m.sym, bid: m.bp, ask: m.ap, bidSize: m.bs, askSize: m.as, time: m.t });
          break;
        case 'AM':
          // Minute aggregate; `av` is accumulated day volume, `op` the official open.
          this.h.onEvent({ kind: 'daybar', symbol: m.sym, open: m.op ?? m.o, high: NaN, low: NaN, close: m.c, volume: m.av ?? m.v, time: m.e });
          break;
        default:
          break;
      }
    }
  }

  private onClose(): void {
    this.connected = false;
    this.authed = false;
    this.h.onStatus({ connected: false });
    if (this.closed) return;
    this.timer = setTimeout(() => this.connect(), backoff(this.attempt++));
  }

  private send(obj: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  setSymbols(symbols: string[]): void {
    this.symbols = new Set(symbols);
    this.sync();
  }

  private sync(): void {
    if (!this.authed) return;
    const add = [...this.symbols].filter((s) => !this.subscribed.has(s));
    const remove = [...this.subscribed].filter((s) => !this.symbols.has(s));
    const params = (list: string[]) => list.flatMap((s) => [`T.${s}`, `Q.${s}`, `AM.${s}`]).join(',');
    if (add.length) this.send({ action: 'subscribe', params: params(add) });
    if (remove.length) this.send({ action: 'unsubscribe', params: params(remove) });
    for (const s of add) this.subscribed.add(s);
    for (const s of remove) this.subscribed.delete(s);
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
  }
}
