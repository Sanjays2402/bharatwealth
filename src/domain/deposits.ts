import { addMonths, daysBetween, fyEnd, fyStart, monthsBetween, addDays, type ISODate } from './dates';

export interface FD { principal: number; ratePct: number; start: ISODate; maturity: ISODate; payout: 'cumulative' | 'monthly' | 'quarterly' | 'yearly' }

/** Compounds full quarters, then simple interest for leftover days: the usual Indian bank convention. */
export function compoundTo(principal: number, ratePct: number, start: ISODate, on: ISODate, perYear = 4): number {
  if (on <= start) return principal;
  const r = ratePct / 100, step = 12 / perYear;
  const n = Math.floor(monthsBetween(start, on) / step);
  const rem = daysBetween(addMonths(start, n * step), on);
  return principal * Math.pow(1 + r / perYear, n) * (1 + (r * rem) / 365);
}
export const fdValue = (fd: FD, on: ISODate): number =>
  fd.payout === 'cumulative' ? compoundTo(fd.principal, fd.ratePct, fd.start, on < fd.maturity ? on : fd.maturity) : fd.principal;
export const fdMaturityAmount = (fd: FD): number => fdValue(fd, fd.maturity);
/** Interest per payout for non-cumulative deposits. Monthly payouts are discounted, as banks do. */
export function fdPayout(fd: FD): number {
  const r = fd.ratePct / 100;
  if (fd.payout === 'monthly') return (fd.principal * r) / 12 / (1 + r / 12);
  if (fd.payout === 'quarterly') return (fd.principal * r) / 4;
  if (fd.payout === 'yearly') return fd.principal * (Math.pow(1 + r / 4, 4) - 1);
  return 0;
}
/** Interest accrued within one financial year: the figure TDS is tested against. */
export function fdInterestInFY(fd: FD, fy: number): number {
  const from = fd.start > fyStart(fy) ? fd.start : fyStart(fy);
  const endEx = addDays(fyEnd(fy), 1);
  const to = fd.maturity < endEx ? fd.maturity : endEx;
  if (to <= from) return 0;
  if (fd.payout !== 'cumulative') return (fd.principal * fd.ratePct * daysBetween(from, to)) / 36500;
  return fdValue(fd, to) - fdValue(fd, from);
}

export type AccountType = 'resident' | 'nro' | 'nre' | 'fcnr';
export interface TdsRules { bank: number; bank_senior: number; nbfc: number; rate: number; rate_no_pan: number; nro_rate: number }
/** Interest is added up per institution first, because that is how the threshold applies. */
export function tdsEstimate(interest: number, o: { account: AccountType; senior: boolean; nbfc: boolean; hasPan: boolean }, rules: TdsRules) {
  if (o.account === 'nre' || o.account === 'fcnr') return { tds: 0, threshold: null, reason: 'exempt' as const };
  if (o.account === 'nro') return { tds: interest * rules.nro_rate, threshold: 0, reason: 'nro' as const };
  const threshold = o.nbfc ? rules.nbfc : o.senior ? rules.bank_senior : rules.bank;
  if (interest <= threshold) return { tds: 0, threshold, reason: 'below' as const };
  return { tds: interest * (o.hasPan ? rules.rate : rules.rate_no_pan), threshold, reason: 'above' as const };
}

/** Recurring deposit: each instalment compounds quarterly for the months it stays invested. */
export function rdValue(monthly: number, ratePct: number, start: ISODate, months: number, on: ISODate) {
  const maturity = addMonths(start, months);
  const end = on < maturity ? on : maturity;
  let invested = 0, value = 0;
  for (let i = 0; i < months; i++) {
    const d = addMonths(start, i);
    if (d > end || (d === end && end === maturity)) break;
    const left = monthsBetween(d, end) + (end === maturity ? 0 : daysBetween(addMonths(d, monthsBetween(d, end)), end) / 30.4375);
    invested += monthly;
    value += monthly * Math.pow(1 + ratePct / 400, left / 3);
  }
  return { invested, value, maturity };
}
export const rdMaturityAmount = (monthly: number, ratePct: number, start: ISODate, months: number) =>
  rdValue(monthly, ratePct, start, months, addMonths(start, months)).value;
