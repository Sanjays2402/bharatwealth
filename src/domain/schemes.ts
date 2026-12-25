import { addDays, addMonths, fyEnd, fyOf, monthsBetween, type ISODate } from './dates';
import { compoundTo } from './deposits';

/** Dated rate steps, oldest first. */
export type RateHistory = { from: ISODate; rate: number }[];
export function rateOn(h: RateHistory, d: ISODate): number {
  let r = h[0].rate;
  for (const s of h) { if (s.from <= d) r = s.rate; else break; }
  return r;
}

export interface YearRow { fy: number; opening: number; deposits: number; interest: number; withdrawals: number; closing: number; projected: boolean }
export interface ProvidentInput {
  /** Where the simulation starts: account opening, or the date of a known passbook balance. */
  start: ISODate; openingBalance?: number;
  deposits: { date: ISODate; amount: number }[];
  withdrawals?: { date: ISODate; amount: number }[];
  /** Deposits assumed each April for years after `asOf`. */
  futureYearly?: number;
  lastDepositFY?: number;
  asOf: ISODate; until: ISODate; rates: RateHistory;
}
/**
 * PPF and Sukanya Samriddhi: interest each month on the lowest balance between the 5th and month end,
 * credited once on 31 March. A deposit after the 5th therefore earns nothing for that month.
 */
export function providentSchedule(p: ProvidentInput): { rows: YearRow[]; valueAsOf: number; accruedInterest: number; overLimit: { fy: number; excess: number }[] } {
  const overLimit: { fy: number; excess: number }[] = [];
  /** Money above the yearly limit sits in the account earning nothing until the bank returns it. */
  let idle = 0;
  const rows: YearRow[] = [];
  let bal = p.openingBalance ?? 0, valueAsOf = bal, accruedInterest = 0;
  const asOfMonth = p.asOf.slice(0, 7);
  let cur = p.start.slice(0, 7) + '-01';
  let row: YearRow = { fy: fyOf(p.start), opening: bal, deposits: 0, interest: 0, withdrawals: 0, closing: bal, projected: false };
  while (cur <= p.until) {
    const month = cur.slice(0, 7), fy = fyOf(cur);
    const inMonth = (x: { date: ISODate }) => x.date.slice(0, 7) === month && x.date >= p.start && x.date <= p.asOf;
    const dep = p.deposits.filter(inMonth), wd = (p.withdrawals ?? []).filter(inMonth);
    const early = dep.filter((d) => Number(d.date.slice(8)) <= 5).reduce((s, d) => s + d.amount, 0);
    let total = dep.reduce((s, d) => s + d.amount, 0);
    const out = wd.reduce((s, d) => s + d.amount, 0);
    let earlyAll = early;
    if (p.futureYearly && cur > p.asOf && month.endsWith('-04') && (p.lastDepositFY == null || fy <= p.lastDepositFY)) { total += p.futureYearly; earlyAll += p.futureYearly; }
    const room = Math.max(0, depositLimit(fy) - row.deposits), over = Math.max(0, total - room);
    if (over > 0) { idle += over; const o = overLimit.find((x) => x.fy === fy); if (o) o.excess += over; else overLimit.push({ fy, excess: over }); }
    const interest = (Math.max(0, bal + Math.min(earlyAll, room) - (idle - over) - out) * rateOn(p.rates, cur)) / 1200;
    // The month under way has not finished earning; leave it out of today's value.
    if (month === asOfMonth) { valueAsOf = bal + total - out + row.interest; accruedInterest = row.interest; }
    row.interest += interest; row.deposits += total; row.withdrawals += out;
    bal += total - out;
    const next = addMonths(cur, 1);
    if (fyOf(next) !== fy || next > p.until) {
      row.interest = Math.round(row.interest); bal += row.interest;
      row.closing = bal; row.projected = fyEnd(fy) > p.asOf;
      rows.push(row);
      row = { fy: fyOf(next), opening: bal, deposits: 0, interest: 0, withdrawals: 0, closing: bal, projected: true };
    }
    cur = next;
  }
  if (asOfMonth > p.until.slice(0, 7)) { valueAsOf = bal; accruedInterest = 0; }
  return { rows, valueAsOf, accruedInterest, overLimit };
}
/** Yearly deposit limit for PPF; Sukanya Samriddhi has always been ₹1,50,000. */
export const depositLimit = (fy: number) => (fy >= 2014 ? 150000 : fy >= 2011 ? 100000 : 70000);
/** 15 full financial years after the year of opening; matures on 1 April. */
export const ppfMaturity = (opened: ISODate): ISODate => addDays(fyEnd(fyOf(opened) + 15), 1);
export const ssyMaturity = (opened: ISODate): ISODate => addMonths(opened, 21 * 12);
/** Key PPF dates; partial withdrawal opens in the 7th financial year. */
export function ppfMilestones(opened: ISODate) {
  const fy = fyOf(opened);
  return { loanFrom: `${fy + 2}-04-01`, loanUntil: fyEnd(fy + 5), partialFrom: `${fy + 6}-04-01`, prematureFrom: `${fy + 6}-04-01`, maturity: ppfMaturity(opened) };
}

