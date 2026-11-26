// Shared domain types used by both the API and the web app.
// All monetary values cross the wire as JSON numbers rounded for display;
// the API (backed by Postgres NUMERIC + decimal.js) is the source of truth.

export * from './achievements';
export * from './stocks';
export * from './lessons';

export type Role = 'parent' | 'child';

/** Market session for US equities (America/New_York). */
export type MarketSession = 'open' | 'pre' | 'post' | 'closed';

export interface MarketStatus {
  session: MarketSession;
  /** Human label, e.g. "Open", "Pre-market", "After-hours", "Closed". */
  label: string;
  isTradingDay: boolean;
  /** ISO timestamps (may be null if unknown). */
  nextOpen: string | null;
  nextClose: string | null;
  /** Reason for closure when closed on a weekday, e.g. "Thanksgiving Day". */
  holiday?: string | null;
  earlyClose?: boolean;
  serverTime: string;
}

/**
 * Describes the market data entitlement that is ACTUALLY in use, as verified
 * against the provider at startup (and periodically). The UI shows this label
 * prominently so delayed or partial data is never presented as real-time SIP.
 */
export interface FeedInfo {
  provider: 'alpaca' | 'massive' | 'none' | 'test';
  /** 'sip' = consolidated (all US exchanges); 'iex' = single exchange; 'delayed_sip' = 15-min delayed consolidated. */
  feed: 'sip' | 'iex' | 'delayed_sip' | 'none' | 'test';
  realtime: boolean;
  delayMinutes: number;
  /** True only after a successful authenticated request proved the entitlement. */
  verified: boolean;
  verifiedAt: string | null;
  streaming: boolean;
  /** Short badge text, e.g. "Real-time · All US exchanges (SIP)". */
  label: string;
  /** Longer explanation for kids/parents. */
  detail: string;
  error?: string | null;
}

export interface Quote {
  symbol: string;
  price: number | null;
  prevClose: number | null;
  change: number | null;
  changePct: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  bid: number | null;
  ask: number | null;
  bidSize: number | null;
  askSize: number | null;
  /** Timestamp of the last trade that set `price` (ISO). */
  lastTradeAt: string | null;
  /** Timestamp of the latest bid/ask (ISO). */
  quoteAt: string | null;
  /** When this server last refreshed the record (ISO). */
  updatedAt: string;
  feed: FeedInfo['feed'];
  delayed: boolean;
}

export type ChartRange = '1D' | '1W' | '1M' | '3M' | '1Y' | '5Y';
export const CHART_RANGES: ChartRange[] = ['1D', '1W', '1M', '3M', '1Y', '5Y'];

export interface Bar {
  /** Unix seconds (UTC). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CompanyInfo {
  symbol: string;
  name: string;
  exchange: string | null;
  description: string | null;
  sector: string | null;
  website: string | null;
  marketCap: number | null;
  marketCapEstimated: boolean;
  fractionable: boolean;
  tradable: boolean;
  kidFact?: string | null;
}

export interface AssetSearchResult {
  symbol: string;
  name: string;
  exchange: string | null;
}

export type OrderSide = 'buy' | 'sell';
export type OrderType = 'market' | 'limit';
export type OrderStatus = 'open' | 'filled' | 'cancelled' | 'rejected' | 'expired';
export type TimeInForce = 'day' | 'gtc';

export interface Order {
  id: string;
  clientOrderId: string;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  timeInForce: TimeInForce;
  quantity: number | null;
  notional: number | null;
  limitPrice: number | null;
  status: OrderStatus;
  rejectReason: string | null;
  filledQuantity: number;
  filledAvgPrice: number | null;
  filledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerEntry {
  id: string;
  kind: 'deposit' | 'buy' | 'sell' | 'reset';
  symbol: string | null;
  quantity: number | null;
  price: number | null;
  amount: number;
  cashAfter: number;
  realizedPl: number | null;
  orderId: string | null;
  createdAt: string;
  memo: string | null;
}

export interface Holding {
  symbol: string;
  name: string;
  quantity: number;
  avgCost: number;
  costBasis: number;
  price: number | null;
  prevClose: number | null;
  marketValue: number;
  unrealizedPl: number;
  unrealizedPlPct: number;
  dayPl: number;
  allocationPct: number;
  openedAt: string;
  priceUpdatedAt: string | null;
}

export interface PortfolioSummary {
  accountId: string;
  startingBalance: number;
  cash: number;
  reservedCash: number;
  buyingPower: number;
  investedCost: number;
  holdingsValue: number;
  totalValue: number;
  totalPl: number;
  totalReturnPct: number;
  dayPl: number;
  dayPlPct: number;
  realizedPl: number;
  holdings: Holding[];
  pricesAsOf: string | null;
  missingPrices: string[];
  feed: FeedInfo;
}

export interface PerformancePoint {
  date: string; // YYYY-MM-DD (ET trading date) or ISO for the live point
  value: number;
}

export interface PublicUser {
  id: string;
  role: Role;
  username: string;
  displayName: string;
  avatar: string;
  familyId: string;
  familyCode: string;
  email?: string | null;
}

export interface ChildProfile extends PublicUser {
  startingBalance: number;
  maxOrderValue: number | null;
  dailyTradeLimit: number;
  leaderboardOptIn: boolean;
  tradingEnabled: boolean;
  createdAt: string;
}

export interface LeaderboardRow {
  rank: number;
  userId: string;
  displayName: string;
  avatar: string;
  returnPct: number;
  totalValue: number;
  holdings: number;
  isMe: boolean;
}

export interface Lesson {
  slug: string;
  title: string;
  emoji: string;
  minutes: number;
  summary: string;
}

export interface DailyChallenge {
  code: string;
  date: string;
  title: string;
  description: string;
  emoji: string;
  completed: boolean;
  href: string;
}

/** Messages sent from server to browser over /ws. */
export type ServerMessage =
  | { type: 'hello'; feed: FeedInfo; market: MarketStatus }
  | { type: 'quote'; quote: Quote }
  | { type: 'feed'; feed: FeedInfo }
  | { type: 'market'; market: MarketStatus }
  | { type: 'order'; order: Order }
  | { type: 'error'; message: string }
  | { type: 'pong' };

/** Messages sent from browser to server over /ws. */
export type ClientMessage =
  | { type: 'subscribe'; symbols: string[] }
  | { type: 'unsubscribe'; symbols: string[] }
  | { type: 'ping' };
