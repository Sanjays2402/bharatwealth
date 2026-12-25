import { addDays, addMonths, daysBetween, formatDate, fyOf, monthsBetween, todayIST, type ISODate } from './dates';
import { compoundTo, fdMaturityAmount, fdPayout, fdValue, rdMaturityAmount, rdValue, type FD } from './deposits';
import { freshness, type Freshness, type QuoteClass } from './freshness';
import { replay, type Replay } from './gains';
import { epfSchedule, fixedScheme, ppfMaturity, providentSchedule, ssyMaturity, type RateHistory, type YearRow } from './schemes';
import { formatMoney as formatINR } from './money';
import { fyLabel } from './dates';
import { IN_TYPES, OUT_TYPES, isUnitKind, type AssetClass, type Holding, type Quote, type Tx } from './types';
import { xirr, type Flow } from './xirr';
import ratesJson from '../data/rates.json';

export const RATES = ratesJson;
export type Quotes = Map<string, Quote>;
export interface Ctx { now: number; today: ISODate; quotes: Quotes }
export const makeCtx = (quotes: Quotes, now = Date.now()): Ctx => ({ now, today: todayIST(now), quotes });

export interface Valuation {
  invested: number; value: number; gain: number; realised: number; income: number;
  dayChange: number | null; units: number | null; price: number | null;
  asOf: number | null; freshness: Freshness | 'computed'; source: string | null;
  /** Shown beside the number when it is an estimate rather than a market price. */
  basis: string | null;
  flows: Flow[] | null; xirr: number | null;
  maturity: ISODate | null; maturityAmount: number | null; matured: boolean;
  payout: { amount: number; every: string } | null;
  warnings: string[];
  schedule: YearRow[] | null; replay: Replay | null;
}
const n = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0)) || 0;
const s = (v: unknown): string => (v == null ? '' : String(v));

export function assetClass(h: Pick<Holding, 'kind' | 'details'>): AssetClass {
  switch (h.kind) {
    case 'mf': {
      const c = s(h.details.category);
      if (['debt', 'liquid', 'hybrid_conservative'].includes(c)) return 'fixed_income';
      return c === 'gold_fof' || c === 'silver_fof' ? 'metals' : 'equity';
    }
    case 'etf': return ['gold', 'silver'].includes(s(h.details.etf_type)) ? 'metals' : h.details.etf_type === 'debt' ? 'fixed_income' : 'equity';
    case 'stock': return 'equity';
    case 'reit': case 'invit': case 'real_estate': return 'real_estate';
    case 'ppf': case 'epf': case 'nps': return 'retirement';
    case 'gold': case 'silver': case 'sgb': return 'metals';
    case 'crypto': return 'crypto';
    case 'other': case 'ulip': case 'chit': return 'other';
    default: return 'fixed_income';
  }
}
export function quoteKey(h: Pick<Holding, 'id' | 'kind' | 'symbol'>): { key: string; cls: QuoteClass } | null {
  switch (h.kind) {
    case 'mf': return h.symbol ? { key: `mf:${h.symbol}`, cls: 'nav' } : null;
    case 'stock': case 'etf': case 'reit': case 'invit': return h.symbol ? { key: `ex:${h.symbol}`, cls: 'exchange' } : null;
    case 'sgb': return h.symbol ? { key: `ex:${h.symbol}`, cls: 'exchange' } : { key: 'metal:XAU', cls: 'metal' };
    case 'gold': return { key: 'metal:XAU', cls: 'metal' };
    case 'silver': return { key: 'metal:XAG', cls: 'metal' };
    case 'crypto': return h.symbol ? { key: `crypto:${h.symbol}`, cls: 'crypto' } : null;
    default: return null;
  }
}

