import { randomBytes } from 'node:crypto';
import {
  CreateTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  ResourceNotFoundException,
  TransactionCanceledException,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type QueryCommandInput,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';

/**
 * Single-table DynamoDB access.
 *
 * Primary key: PK / SK (strings). Two sparse global secondary indexes:
 *   GSI1 (GSI1PK, GSI1SK): family membership (FAM#id → users), open orders (OPENORD → orders)
 *   GSI2 (GSI2PK, GSI2SK): all accounts (ACCOUNTS), global-leaderboard opt-ins (LBOPT)
 *
 * Money and share quantities are stored as exact decimal STRINGS (handled with decimal.js);
 * small integers (version, epoch, counters) are numbers.
 */
export type Item = Record<string, any>;
export type TxItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number];

export interface DdbOptions {
  table: string;
  region: string;
  endpoint?: string;
}

export class Ddb {
  readonly doc: DynamoDBDocumentClient;
  readonly raw: DynamoDBClient;
  readonly table: string;

  constructor(opts: DdbOptions) {
    this.table = opts.table;
    this.raw = new DynamoDBClient({
      region: opts.region,
      ...(opts.endpoint ? { endpoint: opts.endpoint, credentials: { accessKeyId: 'local', secretAccessKey: 'local' } } : {}),
    });
    this.doc = DynamoDBDocumentClient.from(this.raw, { marshallOptions: { removeUndefinedValues: true } });
  }

  async get<T = Item>(PK: string, SK: string, consistent = true): Promise<T | null> {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { PK, SK }, ConsistentRead: consistent }));
    return (r.Item as T) ?? null;
  }

  async put(item: Item, condition?: string, names?: Record<string, string>): Promise<void> {
    await this.doc.send(new PutCommand({ TableName: this.table, Item: item, ConditionExpression: condition, ExpressionAttributeNames: names }));
  }

  async update(PK: string, SK: string, expr: string, values: Item = {}, opts: { condition?: string; names?: Record<string, string> } = {}): Promise<Item | null> {
    const r = await this.doc.send(new UpdateCommand({
      TableName: this.table, Key: { PK, SK }, UpdateExpression: expr,
      ExpressionAttributeValues: Object.keys(values).length ? values : undefined,
      ExpressionAttributeNames: opts.names, ConditionExpression: opts.condition, ReturnValues: 'ALL_NEW',
    }));
    return r.Attributes ?? null;
  }

  async delete(PK: string, SK: string): Promise<void> {
    await this.doc.send(new DeleteCommand({ TableName: this.table, Key: { PK, SK } }));
  }

  /** Query with automatic pagination (up to `max` items). */
  async query<T = Item>(input: Omit<QueryCommandInput, 'TableName'>, max = Infinity): Promise<T[]> {
    const out: T[] = [];
    let start: Record<string, any> | undefined;
    do {
      const r = await this.doc.send(new QueryCommand({ TableName: this.table, ConsistentRead: input.IndexName ? undefined : true, ...input, ExclusiveStartKey: start }));
      out.push(...((r.Items ?? []) as T[]));
      start = r.LastEvaluatedKey;
    } while (start && out.length < max);
    return out.slice(0, max);
  }

  /** All items in a partition whose SK starts with a prefix. */
  queryPrefix<T = Item>(PK: string, prefix: string, opts: { forward?: boolean; limit?: number; filter?: string; values?: Item; names?: Record<string, string> } = {}): Promise<T[]> {
    return this.query<T>({
      KeyConditionExpression: prefix ? 'PK = :pk AND begins_with(SK, :p)' : 'PK = :pk',
      FilterExpression: opts.filter,
      ExpressionAttributeValues: { ':pk': PK, ...(prefix ? { ':p': prefix } : {}), ...(opts.values ?? {}) },
      ExpressionAttributeNames: opts.names,
      ScanIndexForward: opts.forward ?? true,
    }, opts.limit);
  }

  async transact(items: TxItem[]): Promise<void> {
    if (!items.length) return;
    if (items.length > 100) throw new Error('transaction too large');
    await this.doc.send(new TransactWriteCommand({ TransactItems: items.map((i) => withTable(i, this.table)) }));
  }

  async batchDelete(keys: Array<{ PK: string; SK: string }>): Promise<void> {
    for (let i = 0; i < keys.length; i += 25) {
      let req: any = { [this.table]: keys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } })) };
      for (let attempt = 0; attempt < 8 && req && Object.keys(req).length; attempt++) {
        const r = await this.doc.send(new BatchWriteCommand({ RequestItems: req }));
        req = r.UnprocessedItems && Object.keys(r.UnprocessedItems).length ? r.UnprocessedItems : null;
        if (req) await new Promise((res) => setTimeout(res, 50 * 2 ** attempt));
      }
    }
  }

  /** Create the table (local development & tests). In AWS the table is created by CDK. */
  async ensureTable(): Promise<void> {
    try {
      await this.raw.send(new DescribeTableCommand({ TableName: this.table }));
      return;
    } catch (e) {
      if (!(e instanceof ResourceNotFoundException) && (e as Error).name !== 'ResourceNotFoundException') throw e;
    }
    const S = (n: string) => ({ AttributeName: n, AttributeType: 'S' as const });
    await this.raw.send(new CreateTableCommand({
      TableName: this.table,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: [S('PK'), S('SK'), S('GSI1PK'), S('GSI1SK'), S('GSI2PK'), S('GSI2SK')],
      KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }, { AttributeName: 'SK', KeyType: 'RANGE' }],
      GlobalSecondaryIndexes: [
        { IndexName: 'GSI1', KeySchema: [{ AttributeName: 'GSI1PK', KeyType: 'HASH' }, { AttributeName: 'GSI1SK', KeyType: 'RANGE' }], Projection: { ProjectionType: 'ALL' } },
        { IndexName: 'GSI2', KeySchema: [{ AttributeName: 'GSI2PK', KeyType: 'HASH' }, { AttributeName: 'GSI2SK', KeyType: 'RANGE' }], Projection: { ProjectionType: 'ALL' } },
      ],
    }));
    await waitUntilTableExists({ client: this.raw, maxWaitTime: 60 }, { TableName: this.table });
  }

  async ping(): Promise<void> {
    await this.raw.send(new DescribeTableCommand({ TableName: this.table }));
  }
}

