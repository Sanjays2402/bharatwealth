import type { Item } from './portfolio';
import type { Upcoming } from './portfolio';
import type { Reminder, Profile } from './types';
import { addDays } from './dates';

type Cell = string | number | null | undefined;
/** A cell starting with = + - @ can run as a formula in Excel, so text like that gets a leading quote. */
const cell = (c: Cell): string => { if (c == null) return ''; if (typeof c === 'number') return Number.isFinite(c) ? String(Math.round(c * 1e6) / 1e6) : ''; const s = /^[=+\-@\t\r]/.test(c) ? "'" + c : c; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** Starts with a byte-order mark so Excel shows ₹ and Hindi correctly. */
export const toCSV = (rows: Cell[][]) => '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
const who = (ps: Profile[], id: string) => ps.find((p) => p.id === id)?.name ?? '';
export const holdingsCSV = (items: Item[], ps: Profile[], label: (k: string) => string) => toCSV([['Person', 'Type', 'Name', 'Institution', 'Units', 'Price (INR)', 'Price as of', 'Price status', 'Invested (INR)', 'Value (INR)', 'Gain (INR)', 'XIRR %'], ...items.map(({ h, v }) => [who(ps, h.profile_id), label(h.kind), h.name, h.institution, v.units, v.price, v.asOf ? new Date(v.asOf).toISOString() : '', v.freshness, r2(v.invested), r2(v.value), r2(v.gain), v.xirr == null ? null : r2(v.xirr * 100)])]);
export const transactionsCSV = (items: Item[], ps: Profile[]) => toCSV([['Person', 'Name', 'Date', 'Type', 'Units', 'Price', 'Amount', 'Charges', 'Note'], ...items.flatMap(({ h, txs }) => txs.map((t) => [who(ps, h.profile_id), h.name, t.date, t.type, t.units, t.price, t.amount, t.fees, t.note]))]);
export const gainsCSV = (items: Item[], ps: Profile[], from: string, to: string) => toCSV([['Person', 'Name', 'Bought', 'Sold', 'Units', 'Cost', 'Received', 'Gain', 'Term', 'Taxed as'], ...items.flatMap(({ h, v }) => (v.replay?.realised ?? []).filter((r) => r.sellDate >= from && r.sellDate <= to).map((r) => [who(ps, h.profile_id), h.name, r.buyDate, r.sellDate, r.units, r2(r.cost), r2(r.proceeds), r2(r.gain), r.term, r.taxClass]))]);
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Dates for any calendar app. Amounts are left out because calendars are often shared. */
export function toICS(up: Upcoming[], reminders: Reminder[], stamp: string): string {
  const esc = (s: string) => s.replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n'), d = (x: string) => x.replace(/-/g, '');
  const ev = (uid: string, date: string, title: string) => ['BEGIN:VEVENT', `UID:${uid}@bharatwealth`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d(date)}`, `DTEND;VALUE=DATE:${d(addDays(date, 1))}`, `SUMMARY:${esc(title)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(title)}`, 'TRIGGER:-P1D', 'END:VALARM', 'END:VEVENT'];
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BharatWealth//EN', ...up.flatMap((u) => ev(`${u.type}-${u.h.id}-${u.date}`, u.date, u.type === 'maturity' ? `${u.h.name} matures` : `${u.type.toUpperCase()}: ${u.h.name}`)), ...reminders.filter((r) => !r.done).flatMap((r) => ev(r.id, r.due_date, r.title)), 'END:VCALENDAR'].join('\r\n') + '\r\n';
}
