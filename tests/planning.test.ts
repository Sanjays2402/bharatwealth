import { describe, expect, it, vi } from 'vitest';
import { cashFlow, harvest, instalmentTxs, missedInstalments, missingNominee, planDate, simulateSale, targetMix } from '../src/domain/planning';
import { buildItems } from '../src/domain/portfolio';
import { plainPerson } from '../src/domain/gains';
import { makeCtx, RATES } from '../src/domain/valuation';
import { NavHistory } from '../src/live/navhistory';
import type { Holding, Plan, Quote, Tx } from '../src/domain/types';
import { mk } from './helpers';

const now = Date.parse('2026-12-24T16:00:00+05:30'), today = '2026-12-24', T = RATES.tax;
const q = (key: string, price: number): Quote => ({ key, price, currency: 'INR', prev_close: null, high52: null, low52: null, as_of: now, fetched_at: now, source: 't', name: null, manual: 0 });
let k = 0; const tx = (h: string, type: Tx['type'], date: string, units: number | null, amount: number, fees = 0): Tx => ({ id: `t${++k}`, holding_id: h, type, date, units, price: null, amount, fees, note: null });
const items = (hs: Holding[], txs: Tx[], ...qs: Quote[]) => buildItems(hs, txs, makeCtx(new Map(qs.map((x) => [x.key, x])), now));
const plan = (o: Partial<Plan> = {}): Plan => ({ id: 'p', holding_id: 'f', type: 'sip', amount: 10000, day: 5, start_date: '2026-08-10', end_date: null, target_holding_id: null, active: 1, ...o });

