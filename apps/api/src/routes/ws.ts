import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { SYMBOL_RE, type ClientMessage, type Quote, type ServerMessage } from '@stocksprout/shared';
import type { AppContext } from '../context.js';

interface Client {
  ws: WebSocket;
  userId: string;
  symbols: Set<string>;
  alive: boolean;
}

/**
 * Browser WebSocket gateway (/ws). Browsers never talk to the market data
 * provider: they subscribe here, and the server fans out the single upstream
 * stream (keys stay server-side).
 */
export function registerWebSocket(app: FastifyInstance, ctx: AppContext) {
  const { market, sessions, events, cfg } = ctx;
  const bySymbol = new Map<string, Set<Client>>();
  const byUser = new Map<string, Set<Client>>();
  const all = new Set<Client>();

  const send = (c: Client, msg: ServerMessage) => {
    if (c.ws.readyState === 1) c.ws.send(JSON.stringify(msg));
  };

  market.on('quote', (quote: Quote) => {
    for (const c of bySymbol.get(quote.symbol) ?? []) send(c, { type: 'quote', quote });
  });
  market.on('feed', (feed) => all.forEach((c) => send(c, { type: 'feed', feed })));
  market.on('market', (m) => all.forEach((c) => send(c, { type: 'market', market: m })));
  events.on('order', ({ userId, order }) => byUser.get(userId)?.forEach((c) => send(c, { type: 'order', order })));

  const heartbeat = setInterval(() => {
    for (const c of all) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
  }, 25_000);
  app.addHook('onClose', async () => clearInterval(heartbeat));

  app.get('/ws', { websocket: true }, async (socket, req) => {
    const origin = req.headers.origin;
    if (origin && cfg.NODE_ENV === 'production' && origin !== cfg.PUBLIC_ORIGIN) {
      socket.close(4403, 'origin not allowed');
      return;
    }
    // Attach the listener immediately and buffer messages until the session is
    // resolved; otherwise a subscribe sent right after connecting would be lost.
    const pending: string[] = [];
    let onMessage: ((raw: string) => Promise<void>) | null = null;
    socket.on('message', (raw) => {
      const text = raw.toString();
      if (onMessage) void onMessage(text);
      else if (pending.length < 20) pending.push(text);
    });
    const user = await sessions.resolve(req, null);
    if (!user) {
      socket.close(4401, 'unauthenticated');
      return;
    }
    const client: Client = { ws: socket, userId: user.id, symbols: new Set(), alive: true };
    all.add(client);
    if (!byUser.has(user.id)) byUser.set(user.id, new Set());
    byUser.get(user.id)!.add(client);
    send(client, { type: 'hello', feed: market.feed, market: market.marketStatus() });

    socket.on('pong', () => (client.alive = true));
    onMessage = async (raw: string) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      client.alive = true;
      if (msg.type === 'ping') return send(client, { type: 'pong' });
      if (msg.type !== 'subscribe' && msg.type !== 'unsubscribe') return;
      const symbols = (Array.isArray(msg.symbols) ? msg.symbols : [])
        .map((s) => String(s).toUpperCase()).filter((s) => SYMBOL_RE.test(s)).slice(0, 60);
      if (msg.type === 'subscribe') {
        const added = symbols.filter((s) => !client.symbols.has(s)).slice(0, Math.max(0, 60 - client.symbols.size));
        for (const s of added) {
          client.symbols.add(s);
          if (!bySymbol.has(s)) bySymbol.set(s, new Set());
          bySymbol.get(s)!.add(client);
        }
        market.addInterest(added);
        if (added.length && market.feed.verified) {
          const quotes = await market.getQuotes(added).catch(() => new Map<string, Quote>());
          for (const q of quotes.values()) send(client, { type: 'quote', quote: q });
        }
      } else {
        const removed = symbols.filter((s) => client.symbols.has(s));
        for (const s of removed) {
          client.symbols.delete(s);
          bySymbol.get(s)?.delete(client);
        }
        market.removeInterest(removed);
      }
    };
    for (const m of pending.splice(0)) void onMessage(m);
    socket.on('close', () => {
      all.delete(client);
      byUser.get(user.id)?.delete(client);
      for (const s of client.symbols) bySymbol.get(s)?.delete(client);
      market.removeInterest([...client.symbols]);
    });
  });
}
