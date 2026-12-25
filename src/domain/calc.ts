import { addMonths, fyOf, type ISODate } from './dates';
import { npsExit, type NpsRules } from './schemes';

/** Annual return → the monthly rate that compounds to exactly it (not rate ÷ 12, which overstates growth). */
export const monthlyRate = (annual: number) => Math.pow(1 + annual, 1 / 12) - 1;
/** Instalments at the start of each month; `stepUp` raises them once a year. */
export function sipFuture(monthly: number, annual: number, months: number, stepUp = 0): number {
  const m = 1 + monthlyRate(annual); let v = 0, s = monthly;
  for (let i = 0; i < months; i++) { if (i && i % 12 === 0) s *= 1 + stepUp; v = (v + s) * m; }
  return v;
}
export function sipInvested(monthly: number, months: number, stepUp = 0): number { let t = 0, s = monthly; for (let i = 0; i < months; i++) { if (i && i % 12 === 0) s *= 1 + stepUp; t += s; } return t; }
/** Always counted from the first date, so a 31st goes 28 Feb → 31 Mar instead of sticking at the 28th. */
export const sipSchedule = (start: ISODate, n: number): ISODate[] => Array.from({ length: n }, (_, i) => addMonths(start, i));
export const cagr = (from: number, to: number, years: number): number | null => (from > 0 && to >= 0 && years > 0 ? Math.pow(to / from, 1 / years) - 1 : null);
/** Months a corpus lasts, withdrawing at the start of each month. `months` is null if it outlives the horizon. */
export function swpRun(corpus: number, monthly: number, annual: number, horizon: number): { months: number | null; left: number } {
  const m = 1 + monthlyRate(annual); let v = corpus;
  for (let i = 0; i < horizon; i++) { if (v < monthly - 0.005) return { months: i, left: v }; v = (v - monthly) * m; }
  return { months: null, left: v };
}
export function npsProject(balance: number, monthly: number, years: number, annual: number, rules: NpsRules) {
  const n = Math.round(years * 12), corpus = balance * Math.pow(1 + annual, n / 12) + sipFuture(monthly, annual, n);
  return { corpus, contributed: balance + monthly * n, ...npsExit(corpus, rules) };
}
export interface GoalInput { target: number; inflation: number; years: number; have: number; annualReturn: number }
/** `target` is in today's money. */
export function goalPlan(g: GoalInput) {
  const need = g.target * Math.pow(1 + g.inflation, g.years), grown = g.have * Math.pow(1 + g.annualReturn, g.years), n = Math.max(1, Math.round(g.years * 12)), gap = Math.max(0, need - grown);
  return { need, grown, gap, monthly: g.years <= 0 ? gap : gap / sipFuture(1, g.annualReturn, n), progress: need > 0 ? Math.min(1, grown / need) : 1 };
}

export interface LrsRules { usd_limit: number; threshold: number; rates: Record<string, number>; no_threshold: string[] }
export interface Sent { date: ISODate; amount_inr: number; amount_usd: number; purpose: string }
/** Money sent abroad in one financial year: the dollar limit, and tax collected (TCS) once the total passes the threshold. */
export function lrsYear(all: Sent[], fy: number, r: LrsRules) {
  let total = 0, tcs = 0, usd = 0;
  const rows = all.filter((x) => fyOf(x.date) === fy).sort((a, b) => (a.date < b.date ? -1 : 1)).map((x) => {
    const rate = r.rates[x.purpose] ?? r.rates.other; let taxed = x.amount_inr;
    if (!r.no_threshold.includes(x.purpose)) { const before = Math.max(0, r.threshold - total); taxed = Math.max(0, x.amount_inr - before); total += x.amount_inr; }
    const t = taxed * rate; tcs += t; usd += x.amount_usd; return { ...x, tcs: t };
  });
  return { rows, tcs, usd, usdLeft: r.usd_limit - usd, inr: rows.reduce((a, x) => a + x.amount_inr, 0) };
}
