import { formatDate, parseDate } from '../domain/dates';
export interface Scheme { code: string; isin: string | null; isin2: string | null; name: string; amc: string; category: string; nav: number; navDate: string }

/**
 * Reads AMFI's NAVAll.txt by column heading, because the layout has changed before: Plan and Option
 * used to be part of the scheme name and are now separate columns.
 */
export function parseNavAll(text: string): Scheme[] {
  const out: Scheme[] = [];
  let col: Record<string, number> | null = null, category = '', amc = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const f = line.split(';').map((x) => x.trim());
    if (f.length < 5) {
      const m = /\((.*)\)\s*$/.exec(line);
      if (/schemes?\s*\(/i.test(line) && m) category = m[1]; else amc = line;
      continue;
    }
    if (/^scheme code$/i.test(f[0])) {
      const find = (re: RegExp) => f.findIndex((x) => re.test(x));
      col = { isin: find(/^isin div payout/i), isin2: find(/^isin div reinvestment/i), name: find(/^scheme name$/i), plan: find(/^plan$/i), option: find(/^option$/i), nav: find(/net asset value/i), date: find(/^date$/i) };
      if (col.name < 0 || col.nav < 0 || col.date < 0) throw new Error('AMFI changed its NAV file format');
      continue;
    }
    if (!col) continue;
    const nav = Number(f[col.nav]), navDate = parseDate(f[col.date] ?? '');
    if (!/^\d+$/.test(f[0]) || !(nav > 0) || !navDate) continue;
    const isin = (s: string | undefined) => (s && /^IN[A-Z0-9]{10}$/.test(s) ? s : null);
    const name = [f[col.name], col.plan >= 0 ? f[col.plan] : '', col.option >= 0 ? f[col.option] : ''].filter((x) => x && x !== '-').join(' - ');
    out.push({ code: f[0], isin: isin(f[col.isin]), isin2: isin(f[col.isin2]), name, amc, category, nav, navDate });
  }
  if (!out.length) throw new Error('AMFI returned no NAVs');
  return out;
}
/** AMFI's category wording → the category that decides tax treatment and asset class. */
export function mapCategory(amfi: string, name = ''): string {
  const c = amfi.toLowerCase(), n = name.toLowerCase();
  if (/gold/.test(n) && /fof|fund of fund|gold fund|gold savings/.test(n)) return 'gold_fof';
  if (/silver/.test(n) && /fof|fund of fund/.test(n)) return 'silver_fof';
  if (/overseas/.test(c)) return 'international_fof';
  if (/elss/.test(c)) return 'elss';
  if (/arbitrage/.test(c)) return 'arbitrage';
  if (/liquid|overnight|money market/.test(c)) return 'liquid';
  if (/conservative/.test(c)) return 'hybrid_conservative';
  if (/balanced hybrid|multi asset/.test(c)) return 'hybrid_balanced';
  if (/hybrid|equity savings|advantage/.test(c)) return 'hybrid_equity';
  if (/debt|income|gilt|bond|duration|term fund/.test(c)) return 'debt';
  if (/index/.test(c)) return 'index';
  if (/large\s*&\s*mid/.test(c)) return 'large_mid';
  if (/large cap/.test(c)) return 'large';
  if (/mid cap/.test(c)) return 'mid';
  if (/small cap/.test(c)) return 'small';
  if (/multi cap/.test(c)) return 'multi';
  if (/flexi/.test(c)) return 'flexi';
  return 'thematic';
}
export const isDirectPlan = (name: string) => /\bdirect\b/i.test(name);
/** 2026-12-23 → 23-Dec-2026, as AMFI's history page wants it. */
export const amfiDate = (d: string) => formatDate(d).split(' ').map((x, i) => (i === 0 ? x.padStart(2, '0') : x)).join('-');
