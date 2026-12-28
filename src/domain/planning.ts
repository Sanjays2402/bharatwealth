import { addDays, addMonths, daysBetween, formatDate, fyEnd, fyOf, type ISODate } from './dates';
import { longTermFrom, replay, taxClassOf, taxSummary, termOf, type Realised, type TaxPerson, type TaxRates } from './gains';
import type { Item } from './portfolio';
import { isClosed } from './portfolio';
import { CLASSES, isUnitKind, type AssetClass, type Holding, type Plan, type Tx } from './types';

// ---- Target mix ----
export type Targets = Partial<Record<AssetClass, number>>;
export interface MixRow { cls: AssetClass; value: number; share: number; target: number; drift: number; toTarget: number; add: number }
/** Targets are percentages. `add` splits new money across whatever is short, so nothing has to be sold. */
export function targetMix(values: Partial<Record<AssetClass, number>>, targets: Targets, newMoney = 0): MixRow[] {
  const total = CLASSES.reduce((s, c) => s + (values[c] ?? 0), 0), after = total + newMoney;
  const rows = CLASSES.filter((c) => (values[c] ?? 0) > 0 || (targets[c] ?? 0) > 0).map((cls) => { const value = values[cls] ?? 0, target = (targets[cls] ?? 0) / 100, share = total ? value / total : 0; return { cls, value, share, target, drift: share - target, toTarget: total * target - value, add: 0, short: Math.max(0, after * target - value) }; });
  const short = rows.reduce((s, r) => s + r.short, 0);
  return rows.map(({ short: x, ...r }) => ({ ...r, add: short > 0 ? (x / short) * newMoney : 0 }));
}

// ---- Selling ----
export interface SaleResult { units: number; proceeds: number; cost: number; gain: number; short: number; long: number; tax: number; inHand: number; locked: number; waitUntil: ISODate | null; waitSaves: number }
const realisedBy = (h: Holding, txs: Tx[], units: number, price: number, date: ISODate, fees = 0): Realised[] => {
  const sale: Tx = { id: '~sale', holding_id: h.id, type: 'sell', date, units, price, amount: units * price, fees, note: null }, done = replay(h, txs).realised.length;
  return replay(h, [...txs.filter((t) => t.date <= date), sale]).realised.slice(done);
};
/** Tax is the difference this sale makes to the person's whole year, so the exemption and other losses count properly. */
export function simulateSale(i: Item, units: number, price: number, date: ISODate, earlier: Realised[], person: TaxPerson, r: TaxRates): SaleResult {
  const taxOf = (on: ISODate) => { const sold = realisedBy(i.h, i.txs, units, price, on), fy = fyOf(on); return { sold, tax: taxSummary([...earlier, ...sold], fy, person, r).tax - taxSummary(earlier, fy, person, r).tax }; };
  const now = taxOf(date), sum = (f: (x: Realised) => number) => now.sold.reduce((a, x) => a + f(x), 0), gain = sum((x) => x.gain);
  const later = now.sold.filter((x) => x.term === 'short').map((x) => longTermFrom(x.taxClass, x.buyDate)).filter((d): d is ISODate => !!d).sort().at(-1) ?? null;
  const waitTax = later && gain > 0 ? taxOf(later).tax : now.tax, saves = now.tax - waitTax;
  const locked = i.h.details.category === 'elss' ? now.sold.filter((x) => addMonths(x.buyDate, 36) > date).reduce((a, x) => a + x.units, 0) : 0;
  return { units, proceeds: units * price, cost: sum((x) => x.cost), gain, short: sum((x) => (x.term === 'short' ? x.gain : 0)), long: sum((x) => (x.term === 'long' ? x.gain : 0)), tax: now.tax, inHand: units * price - now.tax, locked, waitUntil: saves > 1 ? later : null, waitSaves: saves > 1 ? saves : 0 };
}
export interface Harvest { h: Holding; units: number; amount: number; gain: number; term: 'short' | 'long' }
/**
 * Long-term equity gains that fit in the unused exemption, and holdings now at a loss.
 * Units leave oldest first, so only lots at the front of the queue can be used.
 */