export interface FixedScheme { value: number; maturity: ISODate; maturityAmount: number; payout: number; payoutEvery: 'month' | 'quarter' | 'year' | null }
/** NSC, KVP, MIS, SCSS and Post Office TD: the rate is locked on the day you invest. */
export function fixedScheme(kind: 'nsc' | 'kvp' | 'mis' | 'scss' | 'td', amount: number, ratePct: number, start: ISODate, on: ISODate, tenureMonths?: number): FixedScheme {
  const r = ratePct / 100;
  if (kind === 'nsc') {
    const maturity = addMonths(start, 60);
    return { maturity, maturityAmount: amount * Math.pow(1 + r, 5), value: compoundTo(amount, ratePct, start, on < maturity ? on : maturity, 1), payout: 0, payoutEvery: null };
  }
  if (kind === 'kvp') {
    // KVP is defined by when it doubles, not by an exact annual yield.
    const months = tenureMonths ?? Math.round((12 * Math.log(2)) / Math.log(1 + r));
    const maturity = addMonths(start, months);
    return { maturity, maturityAmount: amount * 2, value: amount * Math.pow(2, Math.min(1, monthsBetween(start, on) / months)), payout: 0, payoutEvery: null };
  }
  const months = kind === 'td' ? tenureMonths ?? 60 : 60;
  const maturity = addMonths(start, months);
  if (kind === 'mis') return { maturity, maturityAmount: amount, value: amount, payout: (amount * r) / 12, payoutEvery: 'month' };
  if (kind === 'scss') return { maturity, maturityAmount: amount, value: amount, payout: (amount * r) / 4, payoutEvery: 'quarter' };
  return { maturity, maturityAmount: amount, value: amount, payout: amount * (Math.pow(1 + r / 4, 4) - 1), payoutEvery: 'year' };
}

export interface EpfInput {
  balanceEmployee: number; balanceEmployer: number; balanceDate: ISODate;
  monthlyEmployee: number; monthlyEmployer: number; monthlyVpf: number;
  deposits?: { date: ISODate; amount: number; employer: boolean }[];
  withdrawals?: { date: ISODate; amount: number }[];
  asOf: ISODate; until: ISODate; rates: RateHistory;
}
/** EPF: monthly running balance earns interest from the month after each contribution; credited yearly. */
export function epfSchedule(p: EpfInput) {
  let ee = p.balanceEmployee, er = p.balanceEmployer;
  let accEE = 0, accER = 0;
  const rows: YearRow[] = [];
  let row: YearRow = { fy: fyOf(p.balanceDate), opening: ee + er, deposits: 0, interest: 0, withdrawals: 0, closing: ee + er, projected: false };
  let now = { employee: ee, employer: er, accrued: 0 };
  let cur = addMonths(p.balanceDate.slice(0, 7) + '-01', 1);
  const asOfMonth = p.asOf.slice(0, 7);
  row.fy = fyOf(cur);
  while (cur <= p.until) {
    const r = rateOn(p.rates, cur) / 1200, month = cur.slice(0, 7);
    accEE += ee * r; accER += er * r;
    let dE = p.monthlyEmployee + p.monthlyVpf, dR = p.monthlyEmployer;
    for (const d of p.deposits ?? []) if (d.date.slice(0, 7) === month) { if (d.employer) dR += d.amount; else dE += d.amount; }
    const out = (p.withdrawals ?? []).filter((w) => w.date.slice(0, 7) === month).reduce((s, w) => s + w.amount, 0);
    ee += dE; er += dR; row.deposits += dE + dR;
    if (out) { const share = Math.min(1, out / Math.max(1, ee + er)); ee -= ee * share; er -= er * share; row.withdrawals += out; }
    if (month === asOfMonth) now = { employee: ee, employer: er, accrued: accEE + accER };
    const next = addMonths(cur, 1);
    if (fyOf(next) !== fyOf(cur) || next > p.until) {
      row.interest = accEE + accER; ee += accEE; er += accER; accEE = accER = 0;
      row.closing = ee + er; row.projected = fyEnd(fyOf(cur)) > p.asOf; rows.push(row);
      row = { fy: fyOf(next), opening: ee + er, deposits: 0, interest: 0, withdrawals: 0, closing: ee + er, projected: true };
    }
    cur = next;
  }
  return { rows, ...now };
}
/** Employer's 12% is split: 8.33% of capped wages goes to the pension scheme (EPS), the rest to EPF. */
export function epfSplit(basic: number, wageCeiling: number) {
  const employee = Math.round(basic * 0.12);
  const eps = Math.round(Math.min(basic, wageCeiling) * 0.0833);
  return { employee, eps, employerEpf: employee - eps };
}

export interface NpsRules { lump_sum_max: number; premature_lump_sum_max: number; full_withdrawal_below: number; tax_free_share: number }
export function npsExit(corpus: number, rules: NpsRules, premature = false) {
  const share = premature ? rules.premature_lump_sum_max : corpus <= rules.full_withdrawal_below ? 1 : rules.lump_sum_max;
  return { lumpSum: corpus * share, annuity: corpus - corpus * share };
}
