import { describe, expect, it, vi } from 'vitest';
import { decrypt, dump, encrypt, restore } from '../src/backup/crypto';
import { migrate } from '../src/db/database';
import { mapCategory, parseNavAll } from '../src/live/amfi';
import { HttpError } from '../src/live/http';
import { yahoo } from '../src/live/providers';
import { backoff, isDue, LiveService } from '../src/live/service';
import type { Quote } from '../src/domain/types';
import { memoryRepo, mk, person } from './helpers';

const NAV8 = `Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date
 
Open Ended Schemes(Equity Schemes - Flexi Cap Fund)
 
PPFAS Mutual Fund
 
122639;INF879O01027;-;Parag Parikh Flexi Cap Fund;Direct Plan;Growth;95.6431;24-Dec-2026
122640;INF879O01019;-;Parag Parikh Flexi Cap Fund;Regular Plan;Growth;N.A.;24-Dec-2026
`;
const NAV6 = `Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date

Open Ended Schemes(Equity Scheme - ELSS)

Axis Mutual Fund

120503;INF846K01EW2;-;Axis ELSS Tax Saver Fund - Direct Plan - Growth;101.5;03-Jan-2024
`;
const q = (key: string, price: number, as_of: number, o: Partial<Quote> = {}): Quote => ({ key, price, currency: 'INR', prev_close: null, high52: null, low52: null, as_of, fetched_at: as_of, source: 't', name: null, manual: 0, ...o });
const DAY = 86_400_000;

describe('AMFI file', () => {
  it('reads the current 8-column layout', () => { expect(parseNavAll(NAV8)).toEqual([{ code: '122639', isin: 'INF879O01027', isin2: null, name: 'Parag Parikh Flexi Cap Fund - Direct Plan - Growth', amc: 'PPFAS Mutual Fund', category: 'Equity Schemes - Flexi Cap Fund', nav: 95.6431, navDate: '2026-12-24' }]); });
  it('still reads the older 6-column layout', () => { expect(parseNavAll(NAV6)[0]).toMatchObject({ code: '120503', nav: 101.5, navDate: '2024-01-03' }); });
  it('refuses an error page', () => { expect(() => parseNavAll('<html>Service unavailable</html>')).toThrow(); });
  it('maps categories that change the tax', () => {
    expect(mapCategory('Hybrid Schemes - Arbitrage Fund')).toBe('arbitrage'); expect(mapCategory('Equity Schemes - Large & Mid Cap Fund')).toBe('large_mid'); expect(mapCategory('Equity Schemes - ELSS- Tax Saver Fund')).toBe('elss');
    expect(mapCategory('Income/Debt Oriented Schemes - Corporate Bond Fund')).toBe('debt'); expect(mapCategory('Hybrid Schemes - Conservative Hybrid Fund')).toBe('hybrid_conservative'); expect(mapCategory('Other Scheme - FoF Domestic', 'HDFC Gold ETF Fund of Fund')).toBe('gold_fof');
    expect(mapCategory('Equity Schemes - Small Cap Fund')).toBe('small'); expect(mapCategory('Hybrid Schemes - Aggressive Hybrid Fund')).toBe('hybrid_equity');
  });
});

describe('database', () => {
  it('migrates once and refuses data from a newer app', async () => {
    const r = await memoryRepo(); await migrate(r.db); await r.db.batch([{ sql: 'PRAGMA user_version = 99' }]);
    await expect(migrate(r.db)).rejects.toThrow(/newer version/);
  });
  it('rolls back a failed batch completely', async () => {
    const r = await memoryRepo(); await r.saveProfile(person);
    await expect(r.db.batch([{ sql: 'DELETE FROM profiles' }, { sql: 'INSERT INTO nope VALUES (1)' }])).rejects.toThrow();
    expect(await r.profiles()).toHaveLength(1);
  });
  it('deleting a holding deletes its transactions', async () => {
    const r = await memoryRepo(); await r.saveProfile(person);
    await r.saveHolding(mk('h', 'stock', 'X.NS'), [{ id: 't', holding_id: 'h', type: 'buy', date: '2025-01-01', units: 1, price: 1, amount: 1, fees: 0, note: null }]);
    await r.remove('holdings', 'h'); expect(await r.transactions()).toEqual([]);
  });
  it('never lets an older quote replace a newer one, and remembers the previous day', async () => {
    const r = await memoryRepo(), t = Date.parse('2026-12-23T10:00:00Z');
    await r.saveQuotes([q('a', 100, t)]); await r.saveQuotes([q('a', 90, t - DAY)]); expect((await r.quotes()).get('a')!.price).toBe(100);
    await r.saveQuotes([q('a', 110, t + DAY)]); expect((await r.quotes()).get('a')).toMatchObject({ price: 110, prev_close: 100 });
    await r.saveQuotes([q('a', 112, t + DAY + 1000)]); expect((await r.quotes()).get('a')!.prev_close).toBe(100);
    await r.saveQuotes([q('a', 200, t + 20 * DAY)]); expect((await r.quotes()).get('a')!.prev_close).toBeNull();
  });
  it('searches funds by words in any order and treats % literally', async () => {
    const r = await memoryRepo(); await r.saveSchemes(parseNavAll(NAV8), 1);
    expect(await r.searchSchemes('growth parag', '2026-12-01')).toHaveLength(1); expect(await r.searchSchemes('%', '2026-12-01')).toHaveLength(0); expect(await r.searchSchemes('parag', '2027-01-01')).toHaveLength(0);
  });
  it('keeps the previous NAV when a new one arrives', async () => {
    const r = await memoryRepo(); await r.saveProfile(person); await r.saveHolding(mk('h', 'mf', '122639')); await r.saveSchemes(parseNavAll(NAV8), 1);
    await r.saveSchemes(parseNavAll(NAV8.replaceAll('95.6431;24-Dec', '96.5;28-Dec')), 2);
    expect((await r.quotes()).get('mf:122639')).toMatchObject({ price: 96.5, prev_close: 95.6431 });
  });
});

