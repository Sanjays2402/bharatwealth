import { addDays, todayIST } from '../domain/dates';
import { isTradingDay, lastSessionDate, marketState } from '../domain/market';
import { CURRENCIES } from '../domain/money';
import type { Holding, Quote } from '../domain/types';
import type { FeedStatus, Repo } from '../db/repo';
import { amfiDate, parseNavAll } from './amfi';
import { HttpError, type HttpGet } from './http';
import { latestFileDay, officialCloses } from './official';
import { crypto, EXCHANGE_PROVIDERS, fxDaily, fxHeadline, HEADLINE_FX, INDICES, metal, npsNav, type ExchangeProvider } from './providers';

export const FEEDS = ['nav', 'official', 'exchange', 'indices', 'fx', 'fx_daily', 'metals', 'crypto', 'nps', 'history'] as const;
export type Feed = (typeof FEEDS)[number];
const MIN = 60_000, HOUR = 60 * MIN;
/** Even a person clicking Refresh repeatedly cannot go faster than this. */
export const MANUAL_FLOOR = 30_000;

/** How long downloaded data is good for before the scheduler asks again. */
export function ttl(feed: Feed, now: number): number {
  const open = marketState(now).open;
  switch (feed) {
    case 'nav': return 4 * HOUR;
    case 'official': return 6 * HOUR;
    case 'exchange': return open ? 5 * MIN : 6 * HOUR;
    case 'indices': return open ? 2 * MIN : 6 * HOUR;
    case 'fx': return HOUR;
    case 'fx_daily': return 12 * HOUR;
    case 'metals': return 15 * MIN;
    case 'crypto': return 5 * MIN;
    case 'nps': return 8 * HOUR;
    case 'history': return 24 * HOUR;
  }
}
export function isDue(feed: Feed, st: FeedStatus | undefined, now: number, manual = false): boolean {
  if (!st) return true;
  if (st.retry_at > now) return false;
  if (now - st.last_attempt < MANUAL_FLOOR) return false;
  if (manual || !st.last_success) return true;
  // The evening files are worth fetching as soon as they exist.
  if (feed === 'official' && st.last_success < Date.parse(latestFileDay(now) + 'T18:30:00+05:30')) return true;
  // After the close, fetch once more so the final price replaces the last intraday one.
  if ((feed === 'exchange' || feed === 'indices') && !marketState(now).open) {
    const settled = Date.parse(lastSessionDate(now) + 'T15:50:00+05:30');
    if (now >= settled && st.last_success < settled) return true;
  }
  return now - st.last_success >= ttl(feed, now);
}
export const backoff = (failures: number) => Math.min(HOUR, MIN * 2 ** Math.min(failures - 1, 6));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export interface ServiceDeps { repo: Repo; get: HttpGet; onChange(): void; provider(): ExchangeProvider; now?: () => number; pause?: (ms: number) => Promise<unknown> }

export class LiveService {
  status = new Map<Feed, FeedStatus>();
  running = new Set<Feed>();
  coins: { id: string; symbol: string; name: string }[] = [];
  constructor(private d: ServiceDeps) {}
  private now = () => (this.d.now ?? Date.now)();
  private pause = (ms: number) => (this.d.pause ?? sleep)(ms);
  async load() { for (const s of await this.d.repo.feedStatus()) this.status.set(s.feed as Feed, s); }