const OZ = 31.1034768;
export interface MetalRate { perGram: number; prevPerGram: number | null; asOf: number; freshness: Freshness; source: string; calibrated?: number | null }
/** 24K rupee price per gram: international spot, converted, plus import duty. Before GST and making charges. */
export function metalPerGram(metal: 'XAU' | 'XAG', ctx: Ctx): MetalRate | null {
  const m = ctx.quotes.get(`manual:${metal}`);
  if (m) return { perGram: m.price, prevPerGram: null, asOf: m.as_of, freshness: 'manual', source: 'Manual' };
  const spot = ctx.quotes.get(`metal:${metal}`), usd = fxRate('USD', ctx);
  if (!spot || !usd) return null;
  const cal = ctx.quotes.get(`cal:${metal}`), f = (p: number) => ((p * usd.rate) / OZ) * (1 + RATES.metals.import_duty) * (cal?.price ?? 1);
  const fr = freshness(spot, 'metal', ctx.now), asOf = Math.min(spot.as_of, usd.asOf);
  // The rupee price is only as fresh as its older half.
  const live = fr === 'live' && ctx.now - asOf > 30 * 60_000 ? 'delayed' : fr;
  return {
    perGram: f(spot.price), prevPerGram: spot.prev_close ? f(spot.prev_close) : null, asOf,
    freshness: usd.freshness === 'stale' ? 'stale' : live, calibrated: cal?.as_of ?? null,
    source: `${spot.source} spot × USD/INR + ${RATES.metals.import_duty * 100}% duty${cal ? ', matched to your local rate' : ''}`,
  };
}
export interface FxRate { rate: number; asOf: number; freshness: Freshness; source: string; manual: boolean }
/** Rupees per one unit of the currency. A manual rate always wins. */
export function fxRate(code: string, ctx: Ctx): FxRate | null {
  if (code === 'INR') return { rate: 1, asOf: ctx.now, freshness: 'live', source: '', manual: false };
  const q = ctx.quotes.get(`manual:fx:${code}`) ?? ctx.quotes.get(`fx:${code}`);
  return q ? { rate: q.price, asOf: q.as_of, freshness: freshness(q, 'fx', ctx.now), source: q.source, manual: !!q.manual } : null;
}

const base = (): Valuation => ({
  invested: 0, value: 0, gain: 0, realised: 0, income: 0, dayChange: null, units: null, price: null, asOf: null, freshness: 'computed', source: null,
  basis: null, flows: null, xirr: null, maturity: null, maturityAmount: null, matured: false, payout: null, warnings: [], schedule: null, replay: null,
});
const everyMonths = { month: 1, quarter: 3, half: 6, year: 12 } as const;
const FREQ: Record<string, number> = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };
/** Payout deposits: interest already received, plus what has built up since the last payout. */
function payouts(v: Valuation, principal: number, ratePct: number, start: ISODate, today: ISODate, amount: number, every: keyof typeof everyMonths) {
  const end = v.maturity && v.maturity < today ? v.maturity : today, paid = payoutFlows(start, end, amount, every);
  v.payout = { amount, every }; v.flows!.push(...paid);
  const last = paid.at(-1)?.date ?? start;
  if (end === today && end !== v.maturity) v.value += (principal * ratePct * daysBetween(last, end)) / 36500;
  // Interest typed in by hand replaces the estimate instead of adding to it.
  if (!v.income) v.income = paid.reduce((a, f) => a + f.amount, 0);
}
/** Interest already paid out, as cashflows, so XIRR sees payout deposits correctly. */
function payoutFlows(start: ISODate, end: ISODate, amount: number, every: keyof typeof everyMonths): Flow[] {
  const out: Flow[] = [];
  for (let k = everyMonths[every]; addMonths(start, k) <= end; k += everyMonths[every]) out.push({ date: addMonths(start, k), amount });
  return out;
}

