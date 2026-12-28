import { addDays, type ISODate } from '../domain/dates';
import { isTradingDay } from '../domain/market';
import { amfiDate, parseNavAll } from './amfi';
import type { HttpGet } from './http';

/**
 * The NAV an instalment gets: its own date, or the next day a NAV was published. Uses AMFI's file for
 * every scheme on that day, so the request does not show which funds are held.
 */
export class NavHistory {
  private days = new Map<ISODate, Promise<Map<string, { nav: number; date: ISODate }>>>();
  constructor(private get: HttpGet, private pause: () => Promise<unknown> = () => new Promise((r) => setTimeout(r, 400))) {}
  private day(d: ISODate) {
    let p = this.days.get(d);
    if (!p) { p = this.pause().then(() => this.get(`https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx?frmdt=${amfiDate(d)}`)).then((t) => { try { return new Map(parseNavAll(t).filter((s) => s.navDate === d).map((s) => [s.code, { nav: s.nav, date: d }])); } catch { return new Map(); } }); this.days.set(d, p); p.catch(() => this.days.delete(d)); }
    return p;
  }
  async on(code: string, date: ISODate, today: ISODate): Promise<{ nav: number; date: ISODate } | null> {
    for (let d = date, k = 0; k < 7 && d <= today; d = addDays(d, 1), k++) { if (!isTradingDay(d)) continue; const x = (await this.day(d)).get(code); if (x) return x; }
    return null;
  }
}
