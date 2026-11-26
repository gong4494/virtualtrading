import Decimal from 'decimal.js';
import { SYMBOL_RE, type Order, type OrderSide, type OrderType, type Quote, type TimeInForce } from '@stocksprout/shared';
import type { Config } from '../config.js';
import { withTx, type Db, type Tx } from '../db/pool.js';
import { AppError } from '../lib/errors.js';
import type { AppEvents } from '../lib/events.js';
import { etDate, etToUtc } from '../market/calendar.js';
import { MarketDataUnavailableError, type MarketDataService } from '../market/service.js';
import { cents, executionPrice, limitFill, shares, type ExecutionAssumptions } from './pricing.js';

export interface PlaceOrderInput {
  symbol: string;
  side: OrderSide;
  type: OrderType;
  quantity?: string | number | null;
  notional?: string | number | null;
  limitPrice?: string | number | null;
  timeInForce?: TimeInForce;
  clientOrderId: string;
}

export interface PlaceOrderResult {
  order: Order;
  duplicate: boolean;
}

/** Business-rule rejection (recorded on the order and shown to the child). */
export class OrderRejected extends AppError {
  constructor(code: string, message: string, readonly order?: Order) {
    super(422, code, message);
  }
}

type Row = Record<string, any>;

class RejectSignal extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

const num = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v));

