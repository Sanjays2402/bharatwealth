import { describe, expect, it, vi } from 'vitest';
import { propertySale, replay, surchargeRate, taxSummary, type Realised, type TaxPerson } from '../src/domain/gains';
import { makeCtx, metalPerGram, RATES, valueHolding } from '../src/domain/valuation';
import { ratesReview } from '../src/domain/rates';
import { freshness } from '../src/domain/freshness';
import { HttpError } from '../src/live/http';
import { latestFileDay, officialCloses, parseBSE, parseNSE } from '../src/live/official';
import { officialOnly, yahoo } from '../src/live/providers';
import { LiveService } from '../src/live/service';
import type { Quote, Tx } from '../src/domain/types';
import { memoryRepo, mk, person } from './helpers';

const at = (s: string) => Date.parse(s + '+05:30'), tx = (type: Tx['type'], date: string, units: number, amount: number): Tx => ({ id: date + type, holding_id: 'h', type, date, units, price: null, amount, fees: 0, note: null });
const g = (gain: number, o: Partial<Realised> = {}): Realised => ({ taxClass: 'equity', term: 'long', gain, buyDate: '2020-01-01', sellDate: '2026-06-01', units: 1, cost: 0, proceeds: 0, ...o });
const me = (o: Partial<TaxPerson> = {}): TaxPerson => ({ slab: 0.3, income: 0, regime: 'new', carriedShort: 0, carriedLong: 0, ...o }), T = RATES.tax;