describe('encrypted export', () => {
  it('round-trips everything and hides the contents', async () => {
    const a = await memoryRepo(); await a.saveProfile(person);
    await a.saveHolding(mk('h', 'mf', '122639', { plan: 'direct' }), [{ id: 't', holding_id: 'h', type: 'sip', date: '2025-01-01', units: 1.234, price: 81, amount: 100, fees: 0.01, note: 'हिंदी नोट' }]);
    await a.setSetting('lang', 'hi');
    const file = await encrypt(await dump(a.db), 'correct horse'); expect(file).not.toContain('ABCDE1234F'); expect(file).not.toContain('Asha');
    const b = await memoryRepo(); expect(await restore(b.db, await decrypt(file, 'correct horse'))).toEqual({ profiles: 1, holdings: 1, transactions: 1 });
    expect(await b.holdings()).toEqual(await a.holdings()); expect(await b.transactions()).toEqual(await a.transactions()); expect(await b.settings()).toEqual({ lang: 'hi' });
  });
  it('rejects a wrong password, tampering and foreign files', async () => {
    const f = await encrypt('secret', 'password1'); await expect(decrypt(f, 'password2')).rejects.toThrow(/Wrong password/);
    const e = JSON.parse(f); e.data = 'AAAA' + e.data.slice(4); await expect(decrypt(JSON.stringify(e), 'password1')).rejects.toThrow(); await expect(decrypt('{}', 'x')).rejects.toThrow(/not a BharatWealth/); await expect(encrypt('x', 'short')).rejects.toThrow();
  });
  it('leaves current data alone when a restore fails', async () => {
    const r = await memoryRepo(); await r.saveProfile(person);
    const d = JSON.parse(await dump(r.db)); d.tables.holdings = [{ id: 'x', profile_id: 'missing', kind: 'fd', name: 'x', details: '{}', created_at: 'x' }];
    await expect(restore(r.db, JSON.stringify(d))).rejects.toThrow(); expect(await r.profiles()).toHaveLength(1);
  });
});

describe('Yahoo provider', () => {
  const body = (m: object) => async () => JSON.stringify({ chart: { result: [{ meta: { currency: 'INR', regularMarketPrice: 100, regularMarketTime: 1, chartPreviousClose: 99, ...m } }] } });
  it('drops an implausible 52-week range', async () => {
    expect(await yahoo.quote('X', body({ fiftyTwoWeekHigh: 100.5, fiftyTwoWeekLow: 99.8 }), 1)).toMatchObject({ high52: null, low52: null });
    expect(await yahoo.quote('X', body({ fiftyTwoWeekHigh: 150, fiftyTwoWeekLow: 80 }), 1)).toMatchObject({ high52: 150, low52: 80, prev_close: 99 });
  });
  it('fails on an unknown symbol', async () => { await expect(yahoo.quote('X', async () => '{"chart":{"result":null}}', 1)).rejects.toThrow(/not found/); });
});

