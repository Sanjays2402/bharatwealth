/** Calendar dates are plain `YYYY-MM-DD` strings everywhere; no local-timezone surprises. */
export type ISODate = string;
const DAY = 86_400_000;
const IST_OFFSET = 5.5 * 3_600_000;

export const toUTC = (d: ISODate): number => Date.parse(d.slice(0, 10) + 'T00:00:00Z');
export const fromUTC = (ms: number): ISODate => new Date(ms).toISOString().slice(0, 10);
export const isISODate = (s: unknown): s is ISODate =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toUTC(s)) && fromUTC(toUTC(s)) === s;
/** Today's date in India, whatever timezone the computer is in. */
export const todayIST = (now = Date.now()): ISODate => fromUTC(now + IST_OFFSET);
export const addDays = (d: ISODate, n: number): ISODate => fromUTC(toUTC(d) + n * DAY);
export const daysBetween = (a: ISODate, b: ISODate): number => Math.round((toUTC(b) - toUTC(a)) / DAY);

/** Adds months, clamping to month end (31 Jan + 1m = 28/29 Feb). */
export function addMonths(d: ISODate, n: number): ISODate {
  const [y, m, day] = d.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, last));
  return first.toISOString().slice(0, 10);
}
/** Whole months elapsed from a to b (0 if b is before a). */
export function monthsBetween(a: ISODate, b: ISODate): number {
  if (b <= a) return 0;
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  const n = (by - ay) * 12 + (bm - am);
  return addMonths(a, n) > b ? n - 1 : n;
}
/** Indian financial year is named by its starting year: 2026 means FY 2026-27. */
export const fyOf = (d: ISODate): number => {
  const [y, m] = d.split('-').map(Number);
  return m >= 4 ? y : y - 1;
};
export const fyStart = (fy: number): ISODate => `${fy}-04-01`;
export const fyEnd = (fy: number): ISODate => `${fy + 1}-03-31`;
export const fyLabel = (fy: number): string => `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const formatDate = (d: ISODate): string => {
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${Number(day)} ${MON[Number(m) - 1]} ${y}`;
};
/** Parses the date formats that turn up in Indian statements. Day always comes before month. */
export function parseDate(s: string): ISODate | null {
  const t = s.trim();
  if (isISODate(t.slice(0, 10))) return t.slice(0, 10);
  let m = /^(\d{1,2})[-/ .]([A-Za-z]{3})[A-Za-z]*[-/ .,]+(\d{4}|\d{2})$/.exec(t);
  let y: number, mo: number, d: number;
  if (m) {
    mo = MON.findIndex((x) => x.toLowerCase() === m![2].toLowerCase()) + 1;
    d = +m[1]; y = +m[3];
  } else {
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(t);
    if (!m) return null;
    d = +m[1]; mo = +m[2]; y = +m[3];
  }
  if (y < 100) y += y > 70 ? 1900 : 2000;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isISODate(iso) ? iso : null;
}
/** Timestamp like "24 Dec 2026, 3:30 pm IST". */
export function formatIST(ms: number): string {
  const d = new Date(ms + IST_OFFSET);
  const h = d.getUTCHours();
  return `${formatDate(d.toISOString())}, ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'} IST`;
}