export function harvest(items: Item[], room: number, today: ISODate): { gains: Harvest[]; losses: Harvest[] } {
  const gains: Harvest[] = [], losses: Harvest[] = []; let left = room;
  const ready = items.filter((i) => isUnitKind(i.h.kind) && !isClosed(i) && i.v.price != null && i.v.freshness !== 'stale' && i.h.kind !== 'crypto');
  for (const i of ready) {
    const price = i.v.price!, round = (u: number) => (i.h.kind === 'mf' ? Math.floor(u * 1000) / 1000 : Math.floor(u + 1e-9)); let gUnits = 0, gain = 0, lUnits = 0, loss = 0, term: 'short' | 'long' = 'long';
    for (const l of i.v.replay?.lots ?? []) {
      const c = taxClassOf(i.h, l.date), t = termOf(c, l.date, today), cost = l.fmv ? Math.max(l.cost, Math.min(l.fmv, price)) : l.cost, each = price - cost;
      if (i.h.details.category === 'elss' && addMonths(l.date, 36) > today) break;
      if (c !== 'equity' || t !== 'long' || each <= 0 || left <= 0 || lUnits) break;
      const u = round(Math.min(l.units, left / each)); if (u <= 0) break; gUnits += u; gain += u * each; left -= u * each; if (u < l.units - 1e-6) break;
    }
    if (!gUnits) for (const l of i.v.replay?.lots ?? []) { const c = taxClassOf(i.h, l.date), t = termOf(c, l.date, today); if (price >= l.cost || (i.h.details.category === 'elss' && addMonths(l.date, 36) > today) || (lUnits && t !== term)) break; term = t; lUnits += l.units; loss += l.units * (price - l.cost); }
    if (gUnits) gains.push({ h: i.h, units: gUnits, amount: gUnits * price, gain, term: 'long' });
    if (lUnits && loss < -1) losses.push({ h: i.h, units: lUnits, amount: lUnits * price, gain: loss, term });
  }
  return { gains: gains.sort((a, b) => b.gain - a.gain), losses: losses.sort((a, b) => a.gain - b.gain) };
}
export const daysLeftInYear = (today: ISODate) => daysBetween(today, fyEnd(fyOf(today)));

// ---- Money in and out ----
export interface Movement { date: ISODate; amount: number; what: string; holding_id: string }
export interface MonthFlow { month: string; in: number; out: number; items: Movement[] }
const n = (v: unknown) => Number(v ?? 0) || 0, s = (v: unknown) => (v == null ? '' : String(v));
const STEP: Record<string, number> = { month: 1, quarter: 3, half: 6, year: 12, monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };
/** Only what is already arranged: payouts, maturities, SIPs, instalments and premiums. Dividends and rent are not guessed. */
export function cashFlow(items: Item[], plans: Plan[], today: ISODate, months = 12): MonthFlow[] {
  const end = addDays(addMonths(today.slice(0, 7) + '-01', months), -1), all: Movement[] = [];
  const every = (h: Holding, from: ISODate, step: number, amount: number, what: string, last: ISODate = end, first = 0) => { if (!from || !step || !amount) return; for (let k = first; k < 1200; k++) { const date = addMonths(from, k * step); if (date > end || date > last) break; if (date > today) all.push({ date, amount, what, holding_id: h.id }); } };
  for (const i of items) {
    if (isClosed(i)) continue;
    const { h, v } = i, d = h.details;
    if (v.payout && !v.matured) every(h, s(d.start_date), STEP[v.payout.every], v.payout.amount, `${h.name}: interest`, v.maturity ?? end, 1);
    if (h.kind === 'sgb' && n(d.issue_price) > 0) for (const l of v.replay?.lots ?? []) every(h, l.date, 6, (l.units * n(d.issue_price) * 0.025) / 2, `${h.name}: interest`, v.maturity ?? end, 1);
    if (v.maturity && v.maturity > today && v.maturity <= end && h.kind !== 'chit') all.push({ date: v.maturity, amount: v.maturityAmount ?? v.value, what: `${h.name} matures`, holding_id: h.id });
    if (h.kind === 'rd') every(h, s(d.start_date), 1, -n(d.monthly), `${h.name}: instalment`, addMonths(s(d.start_date), n(d.months) - 1));
    if (h.kind === 'chit') every(h, s(d.start_date), 1, -n(d.monthly), `${h.name}: instalment`, addMonths(s(d.start_date), n(d.months) - 1));
    if (h.kind === 'ulip') every(h, s(d.start_date), STEP[s(d.frequency)] ?? 12, -n(d.premium), `${h.name}: premium`, addDays(addMonths(s(d.start_date), n(d.pay_years) * 12), -1));
  }
  for (const p of plans) { const h = items.find((i) => i.h.id === p.holding_id)?.h; if (h && p.active && p.type !== 'stp') every(h, planDate(p, 0), 1, p.type === 'sip' ? -p.amount : p.amount, `${h.name}: ${p.type.toUpperCase()}`, p.end_date ?? end); }
  return Array.from({ length: months }, (_, k) => { const month = addMonths(today.slice(0, 7) + '-01', k).slice(0, 7), list = all.filter((m) => m.date.startsWith(month)).sort((a, b) => (a.date < b.date ? -1 : 1)); return { month, in: list.reduce((a, m) => a + Math.max(0, m.amount), 0), out: list.reduce((a, m) => a - Math.min(0, m.amount), 0), items: list }; });
}

