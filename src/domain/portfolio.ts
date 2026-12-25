import { addMonths, addDays, fyOf, type ISODate } from './dates';
import { fdInterestInFY, rdValue, tdsEstimate, type AccountType } from './deposits';
import { assetClass, loanOf, RATES, toFD, valueHolding, type Ctx, type Valuation } from './valuation';
import { CLASSES, type AssetClass, type Holding, type Plan, type Profile, type Tx } from './types';
import { xirr, type Flow } from './xirr';

export interface Item { h: Holding; txs: Tx[]; v: Valuation; cls: AssetClass }
export const isClosed = (i: Item) => i.v.units != null && i.v.units < 1e-6 && i.txs.length > 0;
export function buildItems(holdings: Holding[], txs: Tx[], ctx: Ctx): Item[] {
  const by = new Map<string, Tx[]>();
  for (const t of txs) by.set(t.holding_id, [...(by.get(t.holding_id) ?? []), t]);
  return holdings.map((h) => { const t = by.get(h.id) ?? []; return { h, txs: t, v: valueHolding(h, t, ctx), cls: assetClass(h) }; });
}
export interface Totals {
  value: number; invested: number; gain: number; realised: number; income: number; loans: number; netWorth: number;
  dayChange: number; dayBase: number; xirr: number | null; xirrCoverage: number; allocation: { cls: AssetClass; value: number }[]; stale: Item[]; unpriced: Item[];
}
export function totals(items: Item[], ctx: Ctx): Totals {
  const sum = (f: (i: Item) => number) => items.reduce((a, i) => a + f(i), 0);
  const value = sum((i) => i.v.value), loans = sum((i) => loanOf(i.h, ctx));
  const withFlows = items.filter((i) => i.v.flows?.length), covered = withFlows.reduce((a, i) => a + i.v.value, 0);
  const moving = items.filter((i) => i.v.dayChange != null), dayChange = moving.reduce((a, i) => a + i.v.dayChange!, 0);
  return {
    value, invested: sum((i) => i.v.invested), gain: sum((i) => i.v.gain), realised: sum((i) => i.v.realised), income: sum((i) => i.v.income), loans, netWorth: value - loans,
    dayChange, dayBase: moving.reduce((a, i) => a + i.v.value, 0) - dayChange,
    xirr: xirr([...withFlows.flatMap((i) => i.v.flows!), { date: ctx.today, amount: covered }]), xirrCoverage: value ? covered / value : 0,
    allocation: CLASSES.map((cls) => ({ cls, value: items.filter((i) => i.cls === cls).reduce((a, i) => a + i.v.value, 0) })).filter((a) => a.value > 0),
    stale: items.filter((i) => i.v.freshness === 'stale' && !isClosed(i)), unpriced: items.filter((i) => i.v.freshness === 'none' && !isClosed(i)),
  };
}

export type History = { date: ISODate; close: number }[];
/** "What if every rupee had gone into the index on the same day?" Uses the last close on or before each date. */
export function benchmark(flows: Flow[], hist: History, today: ISODate): { value: number; xirr: number | null } | null {
  if (!hist.length || !flows.length) return null;
  const f = [...flows].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (f[0].date < hist[0].date) return null;
  const at = (d: ISODate) => { let lo = 0, hi = hist.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (hist[m].date <= d) lo = m; else hi = m - 1; } return hist[lo].close; };
  const units = f.reduce((u, x) => u - x.amount / at(x.date), 0);
  const value = units * hist[hist.length - 1].close;
  return { value, xirr: value > 0 ? xirr([...f, { date: today, amount: value }]) : null };
}

export interface Upcoming { date: ISODate; type: 'maturity' | 'sip' | 'swp' | 'stp'; h: Holding; amount: number | null }
export function nextPlanDate(p: Plan, today: ISODate): ISODate | null {
  let d = p.start_date.slice(0, 8) + String(Math.min(p.day, 28)).padStart(2, '0');
  while (d < p.start_date || d < today) d = addMonths(d, 1);
  return p.end_date && d > p.end_date ? null : d;
}
export function upcoming(items: Item[], plans: Plan[], today: ISODate, horizonDays = 366): Upcoming[] {
  const end = addDays(today, horizonDays), out: Upcoming[] = [];
  for (const i of items) if (i.v.maturity && i.v.maturity >= today && i.v.maturity <= end && !isClosed(i)) out.push({ date: i.v.maturity, type: 'maturity', h: i.h, amount: i.v.maturityAmount });
  for (const p of plans) {
    const h = items.find((i) => i.h.id === p.holding_id)?.h, d = p.active ? nextPlanDate(p, today) : null;
    if (h && d && d <= end) out.push({ date: d, type: p.type, h, amount: p.amount });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

export interface TdsRow { profile: Profile; institution: string; account: AccountType; interest: number; tds: number; threshold: number | null; reason: string }
/** Interest is pooled per person, bank and account type before testing the threshold. */
export function tdsByInstitution(items: Item[], profiles: Profile[], fy: number): TdsRow[] {
  const groups = new Map<string, TdsRow & { nbfc: boolean }>();
  for (const { h } of items) {
    if (h.kind !== 'fd' && h.kind !== 'rd') continue;
    const profile = profiles.find((p) => p.id === h.profile_id);
    if (!profile) continue;
    const account = (h.details.account_type as AccountType) || 'resident', institution = h.institution || 'Unnamed bank', nbfc = h.details.is_nbfc === true;
    let interest: number;
    if (h.kind === 'fd') interest = fdInterestInFY(toFD(h), fy);
    else {
      const at = (d: ISODate) => { const r = rdValue(Number(h.details.monthly), Number(h.details.rate), String(h.details.start_date), Number(h.details.months), d); return r.value - r.invested; };
      interest = Math.max(0, at(`${fy + 1}-04-01`) - (fyOf(String(h.details.start_date)) < fy ? at(`${fy}-04-01`) : 0));
    }
    if (interest <= 0) continue;
    const key = [profile.id, institution.toLowerCase(), account, nbfc].join('|');
    const g = groups.get(key) ?? { profile, institution, account, nbfc, interest: 0, tds: 0, threshold: null, reason: '' };
    g.interest += interest; groups.set(key, g);
  }
  return [...groups.values()].map(({ nbfc, ...g }) => ({ ...g, ...tdsEstimate(g.interest, { account: g.account, senior: !!g.profile.is_senior, nbfc, hasPan: true }, RATES.tax.tds) })).sort((a, b) => b.interest - a.interest);
}
