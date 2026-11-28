'use client';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { FeedInfo, MarketStatus, Order, Quote, ServerMessage } from '@stocksprout/shared';
import { api } from './api';

type Listener = () => void;

/**
 * Client for the server's /ws gateway. One socket per tab; components
 * subscribe to symbols with ref-counting, and receive live quotes, the market
 * session and the verified data-feed label.
 */
class LiveStore {
  quotes = new Map<string, Quote>();
  feed: FeedInfo | null = null;
  market: MarketStatus | null = null;
  connected = false;
  private refs = new Map<string, number>();
  private listeners = new Set<Listener>();
  private orderListeners = new Set<(o: Order) => void>();
  private ws: WebSocket | null = null;
  private attempt = 0;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pinger: ReturnType<typeof setInterval> | null = null;
  private poller: ReturnType<typeof setInterval> | null = null;
  private statusPoller: ReturnType<typeof setInterval> | null = null;
  /** 'ws' = server push over /ws; 'poll' = HTTP polling (serverless/Lambda backends). */
  mode: 'ws' | 'poll' = process.env.NEXT_PUBLIC_LIVE_MODE === 'poll' ? 'poll' : 'ws';

  start() {
    this.stopped = false;
    if (this.mode === 'poll') this.startPolling();
    else this.connect();
    // Seed status quickly over HTTP (also works if WebSockets are blocked).
    api<{ market: MarketStatus; feed: FeedInfo }>('/api/market/status').then((r) => {
      this.market = r.market;
      this.feed ??= r.feed;
      this.emit();
    }).catch(() => undefined);
  }

  /** Poll fresh quotes for every subscribed symbol (every 3 s while the tab is visible). */
  private startPolling() {
    if (this.poller) return;
    const pollQuotes = async () => {
      if (this.stopped || (typeof document !== 'undefined' && document.hidden)) return;
      const symbols = [...this.refs.keys()].slice(0, 60);
      if (!symbols.length) return;
      try {
        const r = await api<{ quotes: Quote[]; feed: FeedInfo }>(`/api/stocks/quotes?symbols=${symbols.join(',')}`);
        for (const q of r.quotes) this.quotes.set(q.symbol, q);
        this.feed = r.feed;
        this.connected = true;
      } catch {
        this.connected = false;
      }
      this.emit();
    };
    const pollStatus = () => api<{ market: MarketStatus; feed: FeedInfo }>('/api/market/status').then((r) => {
      this.market = r.market;
      this.feed = r.feed;
      this.emit();
    }).catch(() => undefined);
    this.poller = setInterval(() => void pollQuotes(), 3000);
    this.statusPoller = setInterval(() => void pollStatus(), 60_000);
    this.kickPoll = () => void pollQuotes();
  }

  private kickPoll: (() => void) | null = null;

  stop() {
    this.stopped = true;
    if (this.poller) clearInterval(this.poller);
    if (this.statusPoller) clearInterval(this.statusPoller);
    this.poller = this.statusPoller = null;
    if (this.timer) clearTimeout(this.timer);
    if (this.pinger) clearInterval(this.pinger);
    this.ws?.close();
  }

