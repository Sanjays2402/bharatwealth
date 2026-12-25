import type { Quote } from '../domain/types';
import type { HttpGet } from './http';
import { fromUTC, parseDate } from '../domain/dates';

/** Implement this to add another stock-price source (a broker API, for instance) and add it to EXCHANGE_PROVIDERS. */
export interface ExchangeProvider {
  id: string; label: string;
  /** Shown in Settings so people know exactly what they are getting. */
  disclosure: string;
  /** Pause between requests. */
  gapMs: number;
  quote(symbol: string, get: HttpGet, now: number): Promise<Omit<Quote, 'key'>>;
  search?(q: string, get: HttpGet): Promise<SymbolHit[]>;
  history?(symbol: string, get: HttpGet): Promise<{ date: string; close: number }[]>;
}
export interface SymbolHit { symbol: string; name: string; exchange: 'NSE' | 'BSE' }
const q = (price: number, currency: string, as_of: number, now: number, source: string, x: Partial<Quote> = {}): Omit<Quote, 'key'> => ({ price, currency, prev_close: null, high52: null, low52: null, as_of, fetched_at: now, source, name: null, manual: 0, ...x });
const need = (x: unknown, what: string): number => { const n = Number(x); if (!(n > 0)) throw new Error(`No ${what} in the response`); return n; };

const YF = 'https://query1.finance.yahoo.com';
interface YahooMeta { regularMarketPrice: number; regularMarketTime: number; currency: string; chartPreviousClose?: number; fiftyTwoWeekHigh?: number; fiftyTwoWeekLow?: number; longName?: string }
export const yahoo: ExchangeProvider = {
  id: 'yahoo', label: 'Yahoo Finance (delayed)',
  disclosure: 'Unofficial public feed for NSE and BSE, delayed by up to 15 minutes. If it ever stops, official closing prices from the exchanges take over by themselves.',
  gapMs: 300,
  async quote(symbol, get, now) {
    const j = JSON.parse(await get(`${YF}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`));
    const m: YahooMeta | undefined = j.chart?.result?.[0]?.meta;
    if (!m) throw new Error(`${symbol} not found`);
    const price = need(m.regularMarketPrice, 'price'), hi = m.fiftyTwoWeekHigh ?? 0, lo = m.fiftyTwoWeekLow ?? 0;
    // Yahoo sometimes sends a 52-week range built from a few days of data; a range that narrow is not real.
    const ok = hi >= price * 0.999 && lo <= price * 1.001 && lo > 0 && hi / lo > 1.03;
    return q(price, m.currency, need(m.regularMarketTime, 'time') * 1000, now, 'Yahoo Finance', { prev_close: m.chartPreviousClose ?? null, high52: ok ? hi : null, low52: ok ? lo : null, name: m.longName ?? null });
  },
  async search(text, get) {
    const j = JSON.parse(await get(`${YF}/v1/finance/search?q=${encodeURIComponent(text)}&quotesCount=12&newsCount=0`));
    return (j.quotes ?? []).filter((x: { symbol?: string }) => /\.(NS|BO)$/.test(x.symbol ?? '')).map((x: { symbol: string; longname?: string; shortname?: string }) => ({ symbol: x.symbol, name: x.longname ?? x.shortname ?? x.symbol, exchange: x.symbol.endsWith('.NS') ? 'NSE' : 'BSE' }));
  },
  async history(symbol, get) {
    const r = JSON.parse(await get(`${YF}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=10y`)).chart?.result?.[0];
    const c: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
    return (r?.timestamp ?? []).flatMap((t: number, i: number) => (c[i] ? [{ date: fromUTC(t * 1000 + 5.5 * 3_600_000), close: c[i] }] : []));
  },
};
/** For anyone who would rather not depend on Yahoo at all: closing prices only, straight from the exchanges. */
export const officialOnly: ExchangeProvider = { id: 'official', label: 'NSE and BSE closing prices only', disclosure: 'Official end-of-day files from the exchanges, published each evening. No prices during the day, and no search by company name.', gapMs: 0, quote: async (s) => { throw new Error(`${s} is priced from the evening file`); } };
export const EXCHANGE_PROVIDERS: ExchangeProvider[] = [yahoo, officialOnly];

