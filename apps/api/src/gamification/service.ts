import Decimal from 'decimal.js';
import {
  ACHIEVEMENT_BY_CODE,
  ACHIEVEMENTS,
  CHALLENGES,
  sectorOf,
  type AchievementDef,
  type DailyChallenge,
  type LeaderboardRow,
} from '@stocksprout/shared';
import type { Ddb } from '../db/dynamo.js';
import { K, LEADERBOARD_OPT_IN, type AccountRec, type PositionRec, type UserRec } from '../db/model.js';
import type { ActivityEvent, AppEvents } from '../lib/events.js';
import { etDate } from '../market/calendar.js';
import type { PortfolioService } from '../portfolio/service.js';
import { LESSON_SLUGS } from './lessons.js';

export interface EarnedAchievement extends AchievementDef {
  earnedAt: string | null;
}

function dayIndex(date: string): number {
  // Deterministic rotation of challenges by calendar day.
  return Math.floor(Date.parse(`${date}T12:00:00Z`) / 86400_000);
}

export function challengeFor(date: string) {
  return CHALLENGES[dayIndex(date) % CHALLENGES.length]!;
}

/** Monday (ET) of the week containing `date`. */
export function weekStart(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  const wd = d.getUTCDay();
  const diff = wd === 0 ? -6 : 1 - wd;
  return new Date(d.getTime() + diff * 86400_000).toISOString().slice(0, 10);
}

export class GamificationService {
  constructor(private ddb: Ddb, private portfolio: PortfolioService, private now: () => number = Date.now) {}

  private count(PK: string, prefix: string): Promise<number> {
    return this.ddb.queryPrefix(PK, prefix).then((r) => r.length);
  }

  attach(events: AppEvents): void {
    events.on('activity', ({ userId, event }) => {
      void this.onActivity(userId, event).catch(() => undefined);
    });
  }

  async onActivity(userId: string, event: ActivityEvent): Promise<string[]> {
    const today = etDate(new Date(this.now()));
    const ch = challengeFor(today);
    if (ch.event === event) {
      const user = await this.ddb.get<UserRec>(K.user(userId).PK, 'META');
      if (user?.role === 'child') {
        await this.ddb.put({ ...K.chal(userId, today), date: today, code: ch.code, completedAt: new Date(this.now()).toISOString() }, 'attribute_not_exists(PK)').catch(() => undefined);
      }
    }
    return this.evaluate(userId);
  }

  private async award(userId: string, code: string): Promise<boolean> {
    try {
      await this.ddb.put({ ...K.ach(userId, code), code, earnedAt: new Date(this.now()).toISOString() }, 'attribute_not_exists(PK)');
      return true;
    } catch {
      return false;
    }
  }

  /** Check every achievement rule; returns newly earned codes. */
  async evaluate(userId: string): Promise<string[]> {
    const user = await this.ddb.get<UserRec>(K.user(userId).PK, 'META');
    if (!user || user.role !== 'child') return [];
    const have = new Set((await this.ddb.queryPrefix<{ code: string }>(`USER#${userId}`, 'ACH#')).map((r) => r.code));
    const acct = await this.ddb.get<AccountRec>(K.account(userId).PK, 'META');
    if (!acct) return [];
    const earned: string[] = [];
    const check = async (code: string, cond: () => Promise<boolean> | boolean) => {
      if (have.has(code)) return;
      if (await cond()) if (await this.award(userId, code)) earned.push(code);
    };
    const U = `USER#${userId}`;
    await check('FIRST_PURCHASE', () => (acct.buyCount ?? 0) > 0);
    await check('TEN_TRADES', () => (acct.filledCount ?? 0) >= 10);
    await check('LIMIT_ORDER', () => (acct.limitFilledCount ?? 0) > 0);
    await check('FIRST_LESSON', async () => (await this.count(U, 'LESSON#')) > 0);
    await check('SCHOLAR', async () => {
      const done = new Set((await this.ddb.queryPrefix<{ slug: string }>(U, 'LESSON#')).map((l) => l.slug));
      return LESSON_SLUGS.every((s) => done.has(s));
    });
    await check('WATCHLIST_5', async () => (await this.count(U, 'WATCH#')) >= 5);
    await check('STREAK_5', async () => (await this.count(U, 'CHAL#')) >= 5);
    const positions = await this.ddb.queryPrefix<PositionRec>(`ACCT#${userId}`, 'POS#');
    const monthAgo = new Date(this.now() - 30 * 86400_000).toISOString();
    await check('LONG_TERM', () => positions.some((p) => p.openedAt <= monthAgo));

    const needsPortfolio = !have.has('DIVERSIFIED') || !have.has('PROFIT_1000');
    if (needsPortfolio) {
      if (positions.length > 0) {
        const s = await this.portfolio.summary(userId);
        if (!s.missingPrices.length) {
          await check('PROFIT_1000', async () => s.totalPl >= 1000);
          await check('DIVERSIFIED', async () => {
            if (s.holdings.length < 5 || s.holdingsValue <= 0) return false;
            const sectors = new Set(s.holdings.map((h) => sectorOf(h.symbol)).filter((x) => x !== 'Other'));
            const maxShare = Math.max(...s.holdings.map((h) => h.marketValue / s.holdingsValue));
            return sectors.size >= 3 && maxShare <= 0.4;
          });
        }
      }
    }
    return earned;
  }

