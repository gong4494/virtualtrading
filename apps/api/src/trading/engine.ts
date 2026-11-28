import Decimal from 'decimal.js';
import { SYMBOL_RE, type Order, type OrderSide, type OrderType, type Quote, type TimeInForce } from '@stocksprout/shared';
import type { Config } from '../config.js';
import { cancelledIndexes, isTxCancelled, newId, idPrefix, type Ddb, type TxItem } from '../db/dynamo.js';
import { K, OPEN_ORDERS, type AccountRec, type LedgerRec, type OrderRec, type PositionRec, type UserRec } from '../db/model.js';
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

class RejectSignal extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

/** Optimistic-concurrency conflict on the account item: re-read and retry. */
class Conflict extends Error {}

const num = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v));
const D = (v: string | number | Decimal) => new Decimal(v);

export function toOrder(r: OrderRec): Order {
  return {
    id: r.id,
    clientOrderId: r.clientOrderId,
    symbol: r.symbol,
    side: r.side,
    type: r.type,
    timeInForce: r.timeInForce,
    quantity: num(r.quantity),
    notional: num(r.notional),
    limitPrice: num(r.limitPrice),
    status: r.status,
    rejectReason: r.rejectReason,
    filledQuantity: Number(r.filledQty),
    filledAvgPrice: num(r.filledAvgPrice),
    filledAt: r.filledAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

function quoteAudit(q: Quote, basis?: string) {
  return { price: q.price, bid: q.bid, ask: q.ask, lastTradeAt: q.lastTradeAt, quoteAt: q.quoteAt, feed: q.feed, delayed: q.delayed, basis };
}

/** Put the account back with version+1, only if nobody else changed it meanwhile. */
function accountPut(acct: AccountRec): TxItem {
  return {
    Put: {
      Item: { ...acct, version: acct.version + 1 },
      ConditionExpression: '#v = :v',
      ExpressionAttributeNames: { '#v': 'version' },
      ExpressionAttributeValues: { ':v': acct.version },
    } as any,
  };
}

function putNew(item: object): TxItem {
  return { Put: { Item: item, ConditionExpression: 'attribute_not_exists(PK)' } as any };
}

function putIfOpen(order: OrderRec): TxItem {
  return {
    Put: {
      Item: order,
      ConditionExpression: '#s = :open',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':open': 'open' },
    } as any,
  };
}

function closed(order: OrderRec, patch: Partial<OrderRec>): OrderRec {
  const { GSI1PK: _a, GSI1SK: _b, ...rest } = order;
  return { ...rest, ...patch };
}

/**
 * The paper-trading engine. DynamoDB is the source of truth. Every state change
 * for a child's account is a single DynamoDB transaction that is conditional on
 * the account item's `version`, so concurrent requests for the same account are
 * serialised (losers re-read and retry) and balances can never go negative.
 */
export class TradingEngine {
  readonly assumptions: ExecutionAssumptions;

  constructor(
    private ddb: Ddb,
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

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  /** Retry an optimistic transaction on account-version conflicts. */
  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (!(e instanceof Conflict) || attempt >= 25) throw e instanceof Conflict ? new AppError(409, 'BUSY', 'Your account is busy. Please try again.') : e;
        await new Promise((r) => setTimeout(r, Math.random() * 15 * (attempt + 1)));
      }
    }
  }

  // ---------------------------------------------------------------- place

  async placeOrder(userId: string, input: PlaceOrderInput): Promise<PlaceOrderResult> {
    const symbol = input.symbol.trim().toUpperCase();
    if (!SYMBOL_RE.test(symbol)) throw new AppError(400, 'BAD_SYMBOL', 'That ticker symbol does not look right.');
    const tif: TimeInForce = input.type === 'market' ? 'day' : input.timeInForce ?? 'day';

    const qty = input.quantity !== undefined && input.quantity !== null && input.quantity !== '' ? D(input.quantity) : null;
    const notional = input.notional !== undefined && input.notional !== null && input.notional !== '' ? D(input.notional) : null;
    const limit = input.limitPrice !== undefined && input.limitPrice !== null && input.limitPrice !== '' ? D(input.limitPrice) : null;

    if ((qty === null) === (notional === null)) throw new AppError(400, 'BAD_ORDER', 'Choose either a number of shares or a dollar amount.');
    if (qty && (qty.lte(0) || qty.decimalPlaces() > 6)) throw new AppError(400, 'BAD_QTY', 'Shares must be more than 0 with at most 6 decimal places.');
    if (qty && qty.gt(1_000_000)) throw new AppError(400, 'BAD_QTY', 'That is too many shares for one order.');
    if (notional && (notional.lt(1) || notional.decimalPlaces() > 2)) throw new AppError(400, 'BAD_AMOUNT', 'Dollar amount must be at least $1.00.');
    if (input.type === 'limit') {
      if (!limit || limit.lte(0) || limit.decimalPlaces() > 4) throw new AppError(400, 'BAD_LIMIT', 'Enter a limit price greater than $0.');
      if (!qty) throw new AppError(400, 'BAD_ORDER', 'Limit orders use a number of shares.');
    }

    await this.accountFor(userId);
    const dup = await this.findByClientId(userId, input.clientOrderId);
    if (dup) return { order: toOrder(dup), duplicate: true };

    const asset = await this.market.getAsset(symbol).catch((e) => {
      if (e instanceof MarketDataUnavailableError) throw new AppError(503, 'MARKET_DATA_UNAVAILABLE', e.message);
      throw e;
    });
    if (!asset || !asset.tradable) throw new AppError(400, 'NOT_TRADABLE', `${symbol} is not a US stock we can trade.`);
    if (((qty && !qty.isInteger()) || notional !== null) && !asset.fractionable) {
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

    const orderId = newId(this.now());
    const res = await this.withRetry(async (): Promise<PlaceOrderResult & { rejected?: string }> => {
      const acct = await this.accountFor(userId);
      const user = await this.ddb.get<UserRec>(K.user(userId).PK, 'META');
      const now = this.iso();
      const order: OrderRec = {
        ...K.order(userId, orderId), id: orderId, userId, epoch: acct.epoch, clientOrderId: input.clientOrderId, symbol,
        side: input.side, type: input.type, timeInForce: tif, quantity: qty?.toString() ?? null, notional: notional?.toString() ?? null,
        limitPrice: limit?.toString() ?? null, status: 'open', rejectReason: null, reservedAmount: '0', filledQty: '0',
        filledAvgPrice: null, filledAt: null, expiresAt: null, quoteSnapshot: quote ? quoteAudit(quote) : null, createdAt: now, updatedAt: now,
      };
      const coid = { ...K.coid(userId, input.clientOrderId), orderId };
      const commit = async (items: TxItem[], coidIndex: number, finalOrder: OrderRec, rejected?: string) => {
        try {
          await this.ddb.transact(items);
        } catch (e) {
          const failed = cancelledIndexes(e);
          if (failed.includes(coidIndex)) {
            const existing = await this.findByClientId(userId, input.clientOrderId);
            if (existing) return { order: toOrder(existing), duplicate: true };
          }
          if (failed.includes(0) || (isTxCancelled(e) && !failed.length)) throw new Conflict();
          throw e;
        }
        return { order: toOrder(finalOrder), duplicate: false, rejected };
      };

      try {
        if (user && user.role === 'child' && user.tradingEnabled === false) throw new RejectSignal('TRADING_PAUSED', 'A parent has paused trading on this account.');
        const limitPerDay = user?.dailyTradeLimit ?? 25;
        const todays = await this.ddb.query<OrderRec>({
          KeyConditionExpression: 'PK = :pk AND SK BETWEEN :a AND :b',
          FilterExpression: '#s <> :rej',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':pk': `ACCT#${userId}`, ':a': `ORD#${idPrefix(etToUtc(etDate(new Date(this.now())), 0).getTime())}`, ':b': 'ORD#~', ':rej': 'rejected' },
        });
        if (todays.length >= limitPerDay) {
          throw new RejectSignal('DAILY_LIMIT', `You have reached today's limit of ${limitPerDay} orders. Great investors are patient — try again tomorrow!`);
        }
        if (!quote) throw new RejectSignal('NO_QUOTE', quoteError ?? `No market price is available for ${symbol} right now.`);
        const q = quote;
        const maxOrder = user?.maxOrderValue ? D(user.maxOrderValue) : null;
        const buyingPower = D(acct.cash).minus(acct.reservedCash);
        const pos = await this.ddb.get<PositionRec>(K.position(userId, symbol).PK, K.position(userId, symbol).SK);
        const available = pos ? D(pos.quantity).minus(pos.reservedQty) : D(0);
        const noShares = (avail: Decimal) => avail.gt(0) ? `You can sell up to ${avail.toString()} shares of ${symbol}.` : `You do not own any shares of ${symbol} to sell.`;

        if (input.type === 'market') {
          if (status.session !== 'open') {
            throw new RejectSignal('MARKET_CLOSED',
              `The stock market is ${status.label.toLowerCase()} right now. Market orders run during regular hours (9:30 AM – 4:00 PM Eastern). You can place a limit order instead and it will wait for the market to open.`);
          }
          if (this.market.quoteAgeSeconds(q) > this.cfg.MAX_QUOTE_AGE_SECONDS) {
            throw new RejectSignal('QUOTE_STALE', `The latest price for ${symbol} is too old to trade on. Please try again in a moment.`);
          }
          const ex = executionPrice(input.side, q, this.assumptions);
          const fillQty = qty ?? shares(notional!.div(ex.price));
          if (fillQty.lte(0)) throw new RejectSignal('BAD_QTY', 'That amount is too small to buy any shares.');
          const gross = cents(fillQty.mul(ex.price));
          if (maxOrder && gross.gt(maxOrder)) throw new RejectSignal('MAX_ORDER_VALUE', `Orders are limited to ${fmtUsd(maxOrder)} each by a parent.`);
          if (input.side === 'buy' && gross.gt(buyingPower)) {
            throw new RejectSignal('INSUFFICIENT_CASH', `Not enough virtual cash. This order costs about ${fmtUsd(gross)} but you have ${fmtUsd(buyingPower)} available.`);
          }
          if (input.side === 'sell' && fillQty.gt(available)) throw new RejectSignal('INSUFFICIENT_SHARES', noShares(available));
          order.quoteSnapshot = quoteAudit(q, ex.basis);
          const plan = this.planFill(acct, pos, order, fillQty, ex.price);
          // [0] account, [1] coid, [2] order, then position + ledger
          return commit([accountPut(plan.account), putNew(coid), putNew(plan.order), ...plan.items], 1, plan.order);
        }

        // ---- limit order: validate, reserve, leave open
        const ref = D(q.price!);
        if (limit!.lt(ref.mul(0.5)) || limit!.gt(ref.mul(1.5))) {
          throw new RejectSignal('LIMIT_FAR', `Your limit price is very far from today's price of ${fmtUsd(ref)}. Double-check it!`);
        }
        const items: TxItem[] = [];
        const nextAcct = { ...acct };
        if (input.side === 'buy') {
          const reserve = cents(qty!.mul(limit!));
          if (maxOrder && reserve.gt(maxOrder)) throw new RejectSignal('MAX_ORDER_VALUE', `Orders are limited to ${fmtUsd(maxOrder)} each by a parent.`);
          if (reserve.gt(buyingPower)) {
            throw new RejectSignal('INSUFFICIENT_CASH', `Not enough virtual cash. This order needs ${fmtUsd(reserve)} but you have ${fmtUsd(buyingPower)} available.`);
          }
          nextAcct.reservedCash = D(acct.reservedCash).plus(reserve).toString();
          order.reservedAmount = reserve.toString();
        } else {
          if (qty!.gt(available)) throw new RejectSignal('INSUFFICIENT_SHARES', noShares(available));
          items.push({ Put: { Item: { ...pos!, reservedQty: D(pos!.reservedQty).plus(qty!).toString() } } as any });
          order.reservedAmount = qty!.toString();
        }
        order.expiresAt = this.expiryFor(tif).toISOString();
        order.GSI1PK = OPEN_ORDERS;
        order.GSI1SK = orderId;
        return commit([accountPut(nextAcct), putNew(coid), putNew(order), ...items], 1, order);
      } catch (e) {
        if (!(e instanceof RejectSignal)) throw e;
        // Rejections are stored too, so every attempt is in the audit trail.
        const rejected: OrderRec = { ...order, status: 'rejected', rejectReason: e.message };
        try {
          await this.ddb.transact([putNew(coid), putNew(rejected)]);
        } catch (err) {
          if (cancelledIndexes(err).includes(0)) {
            const existing = await this.findByClientId(userId, input.clientOrderId);
            if (existing) return { order: toOrder(existing), duplicate: true };
          }
          throw err;
        }
        return { order: toOrder(rejected), duplicate: false, rejected: e.code };
      }
    });

    if (res.rejected) throw new OrderRejected(res.rejected, res.order.rejectReason ?? 'Order rejected', res.order);
    if (!res.duplicate) {
      if (res.order.status === 'filled') this.notifyFilled(userId, res.order);
      else if (res.order.type === 'limit' && res.order.status === 'open') {
        this.events.emit('order', { userId, order: res.order });
        if (this.market.calendar.isRegularSessionOpen(new Date(this.now()))) await this.tryFillLimit(userId, res.order.id).catch(() => undefined);
      }
    }
    return { order: res.order, duplicate: res.duplicate };
  }

  private async findByClientId(userId: string, clientOrderId: string): Promise<OrderRec | null> {
    const c = await this.ddb.get<{ orderId: string }>(K.coid(userId, clientOrderId).PK, K.coid(userId, clientOrderId).SK);
    if (!c) return null;
    return this.ddb.get<OrderRec>(K.order(userId, c.orderId).PK, K.order(userId, c.orderId).SK);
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

  /** Pure computation of a fill: new account, position change, ledger entry and filled order. */
  private planFill(acct: AccountRec, pos: PositionRec | null, order: OrderRec, qty: Decimal, price: Decimal) {
    const now = this.iso();
    const gross = cents(qty.mul(price));
    const account: AccountRec = { ...acct, filledCount: (acct.filledCount ?? 0) + 1, limitFilledCount: (acct.limitFilledCount ?? 0) + (order.type === 'limit' ? 1 : 0) };
    const items: TxItem[] = [];
    let cashDelta: Decimal;
    let realized: Decimal | null = null;

    if (order.side === 'buy') {
      cashDelta = gross.neg();
      if (order.type === 'limit') account.reservedCash = D(acct.reservedCash).minus(order.reservedAmount).toString();
      account.buyCount = (acct.buyCount ?? 0) + 1;
      const next: PositionRec = pos
        ? { ...pos, quantity: D(pos.quantity).plus(qty).toString(), costBasis: D(pos.costBasis).plus(gross).toString() }
        : { ...K.position(acct.userId, order.symbol), symbol: order.symbol, quantity: qty.toString(), reservedQty: '0', costBasis: gross.toString(), openedAt: now };
      items.push({ Put: { Item: next } as any });
    } else {
      if (!pos) throw new AppError(409, 'POSITION_GONE', 'Position no longer exists.');
      const held = D(pos.quantity);
      const basis = D(pos.costBasis);
      const costPortion = qty.eq(held) ? basis : basis.mul(qty).div(held).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
      realized = gross.minus(costPortion);
      cashDelta = gross;
      account.realizedPl = D(acct.realizedPl ?? 0).plus(realized).toString();
      if (qty.eq(held)) items.push({ Delete: { Key: K.position(acct.userId, order.symbol) } as any });
      else {
        items.push({ Put: { Item: {
          ...pos, quantity: held.minus(qty).toString(), costBasis: basis.minus(costPortion).toString(),
          reservedQty: D(pos.reservedQty).minus(order.type === 'limit' ? qty : 0).toString(),
        } } as any });
      }
    }
    account.cash = D(acct.cash).plus(cashDelta).toString();
    if (D(account.cash).lt(0) || D(account.reservedCash).lt(0) || D(account.reservedCash).gt(account.cash)) {
      throw new AppError(409, 'INVARIANT', 'Balance check failed.');
    }
    const ledgerId = newId(this.now());
    const ledger: LedgerRec = {
      ...K.ledger(acct.userId, ledgerId), id: ledgerId, epoch: acct.epoch, orderId: order.id, kind: order.side, symbol: order.symbol,
      quantity: qty.toString(), price: price.toString(), amount: cashDelta.toString(), cashAfter: account.cash,
      realizedPl: realized?.toString() ?? null, memo: null, createdAt: now,
    };
    items.push(putNew(ledger));
    const filled = closed(order, { status: 'filled', filledQty: qty.toString(), filledAvgPrice: price.toString(), filledAt: now, reservedAmount: '0', updatedAt: now });
    return { account, items, order: filled };
  }

  /** Attempt to fill one open limit order against the latest quote. */
  async tryFillLimit(userId: string, orderId: string, quote?: Quote): Promise<Order | null> {
    if (!this.market.calendar.isRegularSessionOpen(new Date(this.now()))) return null;
    const head = await this.ddb.get<OrderRec>(K.order(userId, orderId).PK, K.order(userId, orderId).SK);
    if (!head || head.status !== 'open') return null;
    const q = quote ?? (await this.market.getQuote(head.symbol, 3_000).catch(() => null));
    if (!q || q.price === null || this.market.quoteAgeSeconds(q) > this.cfg.MAX_QUOTE_AGE_SECONDS) return null;

    const filled = await this.withRetry(async () => {
      const acct = await this.accountFor(userId);
      const order = await this.ddb.get<OrderRec>(K.order(userId, orderId).PK, K.order(userId, orderId).SK);
      if (!order || order.status !== 'open' || order.epoch !== acct.epoch) return null;
      const price = limitFill(order.side, D(order.limitPrice!), q, this.assumptions);
      if (!price) return null;
      const pos = await this.ddb.get<PositionRec>(K.position(userId, order.symbol).PK, K.position(userId, order.symbol).SK);
      const plan = this.planFill(acct, pos, { ...order, quoteSnapshot: { ...quoteAudit(q), limit: true } }, D(order.quantity!), price);
      try {
        await this.ddb.transact([accountPut(plan.account), putIfOpen(plan.order), ...plan.items]);
      } catch (e) {
        const failed = cancelledIndexes(e);
        if (failed.includes(1)) return null; // closed by someone else
        if (failed.includes(0) || isTxCancelled(e)) throw new Conflict();
        throw e;
      }
      return toOrder(plan.order);
    });
    if (filled) this.notifyFilled(userId, filled);
    return filled;
  }

  private async openOrders(): Promise<OrderRec[]> {
    return this.ddb.query<OrderRec>({ IndexName: 'GSI1', KeyConditionExpression: 'GSI1PK = :p', ExpressionAttributeValues: { ':p': OPEN_ORDERS } }, 5000);
  }

  /** Matcher tick: expire old orders, then check every open limit order against live quotes. */
  async matchOpenOrders(): Promise<number> {
    await this.expireOrders();
    const open = await this.openOrders();
    const symbols = [...new Set(open.map((r) => r.symbol))];
    this.market.setPinned(symbols);
    if (!open.length || !this.market.calendar.isRegularSessionOpen(new Date(this.now())) || !this.market.feed.verified) return 0;
    const quotes = await this.market.getQuotes(symbols, 3_000);
    let fills = 0;
    for (const r of open) {
      const q = quotes.get(r.symbol);
      if (!q) continue;
      try {
        if (await this.tryFillLimit(r.userId, r.id, q)) fills++;
      } catch {
        /* keep matching other orders */
      }
    }
    return fills;
  }

  async expireOrders(): Promise<number> {
    const nowIso = this.iso();
    const due = (await this.openOrders()).filter((o) => o.expiresAt && o.expiresAt <= nowIso);
    for (const o of due) await this.closeOrder(o.userId, o.id, 'expired', 'The order expired before the price was reached.');
    return due.length;
  }

  // ---------------------------------------------------------------- cancel / reset

  async cancelOrder(userId: string, orderId: string): Promise<Order> {
    const o = await this.ddb.get<OrderRec>(K.order(userId, orderId).PK, K.order(userId, orderId).SK);
    if (!o) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
    const res = await this.closeOrder(userId, orderId, 'cancelled', null);
    if (!res) throw new AppError(409, 'NOT_OPEN', 'Only open orders can be cancelled.');
    this.events.emit('order', { userId, order: res });
    return res;
  }

  /** Close an open order and release its reservation. */
  private async closeOrder(userId: string, orderId: string, status: 'cancelled' | 'expired', reason: string | null): Promise<Order | null> {
    return this.withRetry(async () => {
      const acct = await this.accountFor(userId);
      const order = await this.ddb.get<OrderRec>(K.order(userId, orderId).PK, K.order(userId, orderId).SK);
      if (!order || order.status !== 'open') return null;
      const next = { ...acct };
      const items: TxItem[] = [];
      if (order.epoch === acct.epoch) {
        if (order.side === 'buy') next.reservedCash = Decimal.max(0, D(acct.reservedCash).minus(order.reservedAmount)).toString();
        else {
          const pos = await this.ddb.get<PositionRec>(K.position(userId, order.symbol).PK, K.position(userId, order.symbol).SK);
          if (pos) items.push({ Put: { Item: { ...pos, reservedQty: Decimal.max(0, D(pos.reservedQty).minus(order.reservedAmount)).toString() } } as any });
        }
      }
      const done = closed(order, { status, rejectReason: reason, reservedAmount: '0', updatedAt: this.iso() });
      try {
        await this.ddb.transact([accountPut(next), putIfOpen(done), ...items]);
      } catch (e) {
        const failed = cancelledIndexes(e);
        if (failed.includes(1)) return null;
        if (failed.includes(0) || isTxCancelled(e)) throw new Conflict();
        throw e;
      }
      return toOrder(done);
    });
  }

  /** Parent action: restore the child's starting balance and clear holdings. */
  async resetAccount(childUserId: string, startingBalance: Decimal): Promise<void> {
    await this.withRetry(async () => {
      const acct = await this.accountFor(childUserId);
      const open = await this.ddb.queryPrefix<OrderRec>(`ACCT#${childUserId}`, 'ORD#', {
        filter: '#s = :open', names: { '#s': 'status' }, values: { ':open': 'open' },
      });
      const positions = await this.ddb.queryPrefix<PositionRec>(`ACCT#${childUserId}`, 'POS#');
      if (open.length + positions.length > 95) throw new AppError(400, 'TOO_LARGE', 'Too many holdings to reset at once.');
      const now = this.iso();
      const newEpoch = acct.epoch + 1;
      const ledgerId = newId(this.now());
      const next: AccountRec = { ...acct, cash: startingBalance.toString(), reservedCash: '0', startingBalance: startingBalance.toString(), realizedPl: '0', epoch: newEpoch, epochStartedAt: now };
      const items: TxItem[] = [
        accountPut(next),
        ...open.map((o) => ({ Put: { Item: closed(o, { status: 'cancelled', rejectReason: 'Account was reset by a parent.', reservedAmount: '0', updatedAt: now }) } as any })),
        ...positions.map((p) => ({ Delete: { Key: { PK: p.PK, SK: p.SK } } as any })),
        putNew({
          ...K.ledger(childUserId, ledgerId), id: ledgerId, epoch: newEpoch, orderId: null, kind: 'reset', symbol: null, quantity: null, price: null,
          amount: startingBalance.minus(acct.cash).toString(), cashAfter: startingBalance.toString(), realizedPl: null, createdAt: now,
          memo: `Reset by parent. Cleared ${positions.length} holding(s): ${positions.map((p) => `${p.symbol} x${Number(p.quantity)}`).join(', ') || 'none'}`,
        } satisfies LedgerRec),
      ];
      try {
        await this.ddb.transact(items);
      } catch (e) {
        if (isTxCancelled(e)) throw new Conflict();
        throw e;
      }
    });
  }

  // ---------------------------------------------------------------- helpers

  async accountFor(userId: string): Promise<AccountRec> {
    const a = await this.ddb.get<AccountRec>(K.account(userId).PK, 'META');
    if (!a) throw new AppError(403, 'NO_ACCOUNT', 'Only kid profiles have a trading account.');
    return a;
  }
}

export function fmtUsd(d: Decimal | number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(d));
}
