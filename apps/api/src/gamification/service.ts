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
import type { Db } from '../db/pool.js';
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
  constructor(private db: Db, private portfolio: PortfolioService, private now: () => number = Date.now) {}

  attach(events: AppEvents): void {
    events.on('activity', ({ userId, event }) => {
      void this.onActivity(userId, event).catch(() => undefined);
    });
  }

  async onActivity(userId: string, event: ActivityEvent): Promise<string[]> {
    const today = etDate(new Date(this.now()));
    const ch = challengeFor(today);
    if (ch.event === event) {
      await this.db.query(
        'INSERT INTO challenge_completions (user_id, challenge_date, code) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [userId, today, ch.code],
      );
    }
    return this.evaluate(userId);
  }

  private async award(userId: string, code: string): Promise<boolean> {
    const r = await this.db.query('INSERT INTO achievements (user_id, code) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING code', [userId, code]);
    return r.rowCount === 1;
  }

  /** Check every achievement rule; returns newly earned codes. */
  async evaluate(userId: string): Promise<string[]> {
    const user = (await this.db.query("SELECT id FROM users WHERE id = $1 AND role = 'child'", [userId])).rows[0];
    if (!user) return [];
    const have = new Set((await this.db.query('SELECT code FROM achievements WHERE user_id = $1', [userId])).rows.map((r) => r.code));
    const acct = (await this.db.query('SELECT * FROM accounts WHERE user_id = $1', [userId])).rows[0];
    const earned: string[] = [];
    const check = async (code: string, cond: () => Promise<boolean>) => {
      if (have.has(code)) return;
      if (await cond()) if (await this.award(userId, code)) earned.push(code);
    };
    const one = async (sql: string, params: unknown[]) => (await this.db.query(sql, params)).rows[0];

    await check('FIRST_PURCHASE', async () => !!(await one(`SELECT 1 FROM ledger_entries WHERE account_id = $1 AND kind = 'buy' LIMIT 1`, [acct.id])));
    await check('TEN_TRADES', async () => (await one(`SELECT count(*)::int n FROM orders WHERE account_id = $1 AND status = 'filled'`, [acct.id])).n >= 10);
    await check('LIMIT_ORDER', async () => !!(await one(`SELECT 1 FROM orders WHERE account_id = $1 AND type = 'limit' AND status = 'filled' LIMIT 1`, [acct.id])));
    await check('FIRST_LESSON', async () => !!(await one('SELECT 1 FROM lesson_progress WHERE user_id = $1 LIMIT 1', [userId])));
    await check('SCHOLAR', async () => (await one('SELECT count(*)::int n FROM lesson_progress WHERE user_id = $1 AND lesson_slug = ANY($2)', [userId, LESSON_SLUGS])).n >= LESSON_SLUGS.length);
    await check('WATCHLIST_5', async () => (await one('SELECT count(*)::int n FROM watchlist WHERE user_id = $1', [userId])).n >= 5);
    await check('STREAK_5', async () => (await one('SELECT count(*)::int n FROM challenge_completions WHERE user_id = $1', [userId])).n >= 5);
    await check('LONG_TERM', async () => !!(await one(`SELECT 1 FROM positions WHERE account_id = $1 AND opened_at <= now() - interval '30 days' LIMIT 1`, [acct.id])));

    const needsPortfolio = !have.has('DIVERSIFIED') || !have.has('PROFIT_1000');
    if (needsPortfolio) {
      const positions = (await this.db.query('SELECT 1 FROM positions WHERE account_id = $1', [acct.id])).rowCount ?? 0;
      if (positions > 0) {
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
    const rows = (await this.db.query('SELECT code, earned_at FROM achievements WHERE user_id = $1', [userId])).rows;
    const at = new Map(rows.map((r) => [r.code, new Date(r.earned_at).toISOString()]));
    return ACHIEVEMENTS.map((a) => ({ ...a, earnedAt: at.get(a.code) ?? null }));
  }

  async today(userId: string): Promise<DailyChallenge & { totalCompleted: number }> {
    const date = etDate(new Date(this.now()));
    const ch = challengeFor(date);
    const done = (await this.db.query('SELECT 1 FROM challenge_completions WHERE user_id = $1 AND challenge_date = $2', [userId, date])).rowCount;
    const total = (await this.db.query('SELECT count(*)::int n FROM challenge_completions WHERE user_id = $1', [userId])).rows[0].n;
    return { code: ch.code, date, title: ch.title, description: ch.description, emoji: ch.emoji, href: ch.href, completed: !!done, totalCompleted: total };
  }

  async completeLesson(userId: string, slug: string, score: number | null): Promise<void> {
    await this.db.query(
      `INSERT INTO lesson_progress (user_id, lesson_slug, quiz_score) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, lesson_slug) DO UPDATE SET quiz_score = GREATEST(lesson_progress.quiz_score, EXCLUDED.quiz_score)`,
      [userId, slug, score],
    );
  }

  async lessonProgress(userId: string) {
    const rows = (await this.db.query('SELECT lesson_slug, quiz_score, completed_at FROM lesson_progress WHERE user_id = $1', [userId])).rows;
    return rows.map((r) => ({ slug: r.lesson_slug, quizScore: r.quiz_score, completedAt: new Date(r.completed_at).toISOString() }));
  }

  /**
   * Leaderboard by return %. Family scope shows siblings; global scope only
   * includes kids whose parent opted in, and shows nicknames + avatars only.
   */
  async leaderboard(viewer: { id: string; familyId: string }, scope: 'family' | 'global', period: 'all' | 'week'): Promise<LeaderboardRow[]> {
    const kids = scope === 'family'
      ? (await this.db.query(
          `SELECT u.id, u.display_name, u.avatar, a.id AS account_id FROM users u JOIN accounts a ON a.user_id = u.id
           WHERE u.family_id = $1 AND u.role = 'child' AND NOT u.disabled`, [viewer.familyId])).rows
      : (await this.db.query(
          `SELECT u.id, u.display_name, u.avatar, a.id AS account_id FROM users u JOIN accounts a ON a.user_id = u.id
           JOIN child_settings cs ON cs.user_id = u.id WHERE cs.leaderboard_opt_in AND NOT u.disabled LIMIT 500`)).rows;
    const values = await this.portfolio.valueAccounts(kids.map((k) => k.account_id));
    const baselines = new Map<string, Decimal>();
    if (period === 'week') {
      const ws = weekStart(etDate(new Date(this.now())));
      const rows = (await this.db.query(
        `SELECT DISTINCT ON (s.account_id) s.account_id, s.total_value FROM portfolio_snapshots s JOIN accounts a ON a.id = s.account_id AND a.epoch = s.epoch
         WHERE s.account_id = ANY($1) AND s.trade_date < $2 ORDER BY s.account_id, s.trade_date DESC`,
        [kids.map((k) => k.account_id), ws],
      )).rows;
      for (const r of rows) baselines.set(r.account_id, new Decimal(r.total_value));
    }
    const scored = kids.map((k) => {
      const v = values.get(k.account_id)!;
      const base = baselines.get(k.account_id) ?? v.starting;
      const ret = base.isZero() ? 0 : Number(v.total.minus(base).div(base).mul(100).toDecimalPlaces(2));
      return { userId: k.id, displayName: k.display_name, avatar: k.avatar, returnPct: ret, totalValue: Number(v.total.toDecimalPlaces(2)), holdings: v.holdings };
    });
    // Ties are broken in favour of the more diversified portfolio.
    scored.sort((a, b) => b.returnPct - a.returnPct || b.holdings - a.holdings);
    return scored.slice(0, 100).map((s, i) => ({ ...s, rank: i + 1, isMe: s.userId === viewer.id, totalValue: scope === 'global' ? 0 : s.totalValue }));
  }
}

export { ACHIEVEMENT_BY_CODE };
