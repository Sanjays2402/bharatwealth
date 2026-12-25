import type { Quote } from '../domain/types';
import { addDays, parseDate, todayIST } from '../domain/dates';
import { isTradingDay } from '../domain/market';
import { HttpError, type HttpGet } from './http';

/** End-of-day files the exchanges publish themselves. One file covers every security, so asking for it reveals nothing about you. */
const NSE = 'https://nsearchives.nseindia.com';
const dmy = (d: string) => d.slice(8) + d.slice(5, 7) + d.slice(0, 4);
const closeAt = (d: string) => Date.parse(d + 'T15:30:00+05:30');
export const isOfficial = (source: string) => source === 'NSE' || source === 'BSE';
/** NSE marks REITs, InvITs and some shares with a series that Yahoo adds to the symbol: EMBASSY-RR.NS. */
export const bareSymbol = (s: string) => s.replace(/\.(NS|BO)$/, '').replace(/-(RR|IV|BE|BZ|SM|ST|GB)$/, '');
export interface Close { symbol: string; series: string; close: number; prev: number | null; date: string }
const ORDER = ['EQ', 'BE', 'BZ', 'SM', 'ST', 'RR', 'IV', 'GB', 'E1'];
function table(text: string, need: string[]) {
  const [head, ...rows] = text.split(/\r?\n/).filter(Boolean).map((l) => l.split(',').map((c) => c.trim())), at = need.map((n) => head.findIndex((h) => h.toLowerCase() === n.toLowerCase()));
  if (at.some((i) => i < 0)) throw new Error('The exchange changed its price file format');
  return rows.map((r) => at.map((i) => r[i] ?? ''));
}
const best = (rows: Close[]) => { const m = new Map<string, Close>(); for (const r of rows) { const o = m.get(r.symbol); if (!o || ORDER.indexOf(r.series) < ORDER.indexOf(o.series)) m.set(r.symbol, r); } return m; };
export const parseNSE = (t: string): Map<string, Close> => best(table(t, ['SYMBOL', 'SERIES', 'DATE1', 'CLOSE_PRICE', 'PREV_CLOSE']).flatMap(([symbol, series, d, c, p]) => { const date = parseDate(d); return ORDER.includes(series) && Number(c) > 0 && date ? [{ symbol, series, close: Number(c), prev: Number(p) || null, date }] : []; }));
/** BSE lists shares by name and by number; both work as symbols. */
export function parseBSE(t: string): Map<string, Close> {
  const m = new Map<string, Close>();
  for (const [date, id, symbol, series, c, p] of table(t, ['TradDt', 'FinInstrmId', 'TckrSymb', 'SctySrs', 'ClsPric', 'PrvsClsgPric'])) if (Number(c) > 0) { const x = { symbol, series, close: Number(c), prev: Number(p) || null, date }; m.set(symbol, x); m.set(id, x); }
  return m;
}
const INDEX: Record<string, string> = { 'nifty 50': '^NSEI', 'nifty bank': '^NSEBANK', 'nifty midcap 50': '^NSEMDCP50', 'nifty smallcap 100': '^CNXSC' };
export const parseIndices = (t: string) => table(t, ['Index Name', 'Index Date', 'Closing Index Value', 'Points Change']).flatMap(([n, d, c, ch]) => { const key = INDEX[n.toLowerCase()], date = parseDate(d); return key && date && Number(c) > 0 ? [{ symbol: key, close: Number(c), prev: Number(c) - Number(ch), date }] : []; });

/** The latest day whose files should exist: they appear in the evening. */
export function latestFileDay(now: number): string { const t = todayIST(now); let d = isTradingDay(t) && now >= Date.parse(t + 'T18:30:00+05:30') ? t : addDays(t, -1); while (!isTradingDay(d)) d = addDays(d, -1); return d; }
export async function officialCloses(held: string[], get: HttpGet, now: number, pause: () => Promise<unknown>): Promise<Quote[]> {
  let day = latestFileDay(now), nse = '';
  for (let i = 0; ; i++) {
    try { nse = await get(`${NSE}/products/content/sec_bhavdata_full_${dmy(day)}.csv`); break; }
    // A holiday this app does not know about simply has no file.
    catch (e) { if (i >= 2 || !(e instanceof HttpError) || e.status !== 404) throw e; do day = addDays(day, -1); while (!isTradingDay(day)); await pause(); }
  }
  const q = (key: string, c: { close: number; prev: number | null; date: string }, source: string, name: string | null = null): Quote => ({ key, price: c.close, currency: 'INR', prev_close: c.prev, high52: null, low52: null, as_of: closeAt(c.date), fetched_at: now, source, name, manual: 0 });
  const all = parseNSE(nse), out: Quote[] = [];
  if (all.size < 500) throw new Error('The NSE price file looks incomplete');
  for (const s of new Set(held)) if (s.endsWith('.NS')) { const c = all.get(bareSymbol(s)); if (c) out.push(q(`ex:${s}`, c, 'NSE')); }
  // Every gold bond is kept, so they can be offered in a list.
  for (const c of all.values()) if (c.series === 'GB') out.push(q(`ex:${c.symbol}.NS`, c, 'NSE', c.symbol));
  await pause();
  for (const i of parseIndices(await get(`${NSE}/content/indices/ind_close_all_${dmy(day)}.csv`).catch(() => 'Index Name,Index Date,Closing Index Value,Points Change'))) out.push(q(`idx:${i.symbol}`, i, 'NSE'));
  if (held.some((s) => s.endsWith('.BO'))) { await pause(); const bse = parseBSE(await get(`https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_${day.replaceAll('-', '')}_F_0000.CSV`)); for (const s of new Set(held)) if (s.endsWith('.BO')) { const c = bse.get(bareSymbol(s)); if (c) out.push(q(`ex:${s}`, c, 'BSE')); } }
  return out;
}