describe('refresh scheduling', () => {
  const at = (s: string) => Date.parse(s + '+05:30');
  const st = (o: object) => ({ feed: 'exchange', last_attempt: 0, last_success: 0, failures: 0, retry_at: 0, error: null, ...o });
  it('respects the refresh interval, even for manual clicks', () => {
    const now = at('2026-12-24T11:00:00');
    expect(isDue('exchange', undefined, now)).toBe(true); expect(isDue('exchange', st({ last_attempt: now - 60000, last_success: now - 60000 }), now)).toBe(false);
    expect(isDue('exchange', st({ last_attempt: now - 60000, last_success: now - 60000 }), now, true)).toBe(true); expect(isDue('exchange', st({ last_attempt: now - 5000, last_success: now - 5000 }), now, true)).toBe(false);
    expect(isDue('exchange', st({ retry_at: now + 1 }), now, true)).toBe(false);
  });
  it('fetches the closing price once after the session ends', () => {
    const now = at('2026-12-24T16:00:00'); expect(isDue('exchange', st({ last_attempt: at('2026-12-24T15:20:00'), last_success: at('2026-12-24T15:20:00') }), now)).toBe(true);
    expect(isDue('exchange', st({ last_attempt: at('2026-12-24T15:51:00'), last_success: at('2026-12-24T15:51:00') }), now)).toBe(false);
  });
  it('backs off up to an hour', () => { expect([1, 2, 3, 20].map(backoff)).toEqual([60000, 120000, 240000, 3600000]); });

  const setup = async (get: (u: string) => Promise<string>) => {
    const repo = await memoryRepo(); await repo.saveProfile(person);
    const s = new LiveService({ repo, get, onChange: () => {}, provider: () => yahoo, pause: async () => {}, now: () => at('2026-12-24T11:00:00') }); return { repo, s };
  };
  it('keeps the last known price when a feed fails, and records why', async () => {
    const { repo, s } = await setup(async () => { throw new HttpError(503, null, 'x'); });
    await repo.saveQuotes([q('ex:A.NS', 50, 5)]); await s.refresh([mk('A', 'stock', 'A.NS')], { feeds: ['exchange'] });
    expect((await repo.quotes()).get('ex:A.NS')!.price).toBe(50); expect(s.status.get('exchange')).toMatchObject({ failures: 1, last_success: null, error: 'x answered 503' });
  });
  it('prices a newly added stock at once, without hammering an unknown symbol', async () => {
    const get = vi.fn(async (u: string) => (u.includes('BAD') ? '{"chart":{"result":null}}' : JSON.stringify({ chart: { result: [{ meta: { currency: 'INR', regularMarketPrice: 7, regularMarketTime: 9 } }] } }))), { repo, s } = await setup(get);
    await s.refresh([], { feeds: ['exchange'] }); const hs = [mk('A', 'stock', 'A.NS'), mk('B', 'stock', 'BAD.NS')]; expect(await s.fetchMissing(hs)).toBe(true); expect((await repo.quotes()).get('ex:A.NS')!.price).toBe(7); await s.fetchMissing(hs); expect(get).toHaveBeenCalledTimes(3); expect(get.mock.calls[2][0]).toContain('nsearchives'); // the unknown one is also looked for in NSE's own file
  });
  it('honours Retry-After and stops hammering after a 429', async () => {
    const get = vi.fn(async () => { throw new HttpError(429, 600_000, 'x'); }); const { s } = await setup(get);
    await s.refresh([mk('A', 'stock', 'A.NS'), mk('B', 'stock', 'B.NS')], { feeds: ['exchange'] });
    expect(get).toHaveBeenCalledTimes(1); expect(s.status.get('exchange')!.retry_at).toBe(at('2026-12-24T11:10:00'));
  });
  it('saves the symbols that worked and names the ones that did not', async () => {
    const { repo, s } = await setup(async (u) => { if (u.includes('BAD')) return '{"chart":{"result":null}}'; return JSON.stringify({ chart: { result: [{ meta: { currency: 'INR', regularMarketPrice: 7, regularMarketTime: 9 } }] } }); });
    await s.refresh([mk('A', 'stock', 'A.NS'), mk('B', 'stock', 'BAD.NS')], { feeds: ['exchange'] });
    expect((await repo.quotes()).get('ex:A.NS')!.price).toBe(7); expect(s.status.get('exchange')!.error).toContain('BAD.NS');
  });
});

describe('upgrade from version 1', () => {
  it('keeps every record and backs up first', async () => {
    const { default: init } = await import('sql.js'), { wrapSqlJs } = await import('../src/db/sqljs'), { MIGRATIONS } = await import('../src/db/migrations'), { Repo } = await import('../src/db/repo');
    const db = wrapSqlJs(new (await init()).Database()); await db.batch([...MIGRATIONS[0].map((sql) => ({ sql })), { sql: 'PRAGMA user_version = 1' }, { sql: "INSERT INTO profiles (id, name) VALUES ('p','Old')" }, { sql: "INSERT INTO holdings (id, profile_id, kind, name) VALUES ('h','p','other','Thing')" }]);
    const backup = vi.fn(async () => {}); await migrate(db, backup); expect(backup).toHaveBeenCalledOnce(); const r = new Repo(db); expect((await r.holdings())[0]).toMatchObject({ id: 'h', name: 'Thing', source: 'manual' }); await r.saveHolding(mk('h', 'other', null)).catch(() => {}); expect(await r.profiles()).toHaveLength(1);
  });
});