describe('shares and funds bought before February 2018', () => {
  // Reliance's high on 31 Jan 2018 was ₹964.75 in NSE's file; the fund's NAV was 24.6526.
  const rel = mk('h', 'stock', 'RELIANCE.NS'), sell = (price: number) => replay(rel, [tx('buy', '2015-01-01', 10, 4000), tx('sell', '2026-06-01', 10, price * 10)]).realised[0];
  it('uses the 31 January 2018 price as the cost', async () => { const { default: f } = await import('../src/data/fmv2018.json'), high = (f.stocks as Record<string, number>).RELIANCE; const r = sell(2000); expect(r.cost).toBeCloseTo(high * 10); expect(r.gain).toBeCloseTo((2000 - high) * 10); expect(r.grandfathered).toBe('applied'); });
  it('never turns a real gain into a loss', () => { expect(sell(500).gain).toBe(0); });
  it('keeps a real loss a real loss', () => { expect(sell(300).gain).toBe(-1000); });
  it('works for funds, and scales with a later split', () => {
    expect(replay(mk('h', 'mf', '122639', { category: 'flexi' }), [tx('buy', '2016-01-01', 100, 1700), tx('sell', '2026-06-01', 100, 9000)]).realised[0].cost).toBeCloseTo(2465.26);
    const a = replay(rel, [tx('buy', '2015-01-01', 10, 4000), tx('split', '2024-10-28', 2, 0), tx('sell', '2026-06-01', 20, 40000)]).realised[0]; expect(a.cost).toBeCloseTo(sell(2000).cost);
  });
  it('leaves later purchases and debt funds alone, and says when a price is missing', () => {
    expect(replay(rel, [tx('buy', '2018-02-01', 1, 400), tx('sell', '2026-06-01', 1, 2000)]).realised[0]).toMatchObject({ cost: 400 }); expect(replay(mk('h', 'mf', '122639', { category: 'debt' }), [tx('buy', '2016-01-01', 1, 17), tx('sell', '2026-06-01', 1, 90)]).realised[0].cost).toBe(17);
    expect(replay(mk('h', 'stock', 'NOSUCH.NS'), [tx('buy', '2015-01-01', 1, 4), tx('sell', '2026-06-01', 1, 9)]).realised[0].grandfathered).toBe('missing');
  });
});
describe('surcharge', () => {
  it('follows the bands, capped for the new regime', () => { expect([5e6, 5e6 + 1, 1e7 + 1, 2e7 + 1, 6e7].map((x) => surchargeRate(x, 'new'))).toEqual([0, 0.1, 0.15, 0.25, 0.25]); expect(surchargeRate(6e7, 'old')).toBe(0.37); });
  it('is never above 15% on equity and long-term gains', () => { expect(taxSummary([g(1125000)], 2026, me({ income: 3e7 }), T).tax).toBeCloseTo(1000000 * 0.125 * 1.15 * 1.04); });
  it('is the full rate on slab-rate gains and crypto', () => { expect(taxSummary([g(100000, { taxClass: 'crypto', term: 'short' })], 2026, me({ income: 3e7 }), T).tax).toBeCloseTo(30000 * 1.25 * 1.04); });
  it('large gains alone do not push other income past 15%', () => { expect(taxSummary([g(3e7), g(100000, { taxClass: 'slab', term: 'short' })], 2026, me({ income: 1e6 }), T).surcharge).toBeCloseTo(((3e7 - 125000) * 0.125 + 30000) * 0.15); });
});
describe('losses from earlier years', () => {
  it('long-term losses reduce only long-term gains; short-term losses reduce either', () => {
    expect(taxSummary([g(325000)], 2026, me({ carriedLong: 100000 }), T).tax).toBeCloseTo(100000 * 0.125 * 1.04); expect(taxSummary([g(100000, { term: 'short' })], 2026, me({ carriedLong: 100000 }), T).tax).toBeCloseTo(20800); expect(taxSummary([g(100000, { term: 'short' })], 2026, me({ carriedShort: 100000 }), T).tax).toBe(0);
  });
  it('reports what is still unused', () => { expect(taxSummary([g(30000, { term: 'short' })], 2026, me({ carriedShort: 100000 }), T).unusedShort).toBe(70000); });
});
describe('selling property', () => {
  const p = { bought: '2010-06-01', sold: '2026-12-01', cost: 1670000, price: 6000000, improvements: 0, resident: true, slab: 0.3 };
  it('indexes the cost for residents who bought before 23 July 2024, and picks the lower tax', () => { const r = propertySale(p, T); expect(r.indexedCost).toBeCloseTo((1670000 * 384) / 167); expect(r.withIndexation).toBeCloseTo((6000000 - 3840000) * 0.2 * 1.04); expect(r.plain).toBeCloseTo(4330000 * 0.125 * 1.04); expect(r.best).toBe('indexed'); });
  it('offers no indexation to NRIs or for later purchases', () => { expect(propertySale({ ...p, resident: false }, T).withIndexation).toBeNull(); expect(propertySale({ ...p, bought: '2024-07-23' }, T).withIndexation).toBeNull(); });
  it('taxes a sale within 24 months at the slab rate', () => { expect(propertySale({ ...p, bought: '2025-06-01' }, T)).toMatchObject({ term: 'short', best: 'slab' }); });
  it('asks for the 2001 value when bought before April 2001', () => { expect(propertySale({ ...p, bought: '1995-01-01' }, T).needs2001Value).toBe(true); });
});