export function valueHolding(h: Holding, txs: Tx[], ctx: Ctx): Valuation {
  const v = base(), d = h.details, today = ctx.today;
  const finish = () => {
    v.gain = h.kind === 'chit' && v.value === 0 ? 0 : v.value - v.invested;
    if (v.maturity) v.matured = v.maturity <= today;
    if (v.flows) v.xirr = xirr([...v.flows, { date: today, amount: v.value }]);
    return v;
  };

  if (isUnitKind(h.kind)) {
    const r = replay(h, txs, today);
    v.replay = r; v.units = r.units; v.invested = r.invested; v.income = r.income;
    v.realised = r.realised.reduce((a, x) => a + x.gain, 0);
    v.flows = txs.filter((t) => t.date <= today).flatMap((t): Flow[] =>
      IN_TYPES.includes(t.type) ? [{ date: t.date, amount: -(t.amount + t.fees) }]
      : OUT_TYPES.includes(t.type) || t.type === 'dividend' || t.type === 'interest' ? [{ date: t.date, amount: t.amount - t.fees }] : []);
    if (d.maturity_date) v.maturity = s(d.maturity_date);
    if (h.kind === 'sgb' && n(d.issue_price) > 0 && !txs.some((t) => t.type === 'interest')) {
      const end = v.maturity && v.maturity < today ? v.maturity : today;
      for (const l of r.lots) for (let k = 6; addMonths(l.date, k) <= end; k += 6) { const amount = (l.units * n(d.issue_price) * 0.025) / 2; v.flows.push({ date: addMonths(l.date, k), amount }); v.income += amount; }
    }
    const manual = ctx.quotes.get(`manual:${h.id}`);
    const k = quoteKey(h);
    if (manual) {
      Object.assign(v, { price: manual.price, asOf: manual.as_of, freshness: 'manual', source: 'Manual', basis: 'Price entered by you' });
    } else if (h.kind === 'gold' || h.kind === 'silver' || (h.kind === 'sgb' && !(k && ctx.quotes.has(k.key) && k.cls === 'exchange'))) {
      const m = metalPerGram(h.kind === 'silver' ? 'XAG' : 'XAU', ctx);
      if (m) {
        const purity = h.kind === 'gold' ? (n(d.purity) || 24) / 24 : 1;
        Object.assign(v, { price: m.perGram * purity, asOf: m.asOf, freshness: m.freshness, source: m.source });
        v.basis = h.kind === 'sgb' ? 'Estimated from the gold rate. Add the NSE code to use its real closing price' : 'Metal value before GST; making charges are not recovered';
        if (m.prevPerGram) v.dayChange = r.units * (m.perGram - m.prevPerGram) * purity;
      }
    } else if (k) {
      const q = ctx.quotes.get(k.key);
      if (q) {
        Object.assign(v, { price: q.price, asOf: q.as_of, freshness: freshness(q, k.cls, ctx.now), source: q.source });
        // A stale quote's "day change" belongs to some other day.
        if (q.prev_close && v.freshness !== 'stale') v.dayChange = r.units * (q.price - q.prev_close);
      }
    }
    if (v.price == null) { v.value = r.invested; v.freshness = 'none'; v.basis = 'No price yet, shown at cost'; }
    else v.value = r.units * v.price;
    return finish();
  }

  const income = txs.filter((t) => ['interest', 'rent', 'dividend'].includes(t.type)).reduce((a, t) => a + t.amount, 0);
  v.income = income;
  switch (h.kind) {
    case 'fd': {
      const fd = toFD(h);
      v.invested = fd.principal; v.value = fdValue(fd, today); v.maturity = fd.maturity; v.maturityAmount = fdMaturityAmount(fd);
      v.flows = [{ date: fd.start, amount: -fd.principal }];
      if (fd.payout !== 'cumulative') {
        const every = ({ monthly: 'month', quarterly: 'quarter', yearly: 'year' } as const)[fd.payout];
        payouts(v, fd.principal, fd.ratePct, fd.start, today, fdPayout(fd), every);
      }
      v.basis = 'Accrued value; closing early usually costs up to 1%';
      break;
    }
    case 'rd': {
      const start = s(d.start_date), months = n(d.months), r = rdValue(n(d.monthly), n(d.rate), start, months, today);
      v.invested = r.invested; v.value = r.value; v.maturity = r.maturity; v.maturityAmount = rdMaturityAmount(n(d.monthly), n(d.rate), start, months);
      v.flows = Array.from({ length: Math.round(r.invested / Math.max(1, n(d.monthly))) }, (_, i) => ({ date: addMonths(start, i), amount: -n(d.monthly) }));
      v.basis = 'Assumes every instalment was paid on time';
      break;
    }
    case 'nsc': case 'kvp': case 'mis': case 'scss': case 'td': {
      const start = s(d.start_date), f = fixedScheme(h.kind, n(d.principal), n(d.rate), start, today, n(d.months) || undefined);
      v.invested = n(d.principal); v.value = f.value; v.maturity = f.maturity; v.maturityAmount = f.maturityAmount;
      v.flows = [{ date: start, amount: -v.invested }];
      if (f.payoutEvery) payouts(v, v.invested, n(d.rate), start, today, f.payout, f.payoutEvery);
      v.basis = 'Accrued value at the rate locked when you invested';
      break;
    }
    case 'ppf': case 'ssy': {
      const opened = s(d.open_date), known = n(d.opening_balance) > 0 && d.opening_balance_date ? s(d.opening_balance_date) : null;
      const start = known ? addMonths(known.slice(0, 7) + '-01', 1) : opened;
      v.maturity = d.maturity_date ? s(d.maturity_date) : h.kind === 'ppf' ? ppfMaturity(opened) : ssyMaturity(opened);
      const deposits = txs.filter((t) => t.type === 'deposit'), wd = txs.filter((t) => t.type === 'withdrawal');
      const p = providentSchedule({
        start, openingBalance: n(d.opening_balance), deposits: deposits.filter((t) => !known || t.date > known), withdrawals: wd.filter((t) => !known || t.date > known),
        futureYearly: n(d.future_yearly), lastDepositFY: h.kind === 'ssy' ? fyOf(opened) + 14 : fyOf(opened) + 15,
        asOf: today, until: addDays(v.maturity, -1), rates: RATES.history[h.kind] as RateHistory,
      });
      const after = deposits.filter((t) => t.date <= today && (!known || t.date > known)).reduce((a, t) => a + t.amount, 0);
      v.invested = n(d.opening_balance) + after - wd.reduce((a, t) => a + t.amount, 0);
      v.warnings.push(...p.overLimit.map((o) => `${formatINR(o.excess)} deposited in ${fyLabel(o.fy)} is over the yearly limit and earns no interest. Ask the bank to return it.`));
      v.value = p.valueAsOf; v.schedule = p.rows; v.maturityAmount = p.rows.at(-1)?.closing ?? null;
      v.flows = [...(known ? [{ date: known, amount: -n(d.opening_balance) }] : []), ...deposits.filter((t) => t.date <= today && (!known || t.date > known)).map((t) => ({ date: t.date, amount: -t.amount })), ...wd.map((t) => ({ date: t.date, amount: t.amount }))];
      v.basis = 'Includes interest earned this year but not yet credited';
      break;
    }
    case 'epf': {
      const from = s(d.balance_date), retire = d.retirement_date ? s(d.retirement_date) : addMonths(today, 120);
      const p = epfSchedule({
        balanceEmployee: n(d.balance_employee), balanceEmployer: n(d.balance_employer), balanceDate: from,
        monthlyEmployee: n(d.monthly_employee), monthlyEmployer: n(d.monthly_employer), monthlyVpf: n(d.monthly_vpf),
        deposits: txs.filter((t) => t.type === 'deposit' || t.type === 'employer_deposit').map((t) => ({ date: t.date, amount: t.amount, employer: t.type === 'employer_deposit' })),
        withdrawals: txs.filter((t) => t.type === 'withdrawal'), asOf: today, until: retire, rates: RATES.history.epf,
      });
      const months = monthsBetween(from.slice(0, 7) + '-01', today.slice(0, 7) + '-01'), monthly = n(d.monthly_employee) + n(d.monthly_employer) + n(d.monthly_vpf);
      v.value = p.employee + p.employer + p.accrued; v.schedule = p.rows;
      v.invested = n(d.balance_employee) + n(d.balance_employer) + months * monthly + txs.filter((t) => t.type.endsWith('deposit')).reduce((a, t) => a + t.amount, 0) - txs.filter((t) => t.type === 'withdrawal').reduce((a, t) => a + t.amount, 0);
      v.flows = [{ date: from, amount: -(n(d.balance_employee) + n(d.balance_employer)) }, ...Array.from({ length: months }, (_, i) => ({ date: addMonths(from.slice(0, 7) + '-01', i + 1), amount: -monthly })),
        ...txs.filter((t) => t.type.endsWith('deposit')).map((t) => ({ date: t.date, amount: -t.amount })), ...txs.filter((t) => t.type === 'withdrawal').map((t) => ({ date: t.date, amount: t.amount }))];
      v.basis = `Estimated from your ${formatDate(from)} balance and monthly contributions`;
      break;
    }
    case 'nps': {
      let units = 0, asOf = Infinity, worst: Freshness = 'daily', day = 0;
      for (const c of ['e', 'c', 'g', 'a']) {
        const code = s(d[`${c}_code`]), u = n(d[`${c}_units`]);
        if (!code || !u) continue;
        const q = ctx.quotes.get(`nps:${code}`);
        if (!q) { worst = 'none'; continue; }
        const f = freshness(q, 'nps', ctx.now);
        if (f === 'stale' && worst !== 'none') worst = 'stale';
        units += u * q.price; asOf = Math.min(asOf, q.as_of); if (q.prev_close) day += u * (q.price - q.prev_close);
      }
      const useNav = units > 0 && worst !== 'none';
      // Contributions recorded after the balance was noted are on top of it; NAV units already include theirs.
      const later = txs.filter((t) => t.date <= today && d.balance_date && t.date > s(d.balance_date)).reduce((a, t) => a + (t.type === 'withdrawal' ? -t.amount : t.type === 'deposit' ? t.amount : 0), 0);
      v.invested = (n(d.contributed) || n(d.balance)) + later;
      v.value = useNav ? units : n(d.balance) + later;
      v.freshness = useNav ? worst : 'manual'; v.asOf = useNav ? asOf : d.balance_date ? Date.parse(s(d.balance_date)) : null;
      v.source = useNav ? 'npsnav.in' : 'Manual'; if (useNav && day && worst !== 'stale') v.dayChange = day;
      v.basis = useNav ? 'Units × latest NPS NAV' : 'Balance entered by you';
      const dep = txs.filter((t) => t.type === 'deposit');
      if (dep.length && Math.abs(dep.reduce((a, t) => a + t.amount, 0) - v.invested) < 1) v.flows = dep.map((t) => ({ date: t.date, amount: -t.amount }));
      break;
    }
    case 'real_estate': {
      const share = (n(d.ownership_pct) || 100) / 100;
      v.invested = (n(d.purchase_price) + n(d.other_costs)) * share;
      v.value = (n(d.current_value) || n(d.purchase_price)) * share;
      v.freshness = 'manual'; v.asOf = d.value_date ? Date.parse(s(d.value_date)) : null; v.source = 'Manual'; v.basis = 'Your own estimate of the market value';
      if (d.purchase_date) v.flows = [{ date: s(d.purchase_date), amount: -v.invested }, ...txs.filter((t) => t.type === 'rent').map((t) => ({ date: t.date, amount: t.amount }))];
      break;
    }
    case 'bond': {
      const start = s(d.start_date), p = n(d.principal), r = n(d.rate), every = ({ half_yearly: 'half', monthly: 'month', quarterly: 'quarter', yearly: 'year' } as const)[s(d.payout) as 'yearly'];
      v.invested = n(d.cost) || p; v.maturity = s(d.maturity_date); v.flows = [{ date: start, amount: -v.invested }];
      if (every) { v.value = p; v.maturityAmount = p; payouts(v, p, r, start, today, (p * r * everyMonths[every]) / 1200, every); }
      else { v.value = compoundTo(p, r, start, today < v.maturity ? today : v.maturity, 1); v.maturityAmount = compoundTo(p, r, start, v.maturity, 1); }
      if (n(d.current_value) > 0) { v.value = n(d.current_value); v.freshness = 'manual'; v.asOf = d.value_date ? Date.parse(s(d.value_date)) : null; }
      v.basis = n(d.current_value) > 0 ? 'Market value entered by you' : 'Face value plus interest earned; the market price can differ';
      break;
    }
    case 'savings': v.value = v.invested = n(d.balance); v.freshness = 'manual'; v.source = 'Manual'; v.asOf = Date.parse(s(d.balance_date)); v.basis = 'Balance entered by you'; break;
    case 'ulip': {
      const step = FREQ[s(d.frequency)] ?? 12, start = s(d.start_date), max = Math.round((n(d.pay_years) * 12) / step), own = txs.filter((t) => t.type === 'deposit'), paid: Flow[] = [];
      if (own.length) paid.push(...own.map((t) => ({ date: t.date, amount: -t.amount })));
      else for (let i = 0; i < max && addMonths(start, i * step) <= today; i++) paid.push({ date: addMonths(start, i * step), amount: -n(d.premium) });
      v.invested = -paid.reduce((a, f) => a + f.amount, 0); v.value = n(d.current_value); v.freshness = 'manual'; v.source = 'Manual'; v.asOf = d.value_date ? Date.parse(s(d.value_date)) : null;
      v.flows = [...paid, ...txs.filter((t) => t.type === 'withdrawal').map((t) => ({ date: t.date, amount: t.amount }))]; v.maturity = d.maturity_date ? s(d.maturity_date) : null;
      v.basis = own.length ? 'Fund value entered by you' : 'Fund value entered by you; premiums assumed paid on time';
      break;
    }
    case 'chit': {
      const start = s(d.start_date), months = n(d.months), won = !!d.prize_date && s(d.prize_date) <= today, paid = Array.from({ length: months }, (_, i) => addMonths(start, i)).filter((x) => x <= today).length;
      v.invested = paid * n(d.monthly); v.maturity = addMonths(start, months); v.value = won || v.maturity <= today ? 0 : v.invested;
      // Saving before the prize and repaying after it has no single rate of return, so none is claimed.
      v.flows = won ? null : [...Array.from({ length: paid }, (_, i) => ({ date: addMonths(start, i), amount: -n(d.monthly) })), ...txs.map((t) => ({ date: t.date, amount: t.amount }))];
      v.basis = won ? 'You have taken the prize; instalments still due count as a loan' : 'Instalments paid so far';
      break;
    }
    case 'other':
      v.invested = n(d.principal); v.value = n(d.current_value) || v.invested; v.freshness = 'manual'; v.source = 'Manual';
      v.asOf = d.value_date ? Date.parse(s(d.value_date)) : null; v.maturity = d.maturity_date ? s(d.maturity_date) : null; v.basis = 'Value entered by you';
      if (d.start_date) v.flows = [{ date: s(d.start_date), amount: -v.invested }, ...txs.map((t) => ({ date: t.date, amount: t.amount }))];
      break;
  }
  return finish();
}
export const toFD = (h: Holding): FD => ({
  principal: n(h.details.principal), ratePct: n(h.details.rate), start: s(h.details.start_date), maturity: s(h.details.maturity_date),
  payout: (h.details.payout as FD['payout']) || 'cumulative',
});
/** Debts that belong to an investment: property loans, and chit instalments still due after taking the prize. */
export function loanOf(h: Holding, ctx: Ctx): number {
  if (h.kind === 'real_estate') return n(h.details.loan_outstanding) * ((n(h.details.ownership_pct) || 100) / 100);
  if (h.kind === 'chit' && h.details.prize_date && s(h.details.prize_date) <= ctx.today) return Array.from({ length: n(h.details.months) }, (_, i) => addMonths(s(h.details.start_date), i)).filter((x) => x > ctx.today).length * n(h.details.monthly);
  return 0;
}