  async list(userId: string): Promise<EarnedAchievement[]> {
    const rows = await this.ddb.queryPrefix<{ code: string; earnedAt: string }>(`USER#${userId}`, 'ACH#');
    const at = new Map(rows.map((r) => [r.code, r.earnedAt]));
    return ACHIEVEMENTS.map((a) => ({ ...a, earnedAt: at.get(a.code) ?? null }));
  }

  async today(userId: string): Promise<DailyChallenge & { totalCompleted: number }> {
    const date = etDate(new Date(this.now()));
    const ch = challengeFor(date);
    const all = await this.ddb.queryPrefix<{ date: string }>(`USER#${userId}`, 'CHAL#');
    return { code: ch.code, date, title: ch.title, description: ch.description, emoji: ch.emoji, href: ch.href, completed: all.some((c) => c.date === date), totalCompleted: all.length };
  }

  async completeLesson(userId: string, slug: string, score: number | null): Promise<void> {
    const prev = await this.ddb.get<{ quizScore: number | null; completedAt: string }>(K.lesson(userId, slug).PK, K.lesson(userId, slug).SK);
    const best = prev?.quizScore != null && score != null ? Math.max(prev.quizScore, score) : score ?? prev?.quizScore ?? null;
    await this.ddb.put({ ...K.lesson(userId, slug), slug, quizScore: best, completedAt: prev?.completedAt ?? new Date(this.now()).toISOString() });
  }

  async lessonProgress(userId: string) {
    const rows = await this.ddb.queryPrefix<{ slug: string; quizScore: number | null; completedAt: string }>(`USER#${userId}`, 'LESSON#');
    return rows.map((r) => ({ slug: r.slug, quizScore: r.quizScore, completedAt: r.completedAt }));
  }

  /**
   * Leaderboard by return %. Family scope shows siblings; global scope only
   * includes kids whose parent opted in, and shows nicknames + avatars only.
   */
  async leaderboard(viewer: { id: string; familyId: string }, scope: 'family' | 'global', period: 'all' | 'week'): Promise<LeaderboardRow[]> {
    const kids = (scope === 'family'
      ? await this.ddb.query<UserRec>({ IndexName: 'GSI1', KeyConditionExpression: 'GSI1PK = :p', ExpressionAttributeValues: { ':p': `FAM#${viewer.familyId}` } })
      : await this.ddb.query<UserRec>({ IndexName: 'GSI2', KeyConditionExpression: 'GSI2PK = :p', ExpressionAttributeValues: { ':p': LEADERBOARD_OPT_IN } }, 500)
    ).filter((u) => u.role === 'child' && !u.disabled).map((u) => ({ id: u.id, display_name: u.displayName, avatar: u.avatar, account_id: u.id }));
    const values = await this.portfolio.valueAccounts(kids.map((k) => k.id));
    const baselines = new Map<string, Decimal>();
    if (period === 'week') {
      const ws = weekStart(etDate(new Date(this.now())));
      await Promise.all(kids.map(async (k) => {
        const v = values.get(k.id);
        if (!v) return;
        const prefix = K.snapPrefix(v.epoch);
        const last = (await this.ddb.query<{ totalValue: string; date: string }>({
          KeyConditionExpression: 'PK = :pk AND SK BETWEEN :a AND :b',
          ExpressionAttributeValues: { ':pk': `ACCT#${k.id}`, ':a': prefix, ':b': `${prefix}${ws}` },
          ScanIndexForward: false, Limit: 2,
        }, 2)).filter((x) => x.date < ws); // BETWEEN is inclusive: drop a snapshot dated on the week start
        if (last[0]) baselines.set(k.id, new Decimal(last[0].totalValue));
      }));
    }
    const scored = kids.map((k) => {
      const v = values.get(k.id)!;
      const base = baselines.get(k.id) ?? v.starting;
      const ret = base.isZero() ? 0 : Number(v.total.minus(base).div(base).mul(100).toDecimalPlaces(2));
      return { userId: k.id, displayName: k.display_name, avatar: k.avatar, returnPct: ret, totalValue: Number(v.total.toDecimalPlaces(2)), holdings: v.holdings };
    });
    // Ties are broken in favour of the more diversified portfolio.
    scored.sort((a, b) => b.returnPct - a.returnPct || b.holdings - a.holdings);
    return scored.slice(0, 100).map((s, i) => ({ ...s, rank: i + 1, isMe: s.userId === viewer.id, totalValue: scope === 'global' ? 0 : s.totalValue }));
  }
}

export { ACHIEVEMENT_BY_CODE };