// ---- SIP catch-up ----
/** The plan's k-th date. The first is on or after the start date. */
export function planDate(p: Pick<Plan, 'start_date' | 'day'>, k: number): ISODate { const first = `${p.start_date.slice(0, 8)}${String(Math.min(p.day, 28)).padStart(2, '0')}`; return addMonths(first < p.start_date ? addMonths(first, 1) : first, k); }
export interface Due { plan: Plan; date: ISODate }
const RECORDED: Record<Plan['type'], Tx['type'][]> = { sip: ['sip', 'buy'], swp: ['swp', 'sell'], stp: ['switch_out'] };
/** Instalments in the last year with nothing recorded that month. Waits 3 days, because units take that long to arrive. */
export function missedInstalments(plans: Plan[], txs: Tx[], today: ISODate): Due[] {
  const out: Due[] = [], from = addMonths(today, -12), until = addDays(today, -3);
  for (const p of plans) if (p.active) for (let k = 0; k < 1200; k++) {
    const date = planDate(p, k); if (date > until || (p.end_date && date > p.end_date)) break;
    if (date >= from && !txs.some((t) => t.holding_id === p.holding_id && RECORDED[p.type].includes(t.type) && t.date.slice(0, 7) === date.slice(0, 7) && Math.abs(t.amount + t.fees - p.amount) < Math.max(2, p.amount * 0.02))) out.push({ plan: p, date });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}
const STAMP = 0.00005, r3 = (x: number) => Math.round(x * 1000) / 1000, r2 = (x: number) => Math.round(x * 100) / 100;
/** Works out units from the official NAV. Stamp duty of 0.005% is taken from money going in, as fund houses do. */
export function instalmentTxs(due: Due, navs: { nav: number; date: ISODate }, target: { nav: number } | null, id: () => string): Tx[] {
  const { plan: p } = due, note = `Worked out from the NAV of ${formatDate(navs.date)}`, tx = (holding_id: string, type: Tx['type'], amount: number, nav: number, duty: boolean): Tx => { const fees = duty ? r2(amount * STAMP) : 0; return { id: id(), holding_id, type, date: navs.date, units: r3((amount - fees) / nav), price: nav, amount: r2(amount - fees), fees, note }; };
  if (p.type === 'sip') return [tx(p.holding_id, 'sip', p.amount, navs.nav, true)];
  if (p.type === 'swp') return [tx(p.holding_id, 'swp', p.amount, navs.nav, false)];
  return target && p.target_holding_id ? [tx(p.holding_id, 'switch_out', p.amount, navs.nav, false), tx(p.target_holding_id, 'switch_in', p.amount, target.nav, true)] : [];
}

// ---- Family record ----
/** Kinds where a nominee can be named and matters most when someone else has to claim the money. */
const NOMINEE_KINDS = new Set(['mf', 'stock', 'etf', 'fd', 'rd', 'td', 'nsc', 'kvp', 'mis', 'scss', 'ppf', 'epf', 'nps', 'savings', 'ulip', 'sgb']);
export const missingNominee = (items: Item[]) => items.filter((i) => !isClosed(i) && NOMINEE_KINDS.has(i.h.kind) && !s(i.h.details.nominee).trim());
