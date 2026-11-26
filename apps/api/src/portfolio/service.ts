import Decimal from 'decimal.js';
import type { Holding, PerformancePoint, PortfolioSummary, Quote } from '@stocksprout/shared';
import { popularRef } from '@stocksprout/shared';
import type { Db } from '../db/pool.js';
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
  constructor(private db: Db, private market: MarketDataService, private now: () => number = Date.now) {}

  private async quotes(symbols: string[]): Promise<Map<string, Quote>> {
    if (!symbols.length) return new Map();
    try {
      return await this.market.getQuotes(symbols, 10_000);
    } catch {
      return new Map();
    }
  }

  async summary(userId: string): Promise<PortfolioSummary> {
    const acct = (await this.db.query('SELECT * FROM accounts WHERE user_id = $1', [userId])).rows[0];
    if (!acct) throw new Error('no account');
    const positions = (await this.db.query('SELECT * FROM positions WHERE account_id = $1 ORDER BY symbol', [acct.id])).rows;

    const sessionDate = this.market.sessionDate(new Date(this.now()));
    const dayStart = etToUtc(sessionDate, 0);
    const resetToday = new Date(acct.epoch_started_at) >= dayStart;
    const todays = resetToday
      ? []
      : (await this.db.query(
          `SELECT kind, symbol, quantity, amount, price FROM ledger_entries WHERE account_id = $1 AND epoch = $2 AND created_at >= $3 AND kind IN ('buy','sell')`,
          [acct.id, acct.epoch, dayStart],
        )).rows;
    const realizedRow = (await this.db.query(
      'SELECT COALESCE(sum(realized_pl), 0) AS r FROM ledger_entries WHERE account_id = $1 AND epoch = $2', [acct.id, acct.epoch],
    )).rows[0];

    const symbols = [...new Set([...positions.map((p) => p.symbol), ...todays.map((t) => t.symbol)])];
    const quotes = await this.quotes(symbols);
    const cash = new Decimal(acct.cash);
    const reserved = new Decimal(acct.reserved_cash);
    const starting = new Decimal(acct.starting_balance);

    // Reconstruct holdings & cash at the start of the session from today's ledger.
    let cashStart = resetToday ? starting : cash;
    const qtyStart = new Map<string, Decimal>(positions.map((p) => [p.symbol, new Decimal(p.quantity)]));
    if (!resetToday) {
      for (const t of todays) {
        cashStart = cashStart.minus(t.amount);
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
      const basis = new Decimal(p.cost_basis);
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
        openedAt: new Date(p.opened_at).toISOString(),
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
        if (pos) baseline = baseline.plus(new Decimal(pos.cost_basis).div(pos.quantity).mul(q));
      }
    }
    const dayPl = total.minus(baseline);

    return {
      accountId: acct.id,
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
      realizedPl: r2(new Decimal(realizedRow.r)),
      holdings: rows.sort((a, b) => b.marketValue - a.marketValue),
      pricesAsOf: pricesAsOf ? new Date(pricesAsOf).toISOString() : null,
      missingPrices: missing,
      feed: this.market.feed,
    };
  }

  /** Total value for many accounts at once (leaderboards, snapshots). */
  async valueAccounts(accountIds: string[]): Promise<Map<string, { total: Decimal; cash: Decimal; starting: Decimal; holdings: number; epoch: number; epochStartedAt: Date }>> {
    const out = new Map<string, { total: Decimal; cash: Decimal; starting: Decimal; holdings: number; epoch: number; epochStartedAt: Date }>();
    if (!accountIds.length) return out;
    const accts = (await this.db.query('SELECT * FROM accounts WHERE id = ANY($1)', [accountIds])).rows;
    const pos = (await this.db.query('SELECT * FROM positions WHERE account_id = ANY($1)', [accountIds])).rows;
    const quotes = await this.quotes([...new Set(pos.map((p) => p.symbol))]);
    for (const a of accts) {
      out.set(a.id, { total: new Decimal(a.cash), cash: new Decimal(a.cash), starting: new Decimal(a.starting_balance), holdings: 0, epoch: a.epoch, epochStartedAt: new Date(a.epoch_started_at) });
    }
    for (const p of pos) {
      const e = out.get(p.account_id)!;
      const px = quotes.get(p.symbol)?.price;
      const value = px ? new Decimal(p.quantity).mul(px) : new Decimal(p.cost_basis);
      e.total = e.total.plus(value);
      e.holdings++;
    }
    return out;
  }

  async performance(userId: string): Promise<PerformancePoint[]> {
    const acct = (await this.db.query('SELECT * FROM accounts WHERE user_id = $1', [userId])).rows[0];
    const snaps = (await this.db.query(
      'SELECT trade_date, total_value FROM portfolio_snapshots WHERE account_id = $1 AND epoch = $2 ORDER BY trade_date', [acct.id, acct.epoch],
    )).rows;
    const points: PerformancePoint[] = [];
    const startDate = etDate(new Date(acct.epoch_started_at));
    if (!snaps.length || snaps[0].trade_date > startDate) points.push({ date: startDate, value: Number(acct.starting_balance) });
    for (const s of snaps) points.push({ date: s.trade_date, value: Number(s.total_value) });
    const live = await this.summary(userId);
    const today = etDate(new Date(this.now()));
    const last = points[points.length - 1];
    if (last && last.date === today) last.value = live.totalValue;
    else points.push({ date: today, value: live.totalValue });
    return points;
  }

  /** Store end-of-day values for every account (called after the close). */
  async recordSnapshots(tradeDate: string): Promise<number> {
    const ids = (await this.db.query('SELECT id FROM accounts')).rows.map((r) => r.id as string);
    let n = 0;
    for (let i = 0; i < ids.length; i += 200) {
      const values = await this.valueAccounts(ids.slice(i, i + 200));
      for (const [id, v] of values) {
        await this.db.query(
          `INSERT INTO portfolio_snapshots (account_id, epoch, trade_date, total_value, cash) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (account_id, epoch, trade_date) DO UPDATE SET total_value = EXCLUDED.total_value, cash = EXCLUDED.cash, created_at = now()`,
          [id, v.epoch, tradeDate, v.total.toDecimalPlaces(4).toString(), v.cash.toString()],
        );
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