function withTable(i: TxItem, table: string): TxItem {
  const out: any = {};
  for (const [k, v] of Object.entries(i)) out[k] = { ...(v as object), TableName: table };
  return out;
}

/** Which transaction items failed their condition (by index). */
export function cancelledIndexes(err: unknown): number[] {
  if (!(err instanceof TransactionCanceledException) && (err as Error)?.name !== 'TransactionCanceledException') return [];
  const reasons = (err as TransactionCanceledException).CancellationReasons ?? [];
  return reasons.map((r, i) => (r.Code && r.Code !== 'None' ? i : -1)).filter((i) => i >= 0);
}

export function isTxCancelled(err: unknown): boolean {
  return (err as Error)?.name === 'TransactionCanceledException';
}

export function isConditionFailed(err: unknown): boolean {
  return (err as Error)?.name === 'ConditionalCheckFailedException';
}

/**
 * Time-sortable unique id (21 chars, base36): 9 chars of milliseconds, 4 chars of a
 * per-process sequence (keeps ids strictly increasing within the same millisecond),
 * then 8 random chars. Sorting ids lexicographically sorts by creation order.
 */
let lastMs = 0;
let seq = 0;
export function newId(nowMs: number = Date.now()): string {
  let ms = Math.floor(nowMs);
  if (ms <= lastMs) {
    ms = lastMs;
    seq++;
  } else {
    lastMs = ms;
    seq = 0;
  }
  const rnd = BigInt(`0x${randomBytes(6).toString('hex')}`).toString(36).padStart(8, '0').slice(-8);
  return `${idPrefix(ms)}${(seq % 36 ** 4).toString(36).padStart(4, '0')}${rnd}`;
}

export function idPrefix(nowMs: number): string {
  return Math.max(0, Math.floor(nowMs)).toString(36).padStart(9, '0');
}

export const ID_RE = /^[0-9a-z]{21}$/;
