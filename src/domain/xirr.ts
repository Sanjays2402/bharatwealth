import { daysBetween, type ISODate } from './dates';
export interface Flow { date: ISODate; amount: number }
/**
 * Annualised return for irregular cashflows (money in negative, money out positive).
 * Bisection on a sign change: slower than Newton, but it cannot diverge.
 * Returns null when there is no meaningful answer (one-sided flows, or under 30 days of history).
 */
export function xirr(flows: Flow[]): number | null {
  const f = flows.filter((x) => x.amount !== 0).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!f.some((x) => x.amount > 0) || !f.some((x) => x.amount < 0)) return null;
  const t0 = f[0].date;
  if (daysBetween(t0, f[f.length - 1].date) < 30) return null;
  const pts = f.map((x) => [daysBetween(t0, x.date) / 365, x.amount] as const);
  const npv = (r: number) => pts.reduce((s, [t, a]) => s + a / Math.pow(1 + r, t), 0);
  let lo = -0.9999, hi = 1;
  const flo = npv(lo);
  while (npv(hi) * flo > 0) { hi *= 2; if (hi > 1e6) return null; }
  for (let i = 0; i < 200 && hi - lo > 1e-9; i++) {
    const mid = (lo + hi) / 2;
    if (npv(mid) * flo > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
