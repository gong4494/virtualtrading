import WebSocket from 'ws';
import type { Bar, FeedInfo } from '@stocksprout/shared';
import type { Config } from '../config.js';
import { etDate } from './calendar.js';
import { backoff, fetchWithTimeout, getJson } from './http.js';
import {
  ProviderError,
  type BarRequest,
  type MarketDataProvider,
  type MarketStream,
  type ProviderAsset,
  type ProviderSnapshot,
  type StreamHandlers,
} from './types.js';

type AlpacaFeed = 'sip' | 'iex' | 'delayed_sip';

interface ABar { t: string; o: number; h: number; l: number; c: number; v: number }
interface ASnapshot {
  latestTrade?: { t: string; p: number; s: number } | null;
  latestQuote?: { t: string; ap: number; as: number; bp: number; bs: number } | null;
  dailyBar?: ABar | null;
  prevDailyBar?: ABar | null;
  minuteBar?: ABar | null;
}

const LABELS: Record<AlpacaFeed, Pick<FeedInfo, 'label' | 'detail' | 'realtime' | 'delayMinutes'>> = {
  sip: {
    label: 'Real-time · All US exchanges (SIP)', realtime: true, delayMinutes: 0,
    detail: 'Live consolidated prices from every US stock exchange (NYSE, Nasdaq and more) via Alpaca Market Data.',
  },
  iex: {
    label: 'Real-time · IEX exchange only', realtime: true, delayMinutes: 0,
    detail: 'Live prices from the IEX exchange only (Alpaca free plan). Prices track the market closely, but volume shows only IEX trades and is much lower than the full-market volume.',
  },
  delayed_sip: {
    label: 'Delayed 15 min · All US exchanges', realtime: false, delayMinutes: 15,
    detail: 'Consolidated prices from every US exchange, delayed by 15 minutes. Prices you see are 15 minutes old.',
  },
};

const TIMEFRAME: Record<string, string> = { minute: 'Min', hour: 'Hour', day: 'Day', week: 'Week' };

function ms(t: string | undefined | null): number | null {
  if (!t) return null;
  const v = Date.parse(t);
  return Number.isNaN(v) ? null : v;
}

function hhmm(s: string): number {
  const clean = s.replace(':', '');
  return Number(clean.slice(0, 2)) * 60 + Number(clean.slice(2, 4));
}

export class AlpacaProvider implements MarketDataProvider {
  readonly name = 'alpaca' as const;
  /** Feed actually in use after verification. */
  feed: AlpacaFeed;

  constructor(private cfg: Config) {
    this.feed = cfg.ALPACA_FEED;
  }

  private get headers(): Record<string, string> {
    return {
      'APCA-API-KEY-ID': this.cfg.ALPACA_API_KEY_ID ?? '',
      'APCA-API-SECRET-KEY': this.cfg.ALPACA_API_SECRET_KEY ?? '',
      Accept: 'application/json',
    };
  }

  private get hasKeys(): boolean {
    return Boolean(this.cfg.ALPACA_API_KEY_ID && this.cfg.ALPACA_API_SECRET_KEY);
  }

  private feedInfo(feed: AlpacaFeed, extra: Partial<FeedInfo> = {}): FeedInfo {
    return {
      provider: 'alpaca', feed, verified: true, verifiedAt: new Date().toISOString(), streaming: false,
      error: null, ...LABELS[feed], ...extra,
    };
  }

  /** Probe snapshot access for a feed. Returns null if entitled, else the HTTP status/error. */
  private async probe(feed: AlpacaFeed): Promise<{ status: number; message: string } | null> {
    const url = `${this.cfg.ALPACA_DATA_URL}/v2/stocks/snapshots?symbols=AAPL&feed=${feed}`;
    const res = await fetchWithTimeout(url, { headers: this.headers });
    if (res.ok) {
      const body = (await res.json()) as Record<string, unknown>;
      const snap = (body.snapshots as Record<string, unknown> | undefined)?.AAPL ?? body.AAPL;
      return snap ? null : { status: 200, message: 'empty snapshot response' };
    }
    return { status: res.status, message: (await res.text().catch(() => '')).slice(0, 200) };
  }