const NSE = `SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE\nRELIANCE, EQ, 24-Dec-2026, 1235.00, 1, 1, 1, 1, 1228.80, 1\nEMBASSY, RR, 24-Dec-2026, 427.95, 1, 1, 1, 1, 426.69, 1\nSGBAUG28V, GB, 24-Dec-2026, 12370.58, 1, 1, 1, 1, 12485.41, 1\n${Array.from({ length: 600 }, (_, i) => `X${i}, EQ, 24-Dec-2026, 1, 1, 1, 1, 1, 1, 1`).join('\n')}`;
const IND = 'Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,Points Change\nNifty 50,24-12-2026,1,1,1,25280.4,-245.6', BSE = 'TradDt,FinInstrmId,TckrSymb,SctySrs,ClsPric,PrvsClsgPric\n2026-12-24,500325,RELIANCE,A,1227.80,1233.90', files = async (u: string) => (u.includes('ind_close') ? IND : u.includes('bseindia') ? BSE : NSE);
describe('official exchange prices', () => {
  it('reads shares, REITs, gold bonds, indices and BSE codes', async () => {
    const q = new Map((await officialCloses(['RELIANCE.NS', 'EMBASSY-RR.NS', '500325.BO'], files, at('2026-12-25T10:00:00'), async () => {})).map((x) => [x.key, x])); expect(q.get('ex:RELIANCE.NS')).toMatchObject({ price: 1228.8, prev_close: 1235, source: 'NSE' }); expect(q.get('ex:EMBASSY-RR.NS')!.price).toBe(426.69); expect(q.get('ex:SGBAUG28V.NS')!.price).toBe(12485.41); expect(q.get('idx:^NSEI')!.prev_close).toBeCloseTo(25526); expect(q.get('ex:500325.BO')!.price).toBe(1227.8);
  });
  it('knows when the evening file exists', () => { expect(latestFileDay(at('2026-12-24T17:00:00'))).toBe('2026-12-23'); expect(latestFileDay(at('2026-12-24T18:30:00'))).toBe('2026-12-24'); expect(latestFileDay(at('2026-12-27T12:00:00'))).toBe('2026-12-24'); });
  it('steps back over an unknown holiday, and refuses a changed or cut-off file', async () => { const get = vi.fn(async (u: string) => { if (u.includes('sec_bhavdata_full_24122026')) throw new HttpError(404, null, 'x'); return files(u); }); await officialCloses([], get, at('2026-12-25T10:00:00'), async () => {}); expect(get.mock.calls[1][0]).toContain('23122026'); expect(() => parseNSE('A,B\n1,2')).toThrow(/changed/); expect(() => parseBSE('x')).toThrow(); await expect(officialCloses([], async () => NSE.slice(0, 400), at('2026-12-25T10:00:00'), async () => {})).rejects.toThrow(/incomplete/); });
  const world = async (get: (u: string) => Promise<string>, now: number, provider = yahoo) => { const repo = await memoryRepo(); await repo.saveProfile(person); return { repo, s: new LiveService({ repo, get, onChange: () => {}, provider: () => provider, pause: async () => {}, now: () => now }) }; };
  it('takes over when Yahoo is gone', async () => { const { repo, s } = await world(async (u) => { if (u.includes('yahoo')) throw new HttpError(503, null, 'yahoo'); return files(u); }, at('2026-12-25T10:00:00')), hs = [mk('A', 'stock', 'RELIANCE.NS')]; await s.refresh(hs, { feeds: ['official', 'exchange'] }); const q = (await repo.quotes()).get('ex:RELIANCE.NS')!; expect(q.price).toBe(1228.8); expect(freshness(q, 'exchange', at('2026-12-25T10:00:00'))).toBe('closed'); expect(freshness(q, 'exchange', at('2026-12-28T11:00:00'))).toBe('closed'); expect(freshness(q, 'exchange', at('2026-12-29T11:00:00'))).toBe('stale'); });
  it('can run without ever contacting Yahoo', async () => { const get = vi.fn(files), { s } = await world(get, at('2026-12-25T10:00:00'), officialOnly); await s.refresh([mk('A', 'stock', 'RELIANCE.NS')], { feeds: ['official', 'exchange', 'indices'] }); expect(get.mock.calls.flat().join()).not.toContain('yahoo'); });
  it('the exchange close beats another source for the same day, but not a newer day', async () => {
    const repo = await memoryRepo(), q = (price: number, t: string, source: string): Quote => ({ key: 'ex:A', price, currency: 'INR', prev_close: null, high52: source === 'Yahoo' ? 9 : null, low52: null, as_of: at(t), fetched_at: 1, source, name: null, manual: 0 }), now = async () => (await repo.quotes()).get('ex:A')!;
    await repo.saveQuotes([q(1, '2026-12-24T15:41:00', 'Yahoo')]); await repo.saveQuotes([q(2, '2026-12-24T15:30:00', 'NSE')]); expect(await now()).toMatchObject({ price: 2, high52: 9 }); await repo.saveQuotes([q(1, '2026-12-24T15:41:00', 'Yahoo')]); expect((await now()).price).toBe(2); await repo.saveQuotes([q(3, '2026-12-28T10:00:00', 'Yahoo')]); expect((await now()).price).toBe(3);
  });
});
it('keeps the 52-week range whichever price arrives first', async () => { const repo = await memoryRepo(), q = (price: number, t: string, source: string, hi: number | null): Quote => ({ key: 'ex:B', price, currency: 'INR', prev_close: null, high52: hi, low52: hi && 1, as_of: at(t), fetched_at: 1, source, name: null, manual: 0 }); await repo.saveQuotes([q(2, '2026-12-24T15:30:00', 'NSE', null)]); await repo.saveQuotes([q(1, '2026-12-24T15:41:00', 'Yahoo', 9)]); expect((await repo.quotes()).get('ex:B')).toMatchObject({ price: 2, source: 'NSE', high52: 9, low52: 1 }); });
describe('gold', () => {
  const now = at('2026-12-24T16:00:00'), q = (key: string, price: number): Quote => ({ key, price, currency: 'INR', prev_close: null, high52: null, low52: null, as_of: now, fetched_at: now, source: key.startsWith('ex:') ? 'NSE' : 't', name: null, manual: 0 }), base = [q('metal:XAU', 3110.34768), q('fx:USD', 100)];
  it('a gold bond uses its real exchange price once it has a code', () => { const c = makeCtx(new Map([...base, q('ex:SGBAUG28V.NS', 12485)].map((x) => [x.key, x])), now), b = [tx('buy', '2020-08-11', 10, 53340)]; expect(valueHolding(mk('h', 'sgb', 'SGBAUG28V.NS'), b, c)).toMatchObject({ value: 124850, source: 'NSE' }); expect(valueHolding(mk('h', 'sgb', null), b, c).basis).toMatch(/Estimated/); });
  it('stays matched to your local rate as gold moves', () => { const c = (spot: number) => makeCtx(new Map([q('metal:XAU', spot), q('fx:USD', 100), q('cal:XAU', 1.01)].map((x) => [x.key, x])), now); expect(metalPerGram('XAU', c(3110.34768))!.perGram).toBeCloseTo(11615); expect(metalPerGram('XAU', c(3110.34768 * 1.1))!.perGram).toBeCloseTo(11615 * 1.1); });
});
describe('rates that go out of date', () => {
  it('is quiet while current, and names what expired', () => { expect(ratesReview('2026-12-31')).toEqual([]); expect(ratesReview('2027-01-01').map((r) => r.id)).toEqual(['small_savings']); expect(ratesReview('2027-06-01').map((r) => r.id)).toEqual(expect.arrayContaining(['small_savings', 'tax', 'fd', 'policy'])); });
});
describe('typed-in government rates', () => {
  it('apply from their quarter, and can be undone', async () => { const { applyRateUpdate } = await import('../src/domain/rates'), n = RATES.history.ppf.length; applyRateUpdate({ rates: { ppf: 7.4, nsc: 7.9 }, from: '2027-01-01', valid_to: '2027-03-31', checked: '2027-01-02' }); expect(RATES.history.ppf.at(-1)).toEqual({ from: '2027-01-01', rate: 7.4 }); expect(RATES.small_savings.schemes.find((s) => s.id === 'nsc')!.rate).toBe(7.9); expect(ratesReview('2027-02-01').map((r) => r.id)).not.toContain('small_savings'); applyRateUpdate(null); expect(RATES.history.ppf).toHaveLength(n); expect(RATES.small_savings.valid_to).toBe('2026-12-31'); });
});
describe('sharing a statement layout', () => {
  it('blanks every name and number but keeps the shape', async () => { const { redactLines } = await import('../src/import/redact'); const [a, b] = redactLines(['Folio No: 12345678 / 0 PAN: ABCDE1234F KYC: OK', 'Asha Rao आशा, 05-Apr-2024 Purchase - SIP 9,999.50']); expect(a).toBe('Folio No: 99999999 / 9 PAN: xxxxx9999x KYC: OK'); expect(b).toBe('xxxx xxx xxx, 99-Apr-9999 Purchase - SIP 9,999.99'); });
});