  /** Refreshes whatever is due. Feeds fail on their own: one being down never blocks the rest. */
  async refresh(holdings: Holding[], o: { manual?: boolean; feeds?: readonly Feed[] } = {}): Promise<void> {
    await Promise.all((o.feeds ?? FEEDS).filter((f) => !this.running.has(f) && isDue(f, this.status.get(f), this.now(), o.manual)).map((f) => this.run(f, holdings)));
  }
  private tried = new Map<string, number>();
  /** Prices anything newly added straight away instead of waiting for the feed's next turn. Unknown symbols are retried every 10 minutes. */
  async fetchMissing(hs: Holding[]): Promise<boolean> {
    const now = this.now(), have = await this.d.repo.quotes(), p = this.d.provider(), jobs: [string, Feed, () => Promise<Quote[]>][] = [];
    for (const h of hs) {
      if (p.id !== 'official' && ['stock', 'etf', 'reit', 'invit'].includes(h.kind) && h.symbol) { const s = h.symbol; jobs.push([`ex:${s}`, 'exchange', async () => [{ key: `ex:${s}`, ...(await p.quote(s, this.d.get, now)) }]]); }
      else if (h.kind === 'crypto' && h.symbol) { const s = h.symbol; jobs.push([`crypto:${s}`, 'crypto', async () => (await crypto([s], this.d.get, now)).quotes]); }
      else if (h.kind === 'nps') for (const c of ['e', 'c', 'g', 'a']) { const s = String(h.details[`${c}_code`] ?? ''); if (s) jobs.push([`nps:${s}`, 'nps', async () => [await npsNav(s, this.d.get, now)]]); }
    }
    const due = jobs.filter(([k, f], i) => !have.has(k) && jobs.findIndex((j) => j[0] === k) === i && !this.running.has(f) && (this.status.get(f)?.retry_at ?? 0) <= now && now - (this.tried.get(k) ?? 0) >= 600_000);
    let got = false;
    for (const [i, [k, , run]] of due.entries()) { this.tried.set(k, now); if (i) await this.pause(p.gapMs); try { await this.d.repo.saveQuotes(await run()); got = true; } catch (e) { if (e instanceof HttpError && e.status === 429) break; } }
    // Whatever the first source could not price may be in the exchanges' own file.
    const after = await this.d.repo.quotes(), left = hs.filter((h) => ['stock', 'etf', 'reit', 'invit', 'sgb'].includes(h.kind) && h.symbol && !after.has(`ex:${h.symbol}`)).map((h) => h.symbol!);
    if (left.length && !this.running.has('official') && now - (this.tried.get('official') ?? 0) >= 600_000) { this.tried.set('official', now); try { await this.d.repo.saveQuotes(await officialCloses(left, this.d.get, now, () => this.pause(500))); got = true; } catch { /* the regular turn will report it */ } }
    return got;
  }
  private async run(feed: Feed, holdings: Holding[]) {
    this.running.add(feed); this.d.onChange();
    const at = this.now(), prev = this.status.get(feed);
    let st: FeedStatus;
    try {
      const failed = await this.fetch(feed, holdings, at);
      st = { feed, last_attempt: at, last_success: at, failures: 0, retry_at: 0, error: failed.length ? `No price for ${failed.join(', ')}` : null };
    } catch (e) {
      const failures = (prev?.failures ?? 0) + 1;
      const wait = Math.max(backoff(failures), e instanceof HttpError ? e.retryAfterMs ?? 0 : 0);
      st = { feed, last_attempt: at, last_success: prev?.last_success ?? null, failures, retry_at: at + wait, error: e instanceof Error ? e.message : String(e) };
    }
    this.status.set(feed, st); this.running.delete(feed);
    await this.d.repo.saveFeedStatus(st);
    this.d.onChange();
  }
  /** One at a time with a pause between. Succeeds if anything came back; returns the names that did not. */
  private async each(items: string[], gap: number, f: (x: string) => Promise<Quote>): Promise<string[]> {
    const failed: string[] = [], got: Quote[] = [];
    let last: unknown;
    for (const [i, x] of items.entries()) {
      if (i) await this.pause(gap);
      try { got.push(await f(x)); } catch (e) { last = e; failed.push(x); if (e instanceof HttpError && e.status === 429) { failed.push(...items.slice(i + 1)); break; } }
    }
    await this.d.repo.saveQuotes(got);
    if (items.length && !got.length) throw last;
    return failed;
  }
  private async fetch(feed: Feed, hs: Holding[], now: number): Promise<string[]> {
    const { repo, get } = this.d, p = this.d.provider();
    const symbols = (...kinds: string[]) => [...new Set(hs.filter((h) => kinds.includes(h.kind) && h.symbol).map((h) => h.symbol!))];
    switch (feed) {
      case 'nav': {
        const schemes = parseNavAll(await get('https://portal.amfiindia.com/spages/NAVAll.txt'));
        await repo.saveSchemes(schemes, now);
        const held = new Set(symbols('mf')), stored = await repo.quotes(), need = schemes.filter((s) => held.has(s.code) && stored.get(`mf:${s.code}`)?.prev_close == null);
        // Fetch AMFI's whole file for the day before, so nobody learns which funds are held.
        if (need.length) {
          let day = need.reduce((a, s) => (s.navDate > a ? s.navDate : a), '');
          for (let tries = 0; tries < 3; tries++) {
            do day = addDays(day, -1); while (!isTradingDay(day));
            await this.pause(500);
            try {
              const old = new Map(parseNavAll(await get(`https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx?frmdt=${amfiDate(day)}`)).map((s) => [s.code, s]));
              for (const s of need) { const o = old.get(s.code); if (o && o.navDate < s.navDate) await repo.setPrevNav(s.code, s.navDate, o.nav); }
              break;
            } catch { /* a holiday has no file; try the day before. If all fail, the day change appears tomorrow. */ }
          }
        }
        return [];
      }
      case 'official': await repo.saveQuotes(await officialCloses(symbols('stock', 'etf', 'reit', 'invit', 'sgb'), get, now, () => this.pause(500))); return [];
      case 'exchange': if (p.id === 'official') return []; return this.each(symbols('stock', 'etf', 'reit', 'invit'), p.gapMs, async (s) => ({ key: `ex:${s}`, ...(await p.quote(s, get, now)) }));
      case 'indices': if (p.id === 'official') return []; return this.each(INDICES.map((i) => i.symbol), p.gapMs, async (s) => ({ key: `idx:${s}`, ...(await p.quote(s, get, now)) }));
      case 'fx': return this.each(HEADLINE_FX, 200, (c) => fxHeadline(c, get, now));
      case 'fx_daily': await repo.saveQuotes(await fxDaily(CURRENCIES.map((c) => c.code).filter((c) => c !== 'INR'), get, now)); return [];
      case 'metals': return this.each(['XAU', 'XAG'], 200, (s) => metal(s as 'XAU', get, now));
      case 'crypto': { const r = await crypto(symbols('crypto'), get, now); this.coins = r.coins; await repo.saveQuotes(r.quotes); await repo.setSetting('coins', r.coins); return []; }
      case 'nps': return this.each([...new Set(hs.filter((h) => h.kind === 'nps').flatMap((h) => ['e', 'c', 'g', 'a'].map((c) => String(h.details[`${c}_code`] ?? '')).filter(Boolean)))], 200, (c) => npsNav(c, get, now));
      case 'history': {
        if (!p.history) return [];
        const h = (await p.history('^NSEI', get)).filter((x) => x.date <= todayIST(now));
        if (h.length < 100) throw new Error('Index history was empty');
        await repo.saveIndexHistory('^NSEI', h); return [];
      }
    }
  }
}
export { EXCHANGE_PROVIDERS };