  async verify(): Promise<FeedInfo> {
    const none = (error: string): FeedInfo => ({
      provider: 'alpaca', feed: 'none', realtime: false, delayMinutes: 0, verified: false, verifiedAt: null,
      streaming: false, label: 'Market data unavailable', detail: error, error,
    });
    if (!this.hasKeys) return none('Alpaca API keys are not configured on the server.');

    const order: AlpacaFeed[] = [this.cfg.ALPACA_FEED];
    if (this.cfg.ALLOW_FEED_FALLBACK) {
      for (const f of ['sip', 'iex', 'delayed_sip'] as AlpacaFeed[]) if (!order.includes(f)) order.push(f);
    }
    let lastErr = '';
    for (const feed of order) {
      try {
        const err = await this.probe(feed);
        if (!err) {
          this.feed = feed;
          const fellBack = feed !== this.cfg.ALPACA_FEED;
          return this.feedInfo(feed, fellBack ? {
            error: `Requested "${this.cfg.ALPACA_FEED}" feed is not included in this Alpaca subscription; using "${feed}" instead.`,
          } : {});
        }
        if (err.status === 401) return none('Alpaca rejected the API keys (HTTP 401). Check ALPACA_API_KEY_ID / ALPACA_API_SECRET_KEY.');
        lastErr = `feed ${feed}: HTTP ${err.status} ${err.message}`;
      } catch (e) {
        lastErr = (e as Error).message;
      }
    }
    return none(`Could not verify any Alpaca market data feed (${lastErr}).`);
  }

  async getSnapshots(symbols: string[]): Promise<Map<string, ProviderSnapshot>> {
    const out = new Map<string, ProviderSnapshot>();
    for (let i = 0; i < symbols.length; i += 100) {
      const chunk = symbols.slice(i, i + 100);
      const url = `${this.cfg.ALPACA_DATA_URL}/v2/stocks/snapshots?symbols=${encodeURIComponent(chunk.join(','))}&feed=${this.feed}`;
      const body = await getJson<Record<string, ASnapshot> & { snapshots?: Record<string, ASnapshot> }>(url, this.headers);
      const map = (body.snapshots ?? body) as Record<string, ASnapshot>;
      for (const [symbol, s] of Object.entries(map)) {
        if (!s || typeof s !== 'object') continue;
        out.set(symbol, {
          symbol,
          lastPrice: s.latestTrade?.p ?? null,
          lastTradeTime: ms(s.latestTrade?.t),
          bid: s.latestQuote?.bp || null,
          ask: s.latestQuote?.ap || null,
          bidSize: s.latestQuote?.bs ?? null,
          askSize: s.latestQuote?.as ?? null,
          quoteTime: ms(s.latestQuote?.t),
          dayOpen: s.dailyBar?.o ?? null,
          dayHigh: s.dailyBar?.h ?? null,
          dayLow: s.dailyBar?.l ?? null,
          dayClose: s.dailyBar?.c ?? null,
          dayVolume: s.dailyBar?.v ?? null,
          dayDate: s.dailyBar?.t ? etDate(new Date(s.dailyBar.t)) : null,
          prevClose: s.prevDailyBar?.c ?? null,
        });
      }
    }
    return out;
  }

  async getBars(req: BarRequest): Promise<Bar[]> {
    // Historical consolidated (SIP) bars are available on every Alpaca plan when
    // the end time is >15 minutes old, so non-SIP plans still get full-market history.
    const histFeed = 'sip';
    let end = req.end;
    if (this.feed !== 'sip') end = new Date(Math.min(end.getTime(), Date.now() - 16 * 60_000));
    const tf = `${req.timeframe.amount}${TIMEFRAME[req.timeframe.unit]}`;
    const bars: Bar[] = [];
    let token: string | undefined;
    for (let page = 0; page < 10; page++) {
      const params = new URLSearchParams({
        timeframe: tf, start: req.start.toISOString(), end: end.toISOString(), limit: '10000',
        adjustment: 'all', feed: histFeed, sort: 'asc',
      });
      if (token) params.set('page_token', token);
      const url = `${this.cfg.ALPACA_DATA_URL}/v2/stocks/${encodeURIComponent(req.symbol)}/bars?${params}`;
      const body = await getJson<{ bars: ABar[] | null; next_page_token?: string | null }>(url, this.headers, 12_000);
      for (const b of body.bars ?? []) {
        bars.push({ time: Math.floor(Date.parse(b.t) / 1000), open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v });
      }
      token = body.next_page_token ?? undefined;
      if (!token) break;
    }
    return bars;
  }

  async listAssets(): Promise<ProviderAsset[]> {
    if (!this.hasKeys) return [];
    const url = `${this.cfg.ALPACA_TRADING_URL}/v2/assets?status=active&asset_class=us_equity`;
    const list = await getJson<Array<{ symbol: string; name: string; exchange: string; tradable: boolean; fractionable: boolean }>>(
      url, this.headers, 20_000,
    );
    const exchanges = new Set(['NYSE', 'NASDAQ', 'ARCA', 'AMEX', 'BATS']);
    return list
      .filter((a) => exchanges.has(a.exchange))
      .map((a) => ({ symbol: a.symbol, name: a.name, exchange: a.exchange, tradable: a.tradable, fractionable: a.fractionable }));
  }