describe('target mix', () => {
  it('shows drift, and splits new money only among what is short', () => { const r = targetMix({ equity: 700, fixed_income: 300 }, { equity: 50, fixed_income: 40, metals: 10 }, 1000), g = (c: string) => r.find((x) => x.cls === c)!; expect(g('equity')).toMatchObject({ drift: 0.7 - 0.5, toTarget: -200 }); expect([g('equity').add, g('fixed_income').add, g('metals').add]).toEqual([300, 500, 200]); });
  it('when one part is far over, new money goes to the others and still adds up', () => { const r = targetMix({ equity: 900, fixed_income: 100 }, { equity: 50, fixed_income: 50 }, 100); expect(r.map((x) => x.add)).toEqual([0, 100]); });
  it('copes with an empty portfolio', () => { expect(targetMix({}, { equity: 100 }, 50)[0].add).toBe(50); });
});
describe('what if I sell', () => {
  const h = mk('s', 'stock', 'A.NS'), it2 = (txs: Tx[]) => items([h], txs, q('ex:A.NS', 200))[0];
  it('splits short and long term and works out tax and money in hand', () => { const r = simulateSale(it2([tx('s', 'buy', '2024-01-01', 1000, 100000), tx('s', 'buy', '2026-10-01', 1000, 150000)]), 2000, 200, today, [], plainPerson(0.3), T); expect(r).toMatchObject({ long: 100000, short: 50000, proceeds: 400000 }); expect(r.tax).toBeCloseTo(50000 * 0.2 * 1.04); expect(r.inHand).toBeCloseTo(389600); expect(r.waitUntil).toBe('2027-10-02'); expect(r.waitSaves).toBeCloseTo(50000 * 0.2 * 1.04 - 25000 * 0.125 * 1.04); });
  it('counts what was already sold this year against the exemption', () => { const old = [{ taxClass: 'equity' as const, term: 'long' as const, gain: 125000, buyDate: '2020-01-01', sellDate: '2026-06-01', units: 1, cost: 0, proceeds: 0 }]; expect(simulateSale(it2([tx('s', 'buy', '2024-01-01', 1000, 100000)]), 1000, 200, today, old, plainPerson(0.3), T).tax).toBeCloseTo(13000); });
  it('leaves earlier sales of the same share out of this one', () => { expect(simulateSale(it2([tx('s', 'buy', '2024-01-01', 10, 1000), tx('s', 'sell', '2025-06-01', 4, 600)]), 6, 200, today, [], plainPerson(0.3), T)).toMatchObject({ cost: 600, gain: 600 }); });
  it('warns about ELSS units still locked in', () => { const e = mk('e', 'mf', '1', { category: 'elss' }), i = items([e], [tx('e', 'buy', '2023-01-01', 10, 100), tx('e', 'buy', '2025-01-01', 10, 100)], { ...q('mf:1', 20) })[0]; expect(simulateSale(i, 15, 20, today, [], plainPerson(0.3), T).locked).toBe(5); });
});
describe('gains and losses to use before March', () => {
  it('fits gains into the exemption, in whole shares', () => { const r = harvest(items([mk('s', 'stock', 'A.NS')], [tx('s', 'buy', '2024-01-01', 1000, 100000)], q('ex:A.NS', 330)), 125000, today); expect(r.gains[0].units).toBe(543); expect(r.gains[0].gain).toBeLessThanOrEqual(125000); });
  it('never skips past a short-term lot at the front, and finds losses', () => { const r = harvest(items([mk('s', 'stock', 'A.NS'), mk('l', 'stock', 'B.NS')], [tx('s', 'buy', '2026-06-01', 10, 1000), tx('l', 'buy', '2026-06-01', 10, 5000)], q('ex:A.NS', 330), q('ex:B.NS', 300)), 125000, today); expect(r.gains).toEqual([]); expect(r.losses).toHaveLength(1); expect(r.losses[0]).toMatchObject({ gain: -2000, term: 'short' }); });
  it('shares one exemption across holdings', () => { const r = harvest(items([mk('a', 'stock', 'A.NS'), mk('b', 'stock', 'B.NS')], [tx('a', 'buy', '2024-01-01', 1000, 100000), tx('b', 'buy', '2024-01-01', 1000, 100000)], q('ex:A.NS', 200), q('ex:B.NS', 200)), 125000, today); expect(r.gains.reduce((s, g) => s + g.gain, 0)).toBe(125000); });
});
describe('money in and out', () => {
  it('lines up payouts, maturities, SIPs and instalments by month', () => {
    const hs = [mk('fd', 'fd', null, { principal: 100000, rate: 8, start_date: '2026-01-15', maturity_date: '2027-04-15', payout: 'quarterly' }), mk('f', 'mf', '1'), mk('rd', 'rd', null, { monthly: 5000, rate: 7, start_date: '2026-02-10', months: 12 })];
    const m = cashFlow(items(hs, []), [plan()], today); expect(m).toHaveLength(12); expect(m[0]).toMatchObject({ month: '2026-12', in: 0, out: 0 }); expect(m[1]).toMatchObject({ month: '2027-01', in: 2000, out: 15000 }); expect(m[2].out).toBe(10000); expect(m[4].in).toBe(102000);
  });
});
describe('SIP catch-up', () => {
  it('starts on the first plan date after the start', () => { expect(planDate(plan(), 0)).toBe('2026-09-05'); expect(planDate(plan({ start_date: '2026-08-01' }), 0)).toBe('2026-08-05'); });
  it('lists only months with no matching instalment, and gives units time to arrive', () => {
    const txs = [tx('f', 'sip', '2026-09-07', 1, 9999.5, 0.5), tx('f', 'buy', '2026-10-06', 1, 50000)]; expect(missedInstalments([plan()], txs, today).map((d) => d.date)).toEqual(['2026-10-05', '2026-11-05', '2026-12-05']); expect(missedInstalments([plan()], txs, '2026-12-07').map((d) => d.date)).toEqual(['2026-10-05', '2026-11-05']);
    expect(missedInstalments([plan({ active: 0 })], [], today)).toEqual([]); expect(missedInstalments([plan({ end_date: '2026-10-10' })], [], today)).toHaveLength(2);
  });
  it('takes stamp duty and rounds units to three places', () => { const [t] = instalmentTxs({ plan: plan(), date: '2026-12-05' }, { nav: 95.6431, date: '2026-12-07' }, null, () => 'x'); expect(t).toMatchObject({ type: 'sip', date: '2026-12-07', fees: 0.5, amount: 9999.5, units: 104.55 }); });
  it('an STP makes both halves', () => { expect(instalmentTxs({ plan: plan({ type: 'stp', target_holding_id: 'g' }), date: '2026-12-05' }, { nav: 100, date: '2026-12-07' }, { nav: 50 }, () => 'x').map((t) => [t.holding_id, t.type, t.units])).toEqual([['f', 'switch_out', 100], ['g', 'switch_in', 199.99]]); });
  it('uses the next published NAV after a weekend or holiday, asking once per day and never by fund', async () => {
    const head = 'Scheme Code;Scheme Name;Plan;Option;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Net Asset Value;Date\n', get = vi.fn(async (u: string) => (u.includes('07-Dec-2026') ? head + '1;A;D;G;;;95.5;07-Dec-2026\n2;B;D;G;;;20;07-Dec-2026' : 'No data')), n = new NavHistory(get, async () => {});
    expect(await n.on('1', '2026-12-05', today)).toEqual({ nav: 95.5, date: '2026-12-07' }); expect((await n.on('2', '2026-12-05', today))!.nav).toBe(20); expect(get).toHaveBeenCalledTimes(1); expect(await n.on('9', '2026-12-23', today)).toBeNull();
  });
});
it('finds accounts with no nominee', () => { expect(missingNominee(items([mk('a', 'ppf', null, { open_date: '2020-01-01' }), mk('b', 'fd', null, { nominee: 'Ravi', principal: 1, rate: 1, start_date: '2026-01-01', maturity_date: '2027-01-01' }), mk('c', 'gold', null)], [])).map((i) => i.h.id)).toEqual(['a']); });
