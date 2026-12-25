import type { Quote } from './types';
import { todayIST } from './dates';
import { lastSessionDate, marketState, tradingDaysSince } from './market';

export type QuoteClass = 'nav' | 'exchange' | 'fx' | 'metal' | 'crypto' | 'nps';
/**
 * `live` is only ever claimed for feeds that really are near real time (crypto, spot metals) and only
 * while the quote is minutes old. Exchange prices are at best `delayed`.
 */
export type Freshness = 'live' | 'delayed' | 'closed' | 'daily' | 'manual' | 'stale' | 'none';
const MIN = 60_000, HOUR = 60 * MIN;

export function freshness(q: (Pick<Quote, 'as_of' | 'manual'> & { source?: string }) | null | undefined, cls: QuoteClass, now = Date.now()): Freshness {
  if (!q) return 'none';
  if (q.manual) return 'manual';
  const age = now - q.as_of;
  switch (cls) {
    case 'nav': return tradingDaysSince(todayIST(q.as_of), todayIST(now)) > 2 ? 'stale' : 'daily';
    case 'nps': return tradingDaysSince(todayIST(q.as_of), todayIST(now)) > 4 ? 'stale' : 'daily';
    case 'exchange':
      if (marketState(now).open) {
        if (age <= 30 * MIN) return 'delayed';
        // The previous session's official close is old, but it is exactly what it says it is.
        return (q.source === 'NSE' || q.source === 'BSE') && tradingDaysSince(todayIST(q.as_of), todayIST(now)) <= 1 ? 'closed' : 'stale';
      }
      return todayIST(q.as_of) >= lastSessionDate(now) ? 'closed' : 'stale';
    case 'fx': return age <= 2 * HOUR ? 'delayed' : age <= 80 * HOUR ? 'daily' : 'stale';
    case 'metal': return age <= 30 * MIN ? 'live' : age <= 72 * HOUR ? 'closed' : 'stale';
    case 'crypto': return age <= 15 * MIN ? 'live' : 'stale';
  }
}