export function toOrder(r: Row): Order {
  return {
    id: r.id,
    clientOrderId: r.client_order_id,
    symbol: r.symbol,
    side: r.side,
    type: r.type,
    timeInForce: r.time_in_force,
    quantity: num(r.quantity),
    notional: num(r.notional),
    limitPrice: num(r.limit_price),
    status: r.status,
    rejectReason: r.reject_reason,
    filledQuantity: Number(r.filled_qty),
    filledAvgPrice: num(r.filled_avg_price),
    filledAt: r.filled_at ? new Date(r.filled_at).toISOString() : null,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

function quoteAudit(q: Quote, basis?: string) {
  return { price: q.price, bid: q.bid, ask: q.ask, lastTradeAt: q.lastTradeAt, quoteAt: q.quoteAt, feed: q.feed, delayed: q.delayed, basis };
}

/**
 * The paper-trading engine. The database is the source of truth: every order is
 * validated and executed server-side inside a transaction that locks the
 * account row, so concurrent requests for the same account are serialised and
 * balances can never go negative.
 */
export class TradingEngine {
  readonly assumptions: ExecutionAssumptions;

  constructor(
    private db: Db,
    private market: MarketDataService,
    private cfg: Pick<Config, 'EXEC_SLIPPAGE_BPS' | 'EXEC_DEFAULT_SPREAD_BPS' | 'EXEC_MAX_SPREAD_PCT' | 'MAX_QUOTE_AGE_SECONDS' | 'GTC_MAX_DAYS'>,
    private events: AppEvents,
    private now: () => number = Date.now,
  ) {
    this.assumptions = {
      slippageBps: cfg.EXEC_SLIPPAGE_BPS,
      defaultSpreadBps: cfg.EXEC_DEFAULT_SPREAD_BPS,
      maxSpreadPct: cfg.EXEC_MAX_SPREAD_PCT,
    };
  }

  // ---------------------------------------------------------------- place

  async placeOrder(userId: string, input: PlaceOrderInput): Promise<PlaceOrderResult> {
    const symbol = input.symbol.trim().toUpperCase();
    if (!SYMBOL_RE.test(symbol)) throw new AppError(400, 'BAD_SYMBOL', 'That ticker symbol does not look right.');
    const tif: TimeInForce = input.type === 'market' ? 'day' : input.timeInForce ?? 'day';

    const qty = input.quantity !== undefined && input.quantity !== null && input.quantity !== '' ? new Decimal(input.quantity) : null;
    const notional = input.notional !== undefined && input.notional !== null && input.notional !== '' ? new Decimal(input.notional) : null;
    const limit = input.limitPrice !== undefined && input.limitPrice !== null && input.limitPrice !== '' ? new Decimal(input.limitPrice) : null;

    if ((qty === null) === (notional === null)) throw new AppError(400, 'BAD_ORDER', 'Choose either a number of shares or a dollar amount.');
    if (qty && (qty.lte(0) || qty.decimalPlaces() > 6)) throw new AppError(400, 'BAD_QTY', 'Shares must be more than 0 with at most 6 decimal places.');
    if (qty && qty.gt(1_000_000)) throw new AppError(400, 'BAD_QTY', 'That is too many shares for one order.');
    if (notional && (notional.lt(1) || notional.decimalPlaces() > 2)) throw new AppError(400, 'BAD_AMOUNT', 'Dollar amount must be at least $1.00.');
    if (input.type === 'limit') {
      if (!limit || limit.lte(0) || limit.decimalPlaces() > 4) throw new AppError(400, 'BAD_LIMIT', 'Enter a limit price greater than $0.');
      if (!qty) throw new AppError(400, 'BAD_ORDER', 'Limit orders use a number of shares.');
    }

    const account = await this.accountFor(userId);

    // Fast idempotency path: the same clientOrderId always returns the original order.
    const existing = await this.db.query('SELECT * FROM orders WHERE account_id = $1 AND client_order_id = $2', [account.id, input.clientOrderId]);
    if (existing.rows[0]) return { order: toOrder(existing.rows[0]), duplicate: true };

    const asset = await this.market.getAsset(symbol).catch((e) => {
      if (e instanceof MarketDataUnavailableError) throw new AppError(503, 'MARKET_DATA_UNAVAILABLE', e.message);
      throw e;
    });
    if (!asset || !asset.tradable) throw new AppError(400, 'NOT_TRADABLE', `${symbol} is not a US stock we can trade.`);
    const fractional = (qty && !qty.isInteger()) || notional !== null;
    if (fractional && !asset.fractionable) {
      throw new AppError(400, 'NOT_FRACTIONABLE', `${symbol} can only be traded in whole shares.`);
    }

    const status = this.market.marketStatus();
    let quote: Quote | null = null;
    let quoteError: string | null = null;
    try {
      quote = await this.market.getExecutionQuote(symbol);
    } catch (e) {
      if (e instanceof MarketDataUnavailableError) quoteError = e.message;
      else throw e;
    }

    return withTx(this.db, async (tx) => {
      const acct = await this.lockAccount(tx, account.id);
      const settings = await this.childSettings(tx, userId);

      const inserted = await tx.query(
        `INSERT INTO orders (account_id, epoch, client_order_id, symbol, side, type, time_in_force, quantity, notional, limit_price, status, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'open',$11,$11)
         ON CONFLICT (account_id, client_order_id) DO NOTHING RETURNING *`,
        [acct.id, acct.epoch, input.clientOrderId, symbol, input.side, input.type, tif, qty?.toString() ?? null, notional?.toString() ?? null, limit?.toString() ?? null, new Date(this.now())],
      );
      if (!inserted.rows[0]) {
        const dup = await tx.query('SELECT * FROM orders WHERE account_id = $1 AND client_order_id = $2', [acct.id, input.clientOrderId]);
        return { order: toOrder(dup.rows[0]), duplicate: true };
      }
      const order = inserted.rows[0] as Row;

      const reject = async (code: string, message: string): Promise<never> => {
        throw new RejectSignal(code, message);
      };
      try {

      if (settings && !settings.trading_enabled) await reject('TRADING_PAUSED', 'A parent has paused trading on this account.');
      if (settings) {
        const startOfDay = etToUtc(etDate(new Date(this.now())), 0);
        const count = await tx.query(
          `SELECT count(*)::int AS n FROM orders WHERE account_id = $1 AND created_at >= $2 AND status <> 'rejected' AND id <> $3`,
          [acct.id, startOfDay, order.id],
        );
        if (count.rows[0].n >= settings.daily_trade_limit) {
          await reject('DAILY_LIMIT', `You have reached today's limit of ${settings.daily_trade_limit} orders. Great investors are patient — try again tomorrow!`);
        }
      }
      if (!quote) await reject('NO_QUOTE', quoteError ?? `No market price is available for ${symbol} right now.`);
      const q = quote!;
      const maxOrder = settings?.max_order_value ? new Decimal(settings.max_order_value) : null;
      const cash = new Decimal(acct.cash);
      const buyingPower = cash.minus(acct.reserved_cash);

      if (input.type === 'market') {
        if (status.session !== 'open') {
          await reject('MARKET_CLOSED',
            `The stock market is ${status.label.toLowerCase()} right now. Market orders run during regular hours (9:30 AM – 4:00 PM Eastern). You can place a limit order instead and it will wait for the market to open.`);
        }
        const age = this.market.quoteAgeSeconds(q);
        if (age > this.cfg.MAX_QUOTE_AGE_SECONDS) {
          await reject('QUOTE_STALE', `The latest price for ${symbol} is too old to trade on. Please try again in a moment.`);
        }
        const ex = executionPrice(input.side, q, this.assumptions);
        const fillQty = qty ?? shares(notional!.div(ex.price));
        if (fillQty.lte(0)) await reject('BAD_QTY', 'That amount is too small to buy any shares.');
        const gross = cents(fillQty.mul(ex.price));
        if (maxOrder && gross.gt(maxOrder)) {
          await reject('MAX_ORDER_VALUE', `Orders are limited to ${fmtUsd(maxOrder)} each by a parent.`);
        }
        if (input.side === 'buy' && gross.gt(buyingPower)) {
          await reject('INSUFFICIENT_CASH', `Not enough virtual cash. This order costs about ${fmtUsd(gross)} but you have ${fmtUsd(buyingPower)} available.`);
        }
        if (input.side === 'sell') {
          const pos = await this.lockPosition(tx, acct.id, symbol);
          const available = pos ? new Decimal(pos.quantity).minus(pos.reserved_qty) : new Decimal(0);
          if (fillQty.gt(available)) {
            await reject('INSUFFICIENT_SHARES', available.gt(0)
              ? `You can sell up to ${available.toString()} shares of ${symbol}.`
              : `You do not own any shares of ${symbol} to sell.`);
          }
        }
        const filled = await this.applyFill(tx, acct, order, fillQty, ex.price, quoteAudit(q, ex.basis));
        return { order: filled, duplicate: false };
      }

      // ---- limit order: validate, reserve, leave open
      const ref = new Decimal(q.price!);
      if (limit!.lt(ref.mul(0.5)) || limit!.gt(ref.mul(1.5))) {
        await reject('LIMIT_FAR', `Your limit price is very far from today's price of ${fmtUsd(ref)}. Double-check it!`);
      }
      let reserved: Decimal;
      if (input.side === 'buy') {
        reserved = cents(qty!.mul(limit!));
        if (maxOrder && reserved.gt(maxOrder)) await reject('MAX_ORDER_VALUE', `Orders are limited to ${fmtUsd(maxOrder)} each by a parent.`);
        if (reserved.gt(buyingPower)) {
          await reject('INSUFFICIENT_CASH', `Not enough virtual cash. This order needs ${fmtUsd(reserved)} but you have ${fmtUsd(buyingPower)} available.`);
        }
        await tx.query('UPDATE accounts SET reserved_cash = reserved_cash + $2, updated_at = now() WHERE id = $1', [acct.id, reserved.toString()]);
      } else {
        const pos = await this.lockPosition(tx, acct.id, symbol);
        const available = pos ? new Decimal(pos.quantity).minus(pos.reserved_qty) : new Decimal(0);
        if (qty!.gt(available)) {
          await reject('INSUFFICIENT_SHARES', available.gt(0)
            ? `You can sell up to ${available.toString()} shares of ${symbol}.`
            : `You do not own any shares of ${symbol} to sell.`);
        }
        reserved = qty!;
        await tx.query('UPDATE positions SET reserved_qty = reserved_qty + $3, updated_at = now() WHERE account_id = $1 AND symbol = $2', [acct.id, symbol, qty!.toString()]);
      }
      const r = await tx.query(
        `UPDATE orders SET reserved_amount = $2, expires_at = $3, quote_snapshot = $4, updated_at = now() WHERE id = $1 RETURNING *`,
        [order.id, reserved.toString(), this.expiryFor(tif), JSON.stringify(quoteAudit(q))],
      );
      return { order: toOrder(r.rows[0]), duplicate: false };
      } catch (e) {
        if (!(e instanceof RejectSignal)) throw e;
        // Rejections are committed so every attempt is in the audit trail.
        const r = await tx.query(
          `UPDATE orders SET status = 'rejected', reject_reason = $2, quote_snapshot = $3, updated_at = now() WHERE id = $1 RETURNING *`,
          [order.id, e.message, quote ? JSON.stringify(quoteAudit(quote)) : null],
        );
        return { order: toOrder(r.rows[0]), duplicate: false, rejected: { code: e.code } };
      }
    }).then(async (res: PlaceOrderResult & { rejected?: { code: string } }) => {
      if (res.rejected) throw new OrderRejected(res.rejected.code, res.order.rejectReason ?? 'Order rejected', res.order);
      if (!res.duplicate) {
        if (res.order.status === 'filled') this.notifyFilled(userId, res.order);
        else if (res.order.type === 'limit' && res.order.status === 'open') {
          this.events.emit('order', { userId, order: res.order });
          if (this.market.calendar.isRegularSessionOpen(new Date(this.now()))) await this.tryFillLimit(res.order.id).catch(() => undefined);
        }
      }
      return res;
    });
  }

  private notifyFilled(userId: string, order: Order) {
    this.events.emit('order', { userId, order });
    this.events.emit('activity', { userId, event: 'trade_filled', data: { orderId: order.id, type: order.type, side: order.side } });
  }

  private expiryFor(tif: TimeInForce): Date {
    const now = new Date(this.now());
    if (tif === 'gtc') return new Date(now.getTime() + this.cfg.GTC_MAX_DAYS * 86400_000);
    const cal = this.market.calendar;
    const today = etDate(now);
    const close = cal.closeOf(today);
    if (close && now < close) return close;
    return cal.closeOf(cal.nextTradingDay(today))!;
  }

  // ---------------------------------------------------------------- fill

  private async applyFill(tx: Tx, acct: Row, order: Row, qty: Decimal, price: Decimal, quoteSnap: unknown): Promise<Order> {
    const gross = cents(qty.mul(price));
    let cashDelta: Decimal;
    let realized: Decimal | null = null;
    const releaseCash = order.type === 'limit' && order.side === 'buy' ? new Decimal(order.reserved_amount) : new Decimal(0);

    if (order.side === 'buy') {
      cashDelta = gross.neg();
      await tx.query(
        `INSERT INTO positions (account_id, symbol, quantity, cost_basis, opened_at) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (account_id, symbol) DO UPDATE
           SET quantity = positions.quantity + EXCLUDED.quantity, cost_basis = positions.cost_basis + EXCLUDED.cost_basis, updated_at = now()`,
        [acct.id, order.symbol, qty.toString(), gross.toString(), new Date(this.now())],
      );
    } else {
      const pos = await this.lockPosition(tx, acct.id, order.symbol);
      if (!pos) throw new AppError(409, 'POSITION_GONE', 'Position no longer exists.');
      const held = new Decimal(pos.quantity);
      const basis = new Decimal(pos.cost_basis);
      const costPortion = qty.eq(held) ? basis : basis.mul(qty).div(held).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
      realized = gross.minus(costPortion);
      cashDelta = gross;
      const releaseQty = order.type === 'limit' ? qty : new Decimal(0);
      if (qty.eq(held)) {
        await tx.query('DELETE FROM positions WHERE account_id = $1 AND symbol = $2', [acct.id, order.symbol]);
      } else {
        await tx.query(
          `UPDATE positions SET quantity = quantity - $3, cost_basis = cost_basis - $4, reserved_qty = reserved_qty - $5, updated_at = now()
           WHERE account_id = $1 AND symbol = $2`,
          [acct.id, order.symbol, qty.toString(), costPortion.toString(), releaseQty.toString()],
        );
      }
    }

    const upd = await tx.query(
      `UPDATE accounts SET cash = cash + $2, reserved_cash = reserved_cash - $3, updated_at = now() WHERE id = $1 RETURNING cash`,
      [acct.id, cashDelta.toString(), releaseCash.toString()],
    );
    await tx.query(
      `INSERT INTO ledger_entries (account_id, epoch, order_id, kind, symbol, quantity, price, amount, cash_after, realized_pl, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [acct.id, acct.epoch, order.id, order.side, order.symbol, qty.toString(), price.toString(), cashDelta.toString(), upd.rows[0].cash, realized?.toString() ?? null, new Date(this.now())],
    );
    const r = await tx.query(
      `UPDATE orders SET status = 'filled', filled_qty = $2, filled_avg_price = $3, filled_at = $5, reserved_amount = 0,
         quote_snapshot = $4, updated_at = $5 WHERE id = $1 RETURNING *`,
      [order.id, qty.toString(), price.toString(), JSON.stringify(quoteSnap), new Date(this.now())],
    );
    return toOrder(r.rows[0]);
  }

  /** Attempt to fill one open limit order against the latest quote. */
  async tryFillLimit(orderId: string, quote?: Quote): Promise<Order | null> {
    const head = await this.db.query('SELECT o.symbol, o.status, a.user_id FROM orders o JOIN accounts a ON a.id = o.account_id WHERE o.id = $1', [orderId]);
    const h = head.rows[0];
    if (!h || h.status !== 'open') return null;
    if (!this.market.calendar.isRegularSessionOpen(new Date(this.now()))) return null;
    const q = quote ?? (await this.market.getQuote(h.symbol, 3_000).catch(() => null));
    if (!q || q.price === null || this.market.quoteAgeSeconds(q) > this.cfg.MAX_QUOTE_AGE_SECONDS) return null;

    const filled = await withTx(this.db, async (tx) => {
      const acct = (await tx.query(
        'SELECT a.* FROM accounts a JOIN orders o ON o.account_id = a.id WHERE o.id = $1 FOR UPDATE OF a', [orderId],
      )).rows[0];
      const order = (await tx.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId])).rows[0];
      if (!acct || !order || order.status !== 'open' || order.epoch !== acct.epoch) return null;
      const price = limitFill(order.side, new Decimal(order.limit_price), q, this.assumptions);
      if (!price) return null;
      return this.applyFill(tx, acct, order, new Decimal(order.quantity), price, { ...quoteAudit(q), limit: true });
    });
    if (filled) this.notifyFilled(h.user_id, filled);
    return filled;
  }

  /** Matcher tick: expire old orders, then check every open limit order against live quotes. */
  async matchOpenOrders(): Promise<number> {
    await this.expireOrders();
    const open = await this.db.query(`SELECT id, symbol FROM orders WHERE status = 'open' ORDER BY created_at LIMIT 2000`);
    const symbols = [...new Set(open.rows.map((r) => r.symbol as string))];
    this.market.setPinned(symbols);
    if (!open.rows.length || !this.market.calendar.isRegularSessionOpen(new Date(this.now())) || !this.market.feed.verified) return 0;
    const quotes = await this.market.getQuotes(symbols, 3_000);
    let fills = 0;
    for (const r of open.rows) {
      const q = quotes.get(r.symbol);
      if (!q) continue;
      try {
        if (await this.tryFillLimit(r.id, q)) fills++;
      } catch {
        /* keep matching other orders */
      }
    }
    return fills;
  }

  async expireOrders(): Promise<number> {
    const due = await this.db.query(`SELECT id FROM orders WHERE status = 'open' AND expires_at <= $1`, [new Date(this.now())]);
    for (const r of due.rows) await this.closeOrder(r.id, 'expired', 'The order expired before the price was reached.');
    return due.rows.length;
  }

  // ---------------------------------------------------------------- cancel / reset

  async cancelOrder(userId: string, orderId: string): Promise<Order> {
    const own = await this.db.query('SELECT o.id FROM orders o JOIN accounts a ON a.id = o.account_id WHERE o.id = $1 AND a.user_id = $2', [orderId, userId]);
    if (!own.rows[0]) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
    const res = await this.closeOrder(orderId, 'cancelled', null);
    if (!res) throw new AppError(409, 'NOT_OPEN', 'Only open orders can be cancelled.');
    this.events.emit('order', { userId, order: res });
    return res;
  }

  /** Close an open order and release its reservation. */
  private async closeOrder(orderId: string, status: 'cancelled' | 'expired', reason: string | null, txIn?: Tx): Promise<Order | null> {
    const run = async (tx: Tx) => {
      const acct = (await tx.query('SELECT a.* FROM accounts a JOIN orders o ON o.account_id = a.id WHERE o.id = $1 FOR UPDATE OF a', [orderId])).rows[0];
      const order = (await tx.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId])).rows[0];
      if (!order || order.status !== 'open') return null;
      if (order.epoch === acct.epoch) {
        if (order.side === 'buy') {
          await tx.query('UPDATE accounts SET reserved_cash = reserved_cash - $2, updated_at = now() WHERE id = $1', [acct.id, order.reserved_amount]);
        } else {
          await tx.query('UPDATE positions SET reserved_qty = reserved_qty - $3, updated_at = now() WHERE account_id = $1 AND symbol = $2',
            [acct.id, order.symbol, order.reserved_amount]);
        }
      }
      const r = await tx.query(`UPDATE orders SET status = $2, reject_reason = $3, reserved_amount = 0, updated_at = now() WHERE id = $1 RETURNING *`,
        [orderId, status, reason]);
      return toOrder(r.rows[0]);
    };
    return txIn ? run(txIn) : withTx(this.db, run);
  }

  /** Parent action: restore the child's starting balance and clear holdings. */
  async resetAccount(childUserId: string, startingBalance: Decimal): Promise<void> {
    const account = await this.accountFor(childUserId);
    await withTx(this.db, async (tx) => {
      const acct = await this.lockAccount(tx, account.id);
      await tx.query(`UPDATE orders SET status = 'cancelled', reject_reason = 'Account was reset by a parent.', reserved_amount = 0, updated_at = now()
                      WHERE account_id = $1 AND status = 'open'`, [acct.id]);
      const pos = await tx.query('SELECT symbol, quantity FROM positions WHERE account_id = $1', [acct.id]);
      await tx.query('DELETE FROM positions WHERE account_id = $1', [acct.id]);
      const newEpoch = acct.epoch + 1;
      await tx.query(
        `UPDATE accounts SET cash = $2, reserved_cash = 0, starting_balance = $2, epoch = $3, epoch_started_at = $4, updated_at = now() WHERE id = $1`,
        [acct.id, startingBalance.toString(), newEpoch, new Date(this.now())],
      );
      await tx.query(
        `INSERT INTO ledger_entries (account_id, epoch, kind, amount, cash_after, memo, created_at) VALUES ($1, $2, 'reset', $3, $4, $6, $5)`,
        [acct.id, newEpoch, startingBalance.minus(acct.cash).toString(), startingBalance.toString(), new Date(this.now()),
          `Reset by parent. Cleared ${pos.rows.length} holding(s): ${pos.rows.map((p) => `${p.symbol} x${Number(p.quantity)}`).join(', ') || 'none'}`],
      );
    });
  }

  // ---------------------------------------------------------------- helpers

  async accountFor(userId: string): Promise<Row> {
    const r = await this.db.query('SELECT * FROM accounts WHERE user_id = $1', [userId]);
    if (!r.rows[0]) throw new AppError(403, 'NO_ACCOUNT', 'Only kid profiles have a trading account.');
    return r.rows[0];
  }

  private async lockAccount(tx: Tx, accountId: string): Promise<Row> {
    return (await tx.query('SELECT * FROM accounts WHERE id = $1 FOR UPDATE', [accountId])).rows[0];
  }

  private async lockPosition(tx: Tx, accountId: string, symbol: string): Promise<Row | null> {
    return (await tx.query('SELECT * FROM positions WHERE account_id = $1 AND symbol = $2 FOR UPDATE', [accountId, symbol])).rows[0] ?? null;
  }

  private async childSettings(tx: Tx, userId: string): Promise<Row | null> {
    return (await tx.query('SELECT * FROM child_settings WHERE user_id = $1', [userId])).rows[0] ?? null;
  }
}

export function fmtUsd(d: Decimal | number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(d));
}