  async getLogo(symbol: string): Promise<{ contentType: string; body: Buffer } | null> {
    if (!this.hasKeys) return null;
    const res = await fetchWithTimeout(
      `${this.cfg.ALPACA_DATA_URL}/v1beta1/logos/${encodeURIComponent(symbol)}?placeholder=false`,
      { headers: { ...this.headers, Accept: 'image/*' } },
    );
    if (!res.ok) return null;
    return { contentType: res.headers.get('content-type') ?? 'image/png', body: Buffer.from(await res.arrayBuffer()) };
  }

  async getCalendar(start: string, end: string) {
    if (!this.hasKeys) return [];
    const rows = await getJson<Array<{ date: string; open: string; close: string; session_open: string; session_close: string }>>(
      `${this.cfg.ALPACA_TRADING_URL}/v2/calendar?start=${start}&end=${end}`, this.headers,
    );
    return rows.map((r) => ({
      date: r.date, open: hhmm(r.open), close: hhmm(r.close), preOpen: hhmm(r.session_open), postClose: hhmm(r.session_close),
    }));
  }

  createStream(handlers: StreamHandlers): MarketStream | null {
    if (!this.hasKeys) return null;
    return new AlpacaStream(`${this.cfg.ALPACA_STREAM_URL}/v2/${this.feed}`, this.headers, handlers);
  }
}

class AlpacaStream implements MarketStream {
  private ws: WebSocket | null = null;
  private symbols = new Set<string>();
  private subscribed = new Set<string>();
  private authed = false;
  private attempt = 0;
  private closed = false;
  private timer: NodeJS.Timeout | null = null;
  connected = false;

  constructor(private url: string, private headers: Record<string, string>, private h: StreamHandlers) {}

  connect(): void {
    this.closed = false;
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.on('message', (raw) => this.onMessage(raw.toString()));
    ws.on('close', () => this.onClose());
    ws.on('error', (err) => this.h.onStatus({ connected: false, error: `stream error: ${err.message}` }));
  }

  private send(obj: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  private onMessage(raw: string): void {
    let msgs: Array<Record<string, any>>;
    try {
      msgs = JSON.parse(raw);
    } catch {
      return;
    }
    for (const m of Array.isArray(msgs) ? msgs : [msgs]) {
      switch (m.T) {
        case 'success':
          if (m.msg === 'connected') {
            this.send({ action: 'auth', key: this.headers['APCA-API-KEY-ID'], secret: this.headers['APCA-API-SECRET-KEY'] });
          } else if (m.msg === 'authenticated') {
            this.authed = true;
            this.connected = true;
            this.attempt = 0;
            this.subscribed.clear();
            this.h.onStatus({ connected: true });
            this.sync();
          }
          break;
        case 'error':
          this.h.onStatus({ connected: false, error: `Alpaca stream error ${m.code}: ${m.msg}` });
          // 406 = connection limit exceeded (another connection uses this key)
          break;
        case 't':
          this.h.onEvent({ kind: 'trade', symbol: m.S, price: m.p, size: m.s, time: Date.parse(m.t) });
          break;
        case 'q':
          if (m.bp > 0 && m.ap > 0) {
            this.h.onEvent({ kind: 'quote', symbol: m.S, bid: m.bp, ask: m.ap, bidSize: m.bs, askSize: m.as, time: Date.parse(m.t) });
          }
          break;
        case 'd':
          this.h.onEvent({ kind: 'daybar', symbol: m.S, open: m.o, high: m.h, low: m.l, close: m.c, volume: m.v, time: Date.parse(m.t) });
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
    const delay = backoff(this.attempt++);
    this.timer = setTimeout(() => this.connect(), delay);
  }

  setSymbols(symbols: string[]): void {
    this.symbols = new Set(symbols);
    this.sync();
  }

  private sync(): void {
    if (!this.authed) return;
    const add = [...this.symbols].filter((s) => !this.subscribed.has(s));
    const remove = [...this.subscribed].filter((s) => !this.symbols.has(s));
    if (add.length) this.send({ action: 'subscribe', trades: add, quotes: add, dailyBars: add });
    if (remove.length) this.send({ action: 'unsubscribe', trades: remove, quotes: remove, dailyBars: remove });
    for (const s of add) this.subscribed.add(s);
    for (const s of remove) this.subscribed.delete(s);
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
  }
}

export { ProviderError };