  private url() {
    const env = process.env.NEXT_PUBLIC_WS_URL;
    if (env) return env;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  private connect() {
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.attempt = 0;
      const symbols = [...this.refs.keys()];
      if (symbols.length) this.send({ type: 'subscribe', symbols });
      this.pinger = setInterval(() => this.send({ type: 'ping' }), 30_000);
      this.emit();
    };
    ws.onmessage = (ev) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === 'quote') this.quotes.set(msg.quote.symbol, msg.quote);
      else if (msg.type === 'hello') {
        this.feed = msg.feed;
        this.market = msg.market;
      } else if (msg.type === 'feed') this.feed = msg.feed;
      else if (msg.type === 'market') this.market = msg.market;
      else if (msg.type === 'order') this.orderListeners.forEach((l) => l(msg.order));
      this.emit();
    };
    ws.onclose = (ev) => {
      this.connected = false;
      if (this.pinger) clearInterval(this.pinger);
      this.emit();
      if (this.stopped || ev.code === 4401) return;
      if (this.attempt >= 2) {
        // WebSockets unavailable (e.g. serverless backend or blocked by a network): poll instead.
        this.mode = 'poll';
        this.startPolling();
        return;
      }
      const delay = Math.min(30_000, 1000 * 2 ** this.attempt++) * (0.5 + Math.random() / 2);
      this.timer = setTimeout(() => this.connect(), delay);
    };
  }

  private send(m: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  subscribe(symbols: string[]) {
    const fresh = symbols.filter((s) => {
      const n = this.refs.get(s) ?? 0;
      this.refs.set(s, n + 1);
      return n === 0;
    });
    if (fresh.length) {
      this.send({ type: 'subscribe', symbols: fresh });
      if (this.mode === 'poll') setTimeout(() => this.kickPoll?.(), 50);
    }
    return () => {
      const gone = symbols.filter((s) => {
        const n = (this.refs.get(s) ?? 1) - 1;
        if (n <= 0) this.refs.delete(s);
        else this.refs.set(s, n);
        return n <= 0;
      });
      if (gone.length) this.send({ type: 'unsubscribe', symbols: gone });
    };
  }

  seed(quotes: Array<Quote | null | undefined>) {
    let changed = false;
    for (const q of quotes) {
      if (!q) continue;
      const cur = this.quotes.get(q.symbol);
      if (!cur || Date.parse(q.updatedAt) > Date.parse(cur.updatedAt)) {
        this.quotes.set(q.symbol, q);
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  onChange(l: Listener) {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  }

  onOrder(l: (o: Order) => void) {
    this.orderListeners.add(l);
    return () => void this.orderListeners.delete(l);
  }

  private emit() {
    this.listeners.forEach((l) => l());
  }
}

const Ctx = createContext<LiveStore | null>(null);

export function LiveProvider({ children }: { children: ReactNode }) {
  const store = useMemo(() => new LiveStore(), []);
  useEffect(() => {
    store.start();
    return () => store.stop();
  }, [store]);
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('LiveProvider missing');
  return s;
}

function useVersion(store: LiveStore) {
  const [, setV] = useState(0);
  useEffect(() => store.onChange(() => setV((v) => v + 1)), [store]);
}

/** Live quotes for symbols. Pass server-fetched quotes as `seed` for instant render. */
export function useQuotes(symbols: string[], seed?: Array<Quote | null | undefined>): Record<string, Quote | undefined> {
  const store = useStore();
  useVersion(store);
  const key = [...new Set(symbols)].sort().join(',');
  useEffect(() => {
    if (!key) return;
    return store.subscribe(key.split(','));
  }, [key, store]);
  useEffect(() => {
    if (seed) store.seed(seed);
  }, [seed, store]);
  const out: Record<string, Quote | undefined> = {};
  for (const s of symbols) {
    const live = store.quotes.get(s);
    const seeded = seed?.find((q) => q?.symbol === s) ?? undefined;
    out[s] = live && (!seeded || Date.parse(live.updatedAt) >= Date.parse(seeded.updatedAt)) ? live : seeded ?? live;
  }
  return out;
}

export function useQuote(symbol: string | null, seed?: Quote | null): Quote | undefined {
  const seeds = useMemo(() => (seed ? [seed] : undefined), [seed]);
  return useQuotes(symbol ? [symbol] : [], seeds)[symbol ?? ''];
}

export function useFeed(): { feed: FeedInfo | null; market: MarketStatus | null; connected: boolean } {
  const store = useStore();
  useVersion(store);
  return { feed: store.feed, market: store.market, connected: store.connected };
}

export function useOrderEvents(cb: (o: Order) => void) {
  const store = useStore();
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => store.onOrder((o) => ref.current(o)), [store]);
}

/** Flash green/red when a number changes. */
export function useFlash(value: number | null | undefined): string {
  const prev = useRef(value);
  const [cls, setCls] = useState('');
  useEffect(() => {
    if (value === null || value === undefined || prev.current === null || prev.current === undefined) {
      prev.current = value;
      return;
    }
    if (value !== prev.current) {
      setCls(value > prev.current ? 'flash-up' : 'flash-down');
      prev.current = value;
      const t = setTimeout(() => setCls(''), 900);
      return () => clearTimeout(t);
    }
  }, [value]);
  return cls;
}
