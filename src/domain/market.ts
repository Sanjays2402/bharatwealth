import { addDays, toUTC, todayIST, type ISODate } from './dates';
import holidays from '../data/holidays.json';

const HOL = new Map(holidays.holidays.map((h) => [h.date, h.name]));
const OPEN = 9 * 60 + 15, CLOSE = 15 * 60 + 30;
export type MarketState = { open: boolean; reason: 'open' | 'pre' | 'after' | 'weekend' | 'holiday'; holiday?: string; calendarKnown: boolean };

const minutesIST = (now: number) => { const d = new Date(now + 5.5 * 3_600_000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const isWeekend = (d: ISODate) => [0, 6].includes(new Date(toUTC(d)).getUTCDay());
export const isTradingDay = (d: ISODate) => !isWeekend(d) && !HOL.has(d);

/** Regular NSE/BSE session. Special sessions such as muhurat trading are not modelled. */
export function marketState(now = Date.now()): MarketState {
  const d = todayIST(now), m = minutesIST(now);
  const calendarKnown = d >= holidays.covers_from && d <= holidays.covers_to;
  if (isWeekend(d)) return { open: false, reason: 'weekend', calendarKnown };
  if (HOL.has(d)) return { open: false, reason: 'holiday', holiday: HOL.get(d), calendarKnown };
  if (m < OPEN) return { open: false, reason: 'pre', calendarKnown };
  if (m >= CLOSE) return { open: false, reason: 'after', calendarKnown };
  return { open: true, reason: 'open', calendarKnown };
}
/** Most recent day on which the market has at least opened. */
export function lastSessionDate(now = Date.now()): ISODate {
  let d = todayIST(now);
  if (minutesIST(now) < OPEN) d = addDays(d, -1);
  while (!isTradingDay(d)) d = addDays(d, -1);
  return d;
}
/** Trading days strictly after `d`, up to and including `to`. */
export function tradingDaysSince(d: ISODate, to: ISODate): number {
  let n = 0;
  for (let x = addDays(d, 1); x <= to && n < 400; x = addDays(x, 1)) if (isTradingDay(x)) n++;
  return n;
}
