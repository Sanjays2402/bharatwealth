import { addDays, formatDate, type ISODate } from './dates';
import ratesJson from '../data/rates.json';
export interface Review { id: string; name: string; why: string; url: string }
export interface RateUpdate { rates: Record<string, number>; from: ISODate; valid_to: ISODate; checked: ISODate }
const shipped = JSON.stringify(ratesJson.small_savings), history = JSON.stringify(ratesJson.history);
/** Applies government rates the person has typed in. A newer app release replaces them automatically. */
export function applyRateUpdate(u: RateUpdate | null | undefined, r = ratesJson): void {
  Object.assign(r.small_savings, JSON.parse(shipped)); Object.assign(r.history, JSON.parse(history));
  if (!u || u.valid_to <= r.small_savings.valid_to) return;
  for (const s of r.small_savings.schemes) if (u.rates[s.id] > 0) s.rate = u.rates[s.id];
  Object.assign(r.small_savings, { valid_to: u.valid_to, period: `until ${formatDate(u.valid_to)}`, last_verified: u.checked, source: 'Entered by you' });
  for (const k of ['ppf', 'ssy'] as const) if (u.rates[k] > 0) r.history[k].push({ from: u.from, rate: u.rates[k] });
}
/** When each group of shipped rates stops being safe to rely on without a check. */
export function ratesReview(today: ISODate, r = ratesJson): Review[] {
  const out: Review[] = [], add = (id: string, name: string, expired: boolean, why: string, url: string) => { if (expired) out.push({ id, name, why, url }); };
  add('small_savings', 'Small savings rates', today > r.small_savings.valid_to, 'The government reviews these every quarter, and the shipped quarter has ended.', 'https://www.nsiindia.gov.in/');
  add('policy', 'RBI policy rates', today > addDays(r.policy.last_verified, 75), 'RBI meets about every two months.', 'https://www.rbi.org.in/');
  add('fd', 'Bank FD rates', today > addDays(r.fd.last_verified, 60), 'Banks change these often.', r.fd.url);
  add('tax', 'Tax rules', today >= '2027-04-01', 'These are the rules for April 2026 to March 2027.', 'https://www.incometax.gov.in/');
  add('epf', 'EPF rate', today >= '2027-04-01', 'The rate for the year that has just ended is usually announced by now.', 'https://www.epfindia.gov.in/');
  add('metals', 'Gold import duty', today > addDays(r.metals.last_verified, 120), 'Duty can change in a budget or by notification.', r.metals.url);
  return out;
}
