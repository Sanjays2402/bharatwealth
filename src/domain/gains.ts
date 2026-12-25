import { addMonths, fyOf, type ISODate } from './dates';
import fmvData from '../data/fmv2018.json';
import rates from '../data/rates.json';
import { IN_TYPES, OUT_TYPES, type Holding, type Tx } from './types';

/** `fmv` is the 31 January 2018 value per unit, for lots old enough to have one. */
export interface Lot { date: ISODate; units: number; cost: number; fmv?: number | null }
export type TaxClass = 'equity' | 'listed_other' | 'unlisted_other' | 'slab' | 'crypto' | 'exempt';
export type Term = 'short' | 'long';
export interface Realised { buyDate: ISODate; sellDate: ISODate; units: number; cost: number; proceeds: number; gain: number; taxClass: TaxClass; term: Term; grandfathered?: 'applied' | 'missing' }
export interface Replay { lots: Lot[]; units: number; invested: number; realised: Realised[]; income: number; oversold: number }

const EPS = 1e-6;
const DEBT = ['debt', 'liquid', 'hybrid_conservative'];
const UNLISTED = ['international_fof', 'gold_fof', 'silver_fof', 'hybrid_balanced'];

/** Which capital-gains bucket a lot belongs to. Debt funds depend on when the lot was bought. */
export function taxClassOf(h: Pick<Holding, 'kind' | 'details'>, buyDate: ISODate): TaxClass {
  switch (h.kind) {
    case 'stock': case 'reit': case 'invit': return 'equity';
    case 'mf': {
      const c = String(h.details.category ?? 'flexi');
      if (DEBT.includes(c)) return buyDate >= '2023-04-01' ? 'slab' : 'unlisted_other';
      return UNLISTED.includes(c) ? 'unlisted_other' : 'equity';
    }
    case 'etf': {
      const t = String(h.details.etf_type ?? 'equity');
      if (t === 'debt') return buyDate >= '2023-04-01' ? 'slab' : 'listed_other';
      return t === 'equity' ? 'equity' : 'listed_other';
    }
    case 'sgb': return 'listed_other';
    case 'crypto': return 'crypto';
    default: return 'unlisted_other';
  }
}
const HOLD_MONTHS: Record<TaxClass, number> = { equity: 12, listed_other: 12, unlisted_other: 24, slab: Infinity, crypto: Infinity, exempt: 0 };
/** Long term means held for MORE than the period, so the anniversary itself is still short term. */
export function termOf(cls: TaxClass, buy: ISODate, sell: ISODate): Term {
  const m = HOLD_MONTHS[cls];
  return Number.isFinite(m) && sell > addMonths(buy, m) ? 'long' : 'short';
}
export function longTermFrom(cls: TaxClass, buy: ISODate): ISODate | null {
  const m = HOLD_MONTHS[cls];
  if (!Number.isFinite(m)) return null;
  const d = new Date(Date.parse(addMonths(buy, m) + 'T00:00:00Z') + 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** Value on 31 January 2018: the day's high for shares, the NAV for funds. Null when it was not listed or is not known. */
export function fmv2018(h: { kind: Holding['kind']; symbol?: string | null }): number | null {
  if (!h.symbol) return null;
  if (h.kind === 'mf') return (fmvData.funds as Record<string, number>)[h.symbol] ?? null;
  return (fmvData.stocks as Record<string, number>)[h.symbol.replace(/\.(NS|BO)$/, '').replace(/-(RR|IV|BE)$/, '')] ?? null;
}
/** Replays transactions in date order, matching sales to the oldest units first (FIFO). */
export function replay(h: Pick<Holding, 'kind' | 'details'> & { symbol?: string | null }, txs: Tx[], until?: ISODate): Replay {
  const rank = (t: Tx) => (t.type === 'split' ? 0 : OUT_TYPES.includes(t.type) ? 2 : 1);
  const sorted = txs.filter((t) => !until || t.date <= until).sort((a, b) => (a.date === b.date ? rank(a) - rank(b) : a.date < b.date ? -1 : 1));
  let lots: Lot[] = [];
  const realised: Realised[] = [];
  let income = 0, oversold = 0;
  for (const t of sorted) {
    const units = t.units ?? 0;
    if (IN_TYPES.includes(t.type)) { if (units > 0) lots.push({ date: t.date, units, cost: (t.amount + t.fees) / units, ...(t.date <= '2018-01-31' && taxClassOf(h, t.date) === 'equity' ? { fmv: fmv2018(h) } : {}) }); }
    else if (t.type === 'bonus') { if (units > 0) lots.push({ date: t.date, units, cost: 0 }); }
    else if (t.type === 'split') { if (units > 0) lots = lots.map((l) => ({ ...l, units: l.units * units, cost: l.cost / units, ...(l.fmv && t.date > '2018-01-31' ? { fmv: l.fmv / units } : {}) })); }
    else if (t.type === 'dividend' || t.type === 'interest' || t.type === 'rent') income += t.amount - t.fees;
    else if (OUT_TYPES.includes(t.type) && units > 0) {
      let left = units;
      // For crypto only the purchase cost may be deducted, never the exchange's selling charges.
      const net = (t.amount - (h.kind === 'crypto' ? 0 : t.fees)) / units;
      while (left > EPS && lots.length) {
        const l = lots[0], n = Math.min(left, l.units);
        const redeemed = h.kind === 'sgb' && h.details.original_subscriber === true && !!h.details.maturity_date && t.date >= String(h.details.maturity_date);
        const cls: TaxClass = redeemed ? 'exempt' : taxClassOf(h, l.date);
        // Grandfathering: gains up to 31 January 2018 are not taxed. The cost becomes that day's value,
        // but never more than the sale price, so the rule cannot create a loss.
        const old = l.fmv !== undefined, cost = l.fmv ? Math.max(l.cost, Math.min(l.fmv, net)) : l.cost;
        realised.push({ buyDate: l.date, sellDate: t.date, units: n, cost: n * cost, proceeds: n * net, gain: n * (net - cost), taxClass: cls, term: termOf(cls, l.date, t.date), ...(old ? { grandfathered: l.fmv ? 'applied' as const : 'missing' as const } : {}) });
        l.units -= n; left -= n;
        if (l.units <= EPS) lots.shift();
      }
      if (left > EPS) oversold += left;
    }
  }
  return { lots, realised, income, oversold, units: lots.reduce((s, l) => s + l.units, 0), invested: lots.reduce((s, l) => s + l.units * l.cost, 0) };
}

export interface TaxRates { equity_stcg: number; equity_ltcg: number; equity_exemption: number; other_ltcg: number; crypto: number; cess: number; surcharge: { above: number; rate: number }[]; surcharge_cap_new: number; surcharge_cap_gains: number; cii: Record<string, number>; indexed_rate: number }
/** What the app cannot know from the investments themselves. `income` is taxable income apart from these gains. */
export interface TaxPerson { slab: number; income: number; regime: 'new' | 'old'; carriedShort: number; carriedLong: number }
export const plainPerson = (slab: number): TaxPerson => ({ slab, income: 0, regime: 'new', carriedShort: 0, carriedLong: 0 });
/** Reads each person's tax details from settings, falling back to the general slab. */
export const taxPeople = (settings: Record<string, unknown>) => (who: string): TaxPerson => ({ ...plainPerson(Number(settings.slab ?? 0.3)), ...((settings[`tax.${who}`] as Partial<TaxPerson>) ?? {}) });
export const surchargeRate = (income: number, regime: 'new' | 'old', r: Pick<TaxRates, 'surcharge' | 'surcharge_cap_new'> = rates.tax): number => { const x = r.surcharge.filter((b) => income > b.above).at(-1)?.rate ?? 0; return regime === 'new' ? Math.min(x, r.surcharge_cap_new) : x; };
export interface TaxSummary {
  equityShort: number; equityLong: number; otherShort: number; otherLong: number; cryptoGain: number; cryptoLoss: number; exempt: number;
  exemptionUsed: number; exemptionLeft: number; surcharge: number; unusedShort: number; unusedLong: number; tax: number;
}
/**
 * Estimate for one financial year. Short-term losses reduce any gain, long-term losses only long-term
 * gains, and crypto losses reduce nothing. This year's losses are used before earlier years'.
 * Marginal relief just above a surcharge threshold is not included, so tax there is overstated.
 */
export function taxSummary(items: Realised[], fy: number, who: number | TaxPerson, r: TaxRates): TaxSummary {
  const me = typeof who === 'number' ? plainPerson(who) : who, slab = me.slab;
  const x = items.filter((i) => fyOf(i.sellDate) === fy);
  const sum = (f: (i: Realised) => boolean) => x.filter(f).reduce((s, i) => s + i.gain, 0);
  const equityShort = sum((i) => i.taxClass === 'equity' && i.term === 'short');
  const equityLong = sum((i) => i.taxClass === 'equity' && i.term === 'long');
  const isOther = (i: Realised) => ['listed_other', 'unlisted_other', 'slab'].includes(i.taxClass);
  const otherShort = sum((i) => isOther(i) && i.term === 'short');
  const otherLong = sum((i) => isOther(i) && i.term === 'long');
  const cryptoGain = sum((i) => i.taxClass === 'crypto' && i.gain > 0), cryptoLoss = sum((i) => i.taxClass === 'crypto' && i.gain < 0);
  const pos = { os: Math.max(0, otherShort), es: Math.max(0, equityShort), ol: Math.max(0, otherLong), el: Math.max(0, equityLong) };
  const use = (loss: number, keys: (keyof typeof pos)[]) => { for (const k of keys) { const n = Math.min(loss, pos[k]); pos[k] -= n; loss -= n; } return loss; };
  const order: (keyof typeof pos)[] = slab >= r.equity_stcg ? ['os', 'es', 'ol', 'el'] : ['es', 'os', 'ol', 'el'];
  let unusedLong = use(-Math.min(0, equityLong) - Math.min(0, otherLong), ['ol', 'el']), unusedShort = use(-Math.min(0, equityShort) - Math.min(0, otherShort), order);
  unusedLong += use(me.carriedLong, ['ol', 'el']); unusedShort += use(me.carriedShort, order);
  const exemptionUsed = Math.min(pos.el, r.equity_exemption);
  const capped = pos.es * r.equity_stcg + pos.ol * r.other_ltcg + (pos.el - exemptionUsed) * r.equity_ltcg, full = pos.os * slab + cryptoGain * r.crypto;
  // Gains count towards the thresholds, but on their own they cannot push the surcharge above 15%.
  const special = pos.es + pos.ol + pos.el - exemptionUsed, rest = me.income + pos.os + cryptoGain, gainsRate = Math.min(r.surcharge_cap_gains, surchargeRate(rest + special, me.regime, r)), surcharge = capped * gainsRate + full * Math.max(gainsRate, surchargeRate(rest, me.regime, r));
  return { equityShort, equityLong, otherShort, otherLong, cryptoGain, cryptoLoss, exempt: sum((i) => i.taxClass === 'exempt'), exemptionUsed, exemptionLeft: r.equity_exemption - exemptionUsed, surcharge, unusedShort, unusedLong, tax: (capped + full + surcharge) * (1 + r.cess) };
}

/** Each person is taxed alone: own exemption, own losses. `people` adds those who sold nothing, so their unused room counts. */
export function familyTax(items: { who: string; r: Realised }[], fy: number, slab: number | ((who: string) => TaxPerson), r: TaxRates, people: string[] = []): TaxSummary {
  const who = [...new Set([...people, ...items.map((i) => i.who)])], each = who.map((w) => taxSummary(items.filter((i) => i.who === w).map((i) => i.r), fy, typeof slab === 'number' ? slab : slab(w), r));
  const total = taxSummary([], fy, 0, r);
  if (!each.length) return total;
  for (const k of Object.keys(total) as (keyof TaxSummary)[]) total[k] = each.reduce((s, e) => s + e[k], 0);
  return total;
}

export interface PropertySale { bought: ISODate; sold: ISODate; cost: number; price: number; improvements: number; resident: boolean; slab: number }
/** Land and buildings. Residents who bought before 23 July 2024 may choose 20% on the indexed gain if that is less. */
export function propertySale(p: PropertySale, r: TaxRates) {
  const cost = p.cost + p.improvements, cess = 1 + r.cess, gain = p.price - cost, needs2001Value = p.bought < '2001-04-01';
  if (termOf('unlisted_other', p.bought, p.sold) === 'short') return { term: 'short' as const, gain, plain: Math.max(0, gain) * p.slab * cess, indexedCost: null, withIndexation: null, best: 'slab' as const, needs2001Value };
  const plain = Math.max(0, gain) * r.other_ltcg * cess, from = r.cii[String(Math.max(2001, fyOf(p.bought)))], to = r.cii[String(fyOf(p.sold))], allowed = p.resident && p.bought < '2024-07-23' && !!from && !!to;
  const indexedCost = allowed ? (cost * to) / from : null, withIndexation = indexedCost == null ? null : Math.max(0, p.price - indexedCost) * r.indexed_rate * cess;
  return { term: 'long' as const, gain, plain, indexedCost, withIndexation, best: withIndexation != null && withIndexation < plain ? 'indexed' as const : 'plain' as const, needs2001Value };
}

/** Extra cost of a regular plan: the same investment growing at a rate lower by the commission. */
export function regularPlanCost(value: number, monthly: number, years: number, grossReturn: number, regularER: number, directER: number) {
  const grow = (er: number) => {
    const m = Math.pow(1 + grossReturn - er, 1 / 12) - 1;
    let v = value;
    for (let i = 0; i < years * 12; i++) v = (v + monthly) * (1 + m);
    return v;
  };
  const direct = grow(directER), regular = grow(regularER);
  return { direct, regular, lost: direct - regular };
}