export const INDICES = [
  { symbol: '^NSEI', name: 'NIFTY 50' }, { symbol: '^BSESN', name: 'SENSEX' }, { symbol: '^NSEBANK', name: 'NIFTY Bank' },
  { symbol: '^NSEMDCP50', name: 'NIFTY Midcap 50' }, { symbol: '^CNXSC', name: 'NIFTY Smallcap 100' },
] as const;
export const HEADLINE_FX = ['USD', 'AED', 'SGD', 'GBP', 'EUR', 'AUD', 'CAD', 'JPY'];

export async function fxHeadline(code: string, get: HttpGet, now: number): Promise<Quote> { return { key: `fx:${code}`, ...(await yahoo.quote(`${code}INR=X`, get, now)), high52: null, low52: null, name: null }; }
/** Daily reference rates for every currency, used wherever there is no hourly rate. */
export async function fxDaily(codes: string[], get: HttpGet, now: number): Promise<Quote[]> {
  const j = JSON.parse(await get('https://open.er-api.com/v6/latest/USD'));
  const inr = need(j.rates?.INR, 'INR rate'), asOf = need(j.time_last_update_unix, 'time') * 1000;
  return codes.flatMap((c) => (j.rates[c] > 0 ? [{ key: `fx:${c}`, ...q(inr / j.rates[c], 'INR', asOf, now, 'ExchangeRate-API') }] : []));
}
export async function metal(sym: 'XAU' | 'XAG', get: HttpGet, now: number): Promise<Quote> {
  const j = JSON.parse(await get(`https://api.gold-api.com/price/${sym}`));
  return { key: `metal:${sym}`, ...q(need(j.price, 'price'), 'USD', need(Date.parse(j.updatedAt), 'time'), now, 'Gold-API') };
}
export interface CoinRow { id: string; symbol: string; name: string; current_price: number; price_change_24h: number | null; last_updated: string }
/** Top coins by value plus any others you hold, in rupees and in dollars. */
export async function crypto(held: string[], get: HttpGet, now: number): Promise<{ quotes: Quote[]; coins: { id: string; symbol: string; name: string }[] }> {
  const quotes: Quote[] = [], coins = new Map<string, { id: string; symbol: string; name: string }>();
  for (const cur of ['inr', 'usd'] as const) {
    const url = (extra: string) => `https://api.coingecko.com/api/v3/coins/markets?vs_currency=${cur}&price_change_percentage=24h${extra}`;
    const rows: CoinRow[] = JSON.parse(await get(url('&per_page=50&page=1')));
    const missing = held.filter((h) => !rows.some((r) => r.id === h));
    if (missing.length) rows.push(...(JSON.parse(await get(url(`&ids=${missing.map(encodeURIComponent).join(',')}`))) as CoinRow[]));
    for (const r of rows) {
      if (!(r.current_price > 0)) continue;
      coins.set(r.id, { id: r.id, symbol: r.symbol.toUpperCase(), name: r.name });
      quotes.push({ key: `${cur === 'inr' ? 'crypto' : 'crypto_usd'}:${r.id}`, ...q(r.current_price, cur.toUpperCase(), Date.parse(r.last_updated), now, 'CoinGecko', { prev_close: r.price_change_24h == null ? null : r.current_price - r.price_change_24h, name: r.name }) });
    }
  }
  return { quotes, coins: [...coins.values()] };
}
export async function npsNav(code: string, get: HttpGet, now: number): Promise<Quote> {
  const j = JSON.parse(await get(`https://npsnav.in/api/detailed/${encodeURIComponent(code)}`));
  const d = parseDate(j['Last Updated'] ?? '');
  if (!d) throw new Error('No NAV date');
  return { key: `nps:${code}`, ...q(need(j.NAV, 'NAV'), 'INR', Date.parse(d + 'T00:00:00+05:30'), now, 'npsnav.in', { name: j['Scheme Name'] }) };
}
export const npsSchemes = async (get: HttpGet): Promise<{ code: string; name: string }[]> => JSON.parse(await get('https://npsnav.in/api/schemes')).data.map(([code, name]: [string, string]) => ({ code, name }));
