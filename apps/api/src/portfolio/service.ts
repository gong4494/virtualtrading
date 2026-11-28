import Decimal from 'decimal.js';
import type { Holding, PerformancePoint, PortfolioSummary, Quote } from '@stocksprout/shared';
import { popularRef } from '@stocksprout/shared';
import { idPrefix, type Ddb } from '../db/dynamo.js';
import { ALL_ACCOUNTS, K, type AccountRec, type LedgerRec, type PositionRec } from '../db/model.js';
import { etDate, etParts, etToUtc } from '../market/calendar.js';
import type { MarketDataService } from '../market/service.js';

type Row = Record<string, any>;
const r2 = (d: Decimal) => Number(d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
const pct = (num: Decimal, den: Decimal) => (den.isZero() ? 0 : Number(num.div(den).mul(100).toDecimalPlaces(3)));

/**
 * Portfolio valuation. All numbers are computed on the server from the ledger,
 * positions and live provider quotes — never from client-side values.
 */
export class PortfolioService {
  constructor(private ddb: Ddb, private market: MarketDataService, private now: () => number = Date.now) {}

  private async quotes(symbols: string[]): Promise<Map<string, Quote>> {
    if (!symbols.length) return new Map();
    try {
      return await this.market.getQuotes(symbols, 10_000);
    } catch {
      return new Map();
    }
  }

  async summary(userId: string): Promise<PortfolioSummary> {
    const acct = await this.ddb.get<AccountRec>(K.account(userId).PK, 'META');
    if (!acct) throw new Error('no account');
    const positions = await this.ddb.queryPrefix<PositionRec>(`ACCT#${userId}`, 'POS#');

    const sessionDate = this.market.sessionDate(new Date(this.now()));
    const dayStart = etToUtc(sessionDate, 0);
    const resetToday = new Date(acct.epochStartedAt) >= dayStart;
    const todays = resetToday
      ? []
      : (await this.ddb.query<LedgerRec>({
          KeyConditionExpression: 'PK = :pk AND SK BETWEEN :a AND :b',
          FilterExpression: 'epoch = :e AND (kind = :buy OR kind = :sell)',
          ExpressionAttributeValues: { ':pk': `ACCT#${userId}`, ':a': `LED#${idPrefix(dayStart.getTime())}`, ':b': 'LED#~', ':e': acct.epoch, ':buy': 'buy', ':sell': 'sell' },
        }));

    const symbols = [...new Set([...positions.map((p) => p.symbol), ...todays.map((t) => t.symbol!).filter(Boolean)])];
    const quotes = await this.quotes(symbols);
    const cash = new Decimal(acct.cash);
    const reserved = new Decimal(acct.reservedCash);
    const starting = new Decimal(acct.startingBalance);

    // Reconstruct holdings & cash at the start of the session from today's ledger.
    let cashStart = resetToday ? starting : cash;
    const qtyStart = new Map<string, Decimal>(positions.map((p) => [p.symbol, new Decimal(p.quantity)]));
    if (!resetToday) {
      for (const t of todays) {
        cashStart = cashStart.minus(t.amount);
        if (!t.symbol || !t.quantity) continue;
        const q = new Decimal(t.quantity);
        const cur = qtyStart.get(t.symbol) ?? new Decimal(0);
        qtyStart.set(t.symbol, t.kind === 'buy' ? cur.minus(q) : cur.plus(q));
      }
    } else {
      qtyStart.clear();
    }

    let holdingsValue = new Decimal(0);
    let invested = new Decimal(0);
    const missing: string[] = [];
    let pricesAsOf: number | null = null;
    const rows: Holding[] = [];
    for (const p of positions) {
      const q = quotes.get(p.symbol);
      const qty = new Decimal(p.quantity);
      const basis = new Decimal(p.costBasis);
      const avg = qty.isZero() ? new Decimal(0) : basis.div(qty);
      const price = q?.price ?? null;
      if (price === null) missing.push(p.symbol);
      const px = price !== null ? new Decimal(price) : avg; // fall back to cost so totals stay sane (flagged in UI)
      const mv = qty.mul(px);
      holdingsValue = holdingsValue.plus(mv);
      invested = invested.plus(basis);
      const startQty = Decimal.max(0, Decimal.min(qtyStart.get(p.symbol) ?? 0, qty));
      const prev = q?.prevClose ? new Decimal(q.prevClose) : px;
      const dayPl = startQty.mul(px.minus(prev)).plus(qty.minus(startQty).mul(px.minus(avg)));
      if (q?.updatedAt) pricesAsOf = Math.max(pricesAsOf ?? 0, Date.parse(q.updatedAt));
      rows.push({
        symbol: p.symbol,
        name: popularRef(p.symbol)?.name ?? p.symbol,
        quantity: Number(qty),
        avgCost: Number(avg.toDecimalPlaces(4)),
        costBasis: r2(basis),
        price,
        prevClose: q?.prevClose ?? null,
        marketValue: r2(mv),
        unrealizedPl: r2(mv.minus(basis)),
        unrealizedPlPct: pct(mv.minus(basis), basis),
        dayPl: r2(dayPl),
        allocationPct: 0,
        openedAt: p.openedAt,
        priceUpdatedAt: q?.updatedAt ?? null,
      });
    }
    const total = cash.plus(holdingsValue);
    for (const h of rows) h.allocationPct = total.isZero() ? 0 : Number(new Decimal(h.marketValue).div(total).mul(100).toDecimalPlaces(2));

    let baseline = cashStart;
    for (const [sym, q] of qtyStart) {
      if (q.lte(0)) continue;
      const quote = quotes.get(sym);
      const prev = quote?.prevClose ?? quote?.price;
      if (prev) baseline = baseline.plus(q.mul(prev));
      else {
        const pos = positions.find((p) => p.symbol === sym);
        if (pos) baseline = baseline.plus(new Decimal(pos.costBasis).div(pos.quantity).mul(q));
      }
    }
    const dayPl = total.minus(baseline);

    return {
      accountId: acct.userId,
      startingBalance: r2(starting),
      cash: r2(cash),
      reservedCash: r2(reserved),
      buyingPower: r2(cash.minus(reserved)),
      investedCost: r2(invested),
      holdingsValue: r2(holdingsValue),
      totalValue: r2(total),
      totalPl: r2(total.minus(starting)),
      totalReturnPct: pct(total.minus(starting), starting),
      dayPl: r2(dayPl),
      dayPlPct: pct(dayPl, baseline),
      realizedPl: r2(new Decimal(acct.realizedPl ?? 0)),
      holdings: rows.sort((a, b) => b.marketValue - a.marketValue),
      pricesAsOf: pricesAsOf ? new Date(pricesAsOf).toISOString() : null,
      missingPrices: missing,
      feed: this.market.feed,
    };
  }

  /** Total value for many accounts at once (leaderboards, snapshots). Keys are user ids. */
  async valueAccounts(userIds: string[]): Promise<Map<string, { total: Decimal; cash: Decimal; starting: Decimal; holdings: number; epoch: number; epochStartedAt: Date }>> {
    const out = new Map<string, { total: Decimal; cash: Decimal; starting: Decimal; holdings: number; epoch: number; epochStartedAt: Date }>();
    if (!userIds.length) return out;
    const loaded = await Promise.all(userIds.map(async (id) => ({
      acct: await this.ddb.get<AccountRec>(K.account(id).PK, 'META', false),
      pos: await this.ddb.queryPrefix<PositionRec>(`ACCT#${id}`, 'POS#'),
    })));
    const quotes = await this.quotes([...new Set(loaded.flatMap((l) => l.pos.map((p) => p.symbol)))]);
    for (const { acct, pos } of loaded) {
      if (!acct) continue;
      let total = new Decimal(acct.cash);
      for (const p of pos) {
        const px = quotes.get(p.symbol)?.price;
        total = total.plus(px ? new Decimal(p.quantity).mul(px) : new Decimal(p.costBasis));
      }
      out.set(acct.userId, { total, cash: new Decimal(acct.cash), starting: new Decimal(acct.startingBalance), holdings: pos.length, epoch: acct.epoch, epochStartedAt: new Date(acct.epochStartedAt) });
    }
    return out;
  }

  async performance(userId: string): Promise<PerformancePoint[]> {
    const acct = (await this.ddb.get<AccountRec>(K.account(userId).PK, 'META'))!;
    const snaps = await this.ddb.queryPrefix<{ date: string; totalValue: string }>(`ACCT#${userId}`, K.snapPrefix(acct.epoch));
    const points: PerformancePoint[] = [];
    const startDate = etDate(new Date(acct.epochStartedAt));
    if (!snaps.length || snaps[0]!.date > startDate) points.push({ date: startDate, value: Number(acct.startingBalance) });
    for (const s of snaps) points.push({ date: s.date, value: Number(s.totalValue) });
    const live = await this.summary(userId);
    const today = etDate(new Date(this.now()));
    const last = points[points.length - 1];
    if (last && last.date === today) last.value = live.totalValue;
    else points.push({ date: today, value: live.totalValue });
    return points;
  }

  /** Store end-of-day values for every account (called after the close). */
  async recordSnapshots(tradeDate: string): Promise<number> {
    const ids = (await this.ddb.query<{ userId: string }>({ IndexName: 'GSI2', KeyConditionExpression: 'GSI2PK = :p', ExpressionAttributeValues: { ':p': ALL_ACCOUNTS } })).map((a) => a.userId);
    let n = 0;
    for (let i = 0; i < ids.length; i += 50) {
      const values = await this.valueAccounts(ids.slice(i, i + 50));
      for (const [id, v] of values) {
        await this.ddb.put({ ...K.snapshot(id, v.epoch, tradeDate), date: tradeDate, epoch: v.epoch, totalValue: v.total.toDecimalPlaces(4).toString(), cash: v.cash.toString(), createdAt: new Date(this.now()).toISOString() });
        n++;
      }
    }
    return n;
  }

  /** Scheduler hook: once per trading day, shortly after the close, snapshot all accounts. */
  private lastSnapshotDate: string | null = null;
  async maybeSnapshot(): Promise<void> {
    const now = new Date(this.now());
    const { date, minutes } = etParts(now);
    const hours = this.market.calendar.hours(date);
    if (!hours || minutes < hours.close + 5 || this.lastSnapshotDate === date || !this.market.feed.verified) return;
    await this.recordSnapshots(date);
    this.lastSnapshotDate = date;
  }
}
