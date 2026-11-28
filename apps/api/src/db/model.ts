/**
 * DynamoDB single-table layout.
 *
 * | Entity            | PK                         | SK                       | GSI1                         | GSI2                 |
 * |-------------------|----------------------------|--------------------------|------------------------------|----------------------|
 * | Family            | FAM#<familyId>             | META                     |                              |                      |
 * | Audit entry       | FAM#<familyId>             | AUDIT#<id>               |                              |                      |
 * | User (+child cfg) | USER#<userId>              | META                     | FAM#<familyId> / USER#<id>   | LBOPT / <id> (opt-in)|
 * | Consent           | USER#<parentId>            | CONSENT#<id>             |                              |                      |
 * | Watchlist         | USER#<userId>              | WATCH#<symbol>           |                              |                      |
 * | Achievement       | USER#<userId>              | ACH#<code>               |                              |                      |
 * | Lesson progress   | USER#<userId>              | LESSON#<slug>            |                              |                      |
 * | Challenge done    | USER#<userId>              | CHAL#<yyyy-mm-dd>        |                              |                      |
 * | Account           | ACCT#<userId>              | META                     |                              | ACCOUNTS / <userId>  |
 * | Position          | ACCT#<userId>              | POS#<symbol>             |                              |                      |
 * | Order             | ACCT#<userId>              | ORD#<orderId>            | OPENORD / <orderId> (open)   |                      |
 * | Idempotency key   | ACCT#<userId>              | COID#<clientOrderId>     |                              |                      |
 * | Ledger entry      | ACCT#<userId>              | LED#<id>                 |                              |                      |
 * | Daily snapshot    | ACCT#<userId>              | SNAP#<epoch>#<date>      |                              |                      |
 * | Unique: email     | UNIQ#EMAIL#<email>         | META                     |                              |                      |
 * | Unique: subject   | UNIQ#SUBJ#<authSubject>    | META                     |                              |                      |
 * | Unique: username  | UNIQ#FAMUSER#<fam>#<user>  | META                     |                              |                      |
 * | Unique: fam code  | UNIQ#FCODE#<code>          | META                     |                              |                      |
 *
 * Ids are time-sortable (see newId), so ORD#/LED#/AUDIT# items sort chronologically.
 */
export const K = {
  family: (id: string) => ({ PK: `FAM#${id}`, SK: 'META' }),
  audit: (familyId: string, id: string) => ({ PK: `FAM#${familyId}`, SK: `AUDIT#${id}` }),
  user: (id: string) => ({ PK: `USER#${id}`, SK: 'META' }),
  consent: (userId: string, id: string) => ({ PK: `USER#${userId}`, SK: `CONSENT#${id}` }),
  watch: (userId: string, symbol: string) => ({ PK: `USER#${userId}`, SK: `WATCH#${symbol}` }),
  ach: (userId: string, code: string) => ({ PK: `USER#${userId}`, SK: `ACH#${code}` }),
  lesson: (userId: string, slug: string) => ({ PK: `USER#${userId}`, SK: `LESSON#${slug}` }),
  chal: (userId: string, date: string) => ({ PK: `USER#${userId}`, SK: `CHAL#${date}` }),
  account: (userId: string) => ({ PK: `ACCT#${userId}`, SK: 'META' }),
  position: (userId: string, symbol: string) => ({ PK: `ACCT#${userId}`, SK: `POS#${symbol}` }),
  order: (userId: string, orderId: string) => ({ PK: `ACCT#${userId}`, SK: `ORD#${orderId}` }),
  coid: (userId: string, clientOrderId: string) => ({ PK: `ACCT#${userId}`, SK: `COID#${clientOrderId}` }),
  ledger: (userId: string, id: string) => ({ PK: `ACCT#${userId}`, SK: `LED#${id}` }),
  snapshot: (userId: string, epoch: number, date: string) => ({ PK: `ACCT#${userId}`, SK: `SNAP#${String(epoch).padStart(6, '0')}#${date}` }),
  snapPrefix: (epoch: number) => `SNAP#${String(epoch).padStart(6, '0')}#`,
  uniqEmail: (email: string) => ({ PK: `UNIQ#EMAIL#${email}`, SK: 'META' }),
  uniqSubject: (subject: string) => ({ PK: `UNIQ#SUBJ#${subject}`, SK: 'META' }),
  uniqFamUser: (familyId: string, username: string) => ({ PK: `UNIQ#FAMUSER#${familyId}#${username}`, SK: 'META' }),
  uniqFamilyCode: (code: string) => ({ PK: `UNIQ#FCODE#${code}`, SK: 'META' }),
};

export const OPEN_ORDERS = 'OPENORD';
export const ALL_ACCOUNTS = 'ACCOUNTS';
export const LEADERBOARD_OPT_IN = 'LBOPT';

export interface UserRec {
  PK: string; SK: string;
  id: string;
  familyId: string;
  familyCode: string;
  role: 'parent' | 'child';
  username: string;
  email: string | null;
  displayName: string;
  avatar: string;
  authSubject: string;
  passwordHash?: string | null;
  disabled: boolean;
  createdAt: string;
  updatedAt: string;
  // child-only parental controls
  startingBalance?: string;
  maxOrderValue?: string | null;
  dailyTradeLimit?: number;
  leaderboardOptIn?: boolean;
  tradingEnabled?: boolean;
  GSI1PK?: string; GSI1SK?: string; GSI2PK?: string; GSI2SK?: string;
}

export interface FamilyRec { PK: string; SK: string; id: string; name: string; familyCode: string; createdAt: string }

export interface AccountRec {
  PK: string; SK: string;
  userId: string;
  cash: string;
  reservedCash: string;
  startingBalance: string;
  realizedPl: string;
  epoch: number;
  epochStartedAt: string;
  version: number;
  filledCount: number;
  limitFilledCount: number;
  buyCount: number;
  createdAt: string;
}

export interface PositionRec {
  PK: string; SK: string;
  symbol: string;
  quantity: string;
  reservedQty: string;
  costBasis: string;
  openedAt: string;
}

export interface OrderRec {
  PK: string; SK: string;
  id: string;
  userId: string;
  epoch: number;
  clientOrderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  timeInForce: 'day' | 'gtc';
  quantity: string | null;
  notional: string | null;
  limitPrice: string | null;
  status: 'open' | 'filled' | 'cancelled' | 'rejected' | 'expired';
  rejectReason: string | null;
  reservedAmount: string;
  filledQty: string;
  filledAvgPrice: string | null;
  filledAt: string | null;
  expiresAt: string | null;
  quoteSnapshot: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  GSI1PK?: string;
  GSI1SK?: string;
}

export interface LedgerRec {
  PK: string; SK: string;
  id: string;
  epoch: number;
  orderId: string | null;
  kind: 'deposit' | 'buy' | 'sell' | 'reset';
  symbol: string | null;
  quantity: string | null;
  price: string | null;
  amount: string;
  cashAfter: string;
  realizedPl: string | null;
  memo: string | null;
  createdAt: string;
}
