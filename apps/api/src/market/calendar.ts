import type { MarketStatus } from '@stocksprout/shared';

/**
 * NYSE/Nasdaq trading calendar (America/New_York).
 * Regular session 09:30–16:00, pre-market 04:00–09:30, after-hours 16:00–20:00.
 * Early-close days end the regular session at 13:00 (extended hours to 17:00).
 * Holiday tables come from the NYSE published calendar. Providers that expose a
 * calendar (Alpaca) can override these via `setOverride`.
 */
export const HOLIDAYS: Record<string, string> = {
  '2025-01-01': "New Year's Day", '2025-01-09': 'National Day of Mourning', '2025-01-20': 'Martin Luther King Jr. Day',
  '2025-02-17': "Washington's Birthday", '2025-04-18': 'Good Friday', '2025-05-26': 'Memorial Day',
  '2025-06-19': 'Juneteenth', '2025-07-04': 'Independence Day', '2025-09-01': 'Labor Day',
  '2025-11-27': 'Thanksgiving Day', '2025-12-25': 'Christmas Day',
  '2026-01-01': "New Year's Day", '2026-01-19': 'Martin Luther King Jr. Day', '2026-02-16': "Washington's Birthday",
  '2026-04-03': 'Good Friday', '2026-05-25': 'Memorial Day', '2026-06-19': 'Juneteenth',
  '2026-07-03': 'Independence Day (observed)', '2026-09-07': 'Labor Day', '2026-11-26': 'Thanksgiving Day',
  '2026-12-25': 'Christmas Day',
  '2027-01-01': "New Year's Day", '2027-01-18': 'Martin Luther King Jr. Day', '2027-02-15': "Washington's Birthday",
  '2027-03-26': 'Good Friday', '2027-05-31': 'Memorial Day', '2027-06-18': 'Juneteenth (observed)',
  '2027-07-05': 'Independence Day (observed)', '2027-09-06': 'Labor Day', '2027-11-25': 'Thanksgiving Day',
  '2027-12-24': 'Christmas Day (observed)',
};

export const EARLY_CLOSES = new Set([
  '2025-07-03', '2025-11-28', '2025-12-24',
  '2026-11-27', '2026-12-24',
  '2027-11-26',
]);

const TZ = 'America/New_York';

interface EtParts { date: string; minutes: number; weekday: number }

const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  second: '2-digit', hourCycle: 'h23', weekday: 'short',
});
const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function etParts(d: Date): EtParts {
  const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute) + Number(parts.second) / 60,
    weekday: WEEKDAYS[parts.weekday as string] ?? 0,
  };
}

/** Today's trading date in New York (YYYY-MM-DD). */
export function etDate(d: Date = new Date()): string {
  return etParts(d).date;
}

/** Convert an ET wall-clock time on a date to a UTC Date (DST-safe). */
export function etToUtc(date: string, minutes: number): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = new Date(Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60));
  // Find offset: what ET wall-clock does `guess` correspond to?
  const p = etParts(guess);
  const diff = (p.date === date ? p.minutes : p.date < date ? p.minutes - 1440 : p.minutes + 1440) - minutes;
  return new Date(guess.getTime() - diff * 60_000);
}

function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export interface DayHours { open: number; close: number; preOpen: number; postClose: number; early: boolean }

export class MarketCalendar {
  private overrides = new Map<string, DayHours | null>();

  /** Provider-sourced day info (null = closed). */
  setOverride(date: string, hours: DayHours | null): void {
    this.overrides.set(date, hours);
  }

  isTradingDay(date: string): boolean {
    return this.hours(date) !== null;
  }

  hours(date: string): DayHours | null {
    if (this.overrides.has(date)) return this.overrides.get(date) ?? null;
    const wd = weekdayOf(date);
    if (wd === 0 || wd === 6 || HOLIDAYS[date]) return null;
    const early = EARLY_CLOSES.has(date);
    return { preOpen: 240, open: 570, close: early ? 780 : 960, postClose: early ? 1020 : 1200, early };
  }

  /** Next trading date strictly after `date`. */
  nextTradingDay(date: string): string {
    let d = addDays(date, 1);
    for (let i = 0; i < 15 && !this.isTradingDay(d); i++) d = addDays(d, 1);
    return d;
  }

  previousTradingDay(date: string): string {
    let d = addDays(date, -1);
    for (let i = 0; i < 15 && !this.isTradingDay(d); i++) d = addDays(d, -1);
    return d;
  }

  /** The most recent trading date on or before `date`. */
  latestTradingDay(date: string): string {
    return this.isTradingDay(date) ? date : this.previousTradingDay(date);
  }

  status(now: Date = new Date()): MarketStatus {
    const { date, minutes } = etParts(now);
    const h = this.hours(date);
    const serverTime = now.toISOString();
    if (!h) {
      const nd = this.nextTradingDay(date);
      const nh = this.hours(nd)!;
      const wd = weekdayOf(date);
      return {
        session: 'closed', label: 'Closed', isTradingDay: false,
        nextOpen: etToUtc(nd, nh.open).toISOString(), nextClose: etToUtc(nd, nh.close).toISOString(),
        holiday: wd !== 0 && wd !== 6 ? HOLIDAYS[date] ?? 'Market holiday' : null, earlyClose: false, serverTime,
      };
    }
    const openAt = etToUtc(date, h.open).toISOString();
    const closeAt = etToUtc(date, h.close).toISOString();
    const nd = this.nextTradingDay(date);
    const nh = this.hours(nd)!;
    const nextOpenTomorrow = etToUtc(nd, nh.open).toISOString();
    const nextCloseTomorrow = etToUtc(nd, nh.close).toISOString();
    const base = { isTradingDay: true, holiday: null, earlyClose: h.early, serverTime };
    if (minutes >= h.open && minutes < h.close) {
      return { ...base, session: 'open', label: 'Open', nextOpen: nextOpenTomorrow, nextClose: closeAt };
    }
    if (minutes >= h.preOpen && minutes < h.open) {
      return { ...base, session: 'pre', label: 'Pre-market', nextOpen: openAt, nextClose: closeAt };
    }
    if (minutes >= h.close && minutes < h.postClose) {
      return { ...base, session: 'post', label: 'After-hours', nextOpen: nextOpenTomorrow, nextClose: nextCloseTomorrow };
    }
    if (minutes < h.preOpen) {
      return { ...base, session: 'closed', label: 'Closed', nextOpen: openAt, nextClose: closeAt };
    }
    return { ...base, session: 'closed', label: 'Closed', nextOpen: nextOpenTomorrow, nextClose: nextCloseTomorrow };
  }

  /** True only during the regular session, when simulated orders may execute. */
  isRegularSessionOpen(now: Date = new Date()): boolean {
    return this.status(now).session === 'open';
  }

  /** UTC instant of the regular close for an ET trading date. */
  closeOf(date: string): Date | null {
    const h = this.hours(date);
    return h ? etToUtc(date, h.close) : null;
  }

  openOf(date: string): Date | null {
    const h = this.hours(date);
    return h ? etToUtc(date, h.open) : null;
  }
}
