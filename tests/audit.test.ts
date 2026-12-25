/** Written during the review, before the fixes. Each one failed first. */
import { describe, expect, it } from 'vitest';
import { valueHolding, makeCtx, RATES, loanOf } from '../src/domain/valuation';
import { buildItems, totals, tdsByInstitution } from '../src/domain/portfolio';
import { familyTax, replay, type Realised } from '../src/domain/gains';
import { providentSchedule } from '../src/domain/schemes';
import { cagr, goalPlan, lrsYear, npsProject, sipFuture, sipSchedule, swpRun } from '../src/domain/calc';
import { xirr } from '../src/domain/xirr';
import { fdMaturityAmount, compoundTo } from '../src/domain/deposits';
import { LiveService } from '../src/live/service';
import { yahoo } from '../src/live/providers';
import type { Holding, Quote, Tx } from '../src/domain/types';
import { memoryRepo, mk, person } from './helpers';

const now = Date.parse('2026-12-24T16:00:00+05:30');
const ctx = (...q: Quote[]) => makeCtx(new Map(q.map((x) => [x.key, x])), now);
const tx = (type: Tx['type'], date: string, units: number | null, amount: number, fees = 0): Tx => ({ id: date + type, holding_id: 'h', type, date, units, price: null, amount, fees, note: null });
const g = (gain: number, o: Partial<Realised> = {}): Realised => ({ taxClass: 'equity', term: 'long', gain, buyDate: '2020-01-01', sellDate: '2026-06-01', units: 1, cost: 0, proceeds: 0, ...o });
const h = (kind: Holding['kind'], details: Holding['details'], symbol: string | null = null) => ({ ...mk('h', kind, symbol, details) });

describe('tax', () => {
  it('gives every family member their own ₹1.25 lakh exemption', () => {
    const t = familyTax([{ who: 'a', r: g(125000) }, { who: 'b', r: g(125000) }], 2026, 0.3, RATES.tax);
    expect(t.tax).toBe(0); expect(t.exemptionLeft).toBe(0);
    expect(familyTax([{ who: 'a', r: g(250000) }], 2026, 0.3, RATES.tax, ['a', 'b']).tax).toBeCloseTo(16250);
  });
  it("does not let one person's loss reduce another's gain", () => { expect(familyTax([{ who: 'a', r: g(-100000, { term: 'short' }) }, { who: 'b', r: g(100000, { term: 'short' }) }], 2026, 0.3, RATES.tax).tax).toBeCloseTo(20800); });
  it('does not deduct selling charges from crypto gains', () => { expect(replay({ kind: 'crypto', details: {} }, [tx('buy', '2025-01-01', 1, 1000), tx('sell', '2025-02-01', 1, 2000, 100)]).realised[0].gain).toBe(1000); });
});
describe('income that was going missing', () => {
  it('SCSS counts interest earned since the last payout, so XIRR is not below its own rate', () => {
    const v = valueHolding(h('scss', { principal: 1500000, rate: 8.2, start_date: '2025-07-15' }), [], ctx());
    expect(v.value).toBeCloseTo(1500000 + (1500000 * 0.082 * 70) / 365, 0); expect(v.xirr!).toBeGreaterThan(0.082); expect(v.xirr!).toBeLessThan(0.087);
    expect(v.income).toBeCloseTo(30750 * 5, 0);
  });
  it('gold bonds include the 2.5% coupon unless you recorded it', () => {
    const q: Quote = { key: 'manual:h', price: 5000, currency: 'INR', prev_close: null, high52: null, low52: null, as_of: now, fetched_at: now, source: 'Manual', name: null, manual: 1 };
    const d = { issue_price: 5000, maturity_date: '2031-12-24' }, buy = tx('buy', '2023-12-24', 10, 50000);
    expect(valueHolding(h('sgb', d), [buy], ctx(q)).xirr!).toBeCloseTo(0.0251, 3);
    expect(valueHolding(h('sgb', d), [buy, tx('interest', '2024-06-24', null, 625)], ctx(q)).income).toBe(625);
  });
  it('NPS contributions recorded after the balance date change the balance', () => {
    const v = valueHolding(h('nps', { contributed: 100000, balance: 120000, balance_date: '2026-10-01' }), [tx('deposit', '2026-11-01', null, 5000), tx('deposit', '2026-09-01', null, 7000)], ctx());
    expect(v.value).toBe(125000); expect(v.invested).toBe(105000);
  });
});
describe('PPF limit', () => {
  it('pays no interest on deposits above ₹1.5 lakh in a year', () => {
    const r = providentSchedule({ start: '2025-04-01', deposits: [{ date: '2025-04-01', amount: 200000 }], asOf: '2026-03-31', until: '2026-03-31', rates: [{ from: '2000-01-01', rate: 7.1 }] });
    expect(r.rows[0].interest).toBe(10650); expect(r.overLimit).toEqual([{ fy: 2025, excess: 50000 }]);
  });
});
describe('calculators, checked to the paisa against long-hand sums', () => {
  it('SIP future value', () => { let v = 0; const m = 1.12 ** (1 / 12); for (let i = 0; i < 120; i++) v = (v + 10000) * m; expect(sipFuture(10000, 0.12, 120)).toBeCloseTo(v, 2); });
  it('SIP with a yearly step-up', () => { let v = 0, s = 10000; const m = 1.1 ** (1 / 12); for (let i = 0; i < 36; i++) { if (i && i % 12 === 0) s *= 1.1; v = (v + s) * m; } expect(sipFuture(10000, 0.1, 36, 0.1)).toBeCloseTo(v, 2); });
  it('SIP dates never drift at month end', () => { expect(sipSchedule('2027-01-31', 4)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']); });
  it('CAGR', () => { expect(cagr(100000, 200000, 6)).toBeCloseTo(0.122462, 6); expect(cagr(0, 5, 1)).toBeNull(); });
  it('XIRR agrees with CAGR for a single investment', () => { expect(xirr([{ date: '2022-01-01', amount: -100000 }, { date: '2026-12-31', amount: 161051 }])!).toBeCloseTo(0.1, 6); });
  it('FD maturity, compounded with exact integers', () => {
    // 1,00,000.00 at 7% for 5 years: ×(407/400)^20, worked out in whole numbers.
    const paise = (10_000_000n * 407n ** 20n) / 400n ** 20n; expect(Math.floor(fdMaturityAmount({ principal: 100000, ratePct: 7, start: '2024-04-01', maturity: '2029-04-01', payout: 'cumulative' }) * 100)).toBe(Number(paise));
  });
  it('odd-day FDs add simple interest for the leftover days', () => { expect(compoundTo(100000, 7.25, '2026-01-01', '2026-04-11')).toBeCloseTo(100000 * 1.018125 * (1 + (0.0725 * 10) / 365), 2); });
  it('NPS projection and 80/20 split', () => { const r = npsProject(500000, 10000, 20, 0.1, RATES.nps.rules); let v = 500000; const m = 1.1 ** (1 / 12); for (let i = 0; i < 240; i++) v = (v + 10000) * m; expect(r.corpus).toBeCloseTo(v, 2); expect(r.lumpSum).toBeCloseTo(v * 0.8, 2); expect(r.contributed).toBe(2900000); });
  it('goal: the suggested SIP reaches the target', () => {
    const r = goalPlan({ target: 2500000, inflation: 0.06, years: 10, have: 300000, annualReturn: 0.11 });
    expect(r.need).toBeCloseTo(2500000 * 1.06 ** 10, 2); expect(300000 * 1.11 ** 10 + sipFuture(r.monthly, 0.11, 120)).toBeCloseTo(r.need, 0); expect(goalPlan({ target: 1, inflation: 0, years: 5, have: 10, annualReturn: 0.1 }).monthly).toBe(0);
  });
  it('SWP runs out when it should', () => { expect(swpRun(100000, 10000, 0, 600).months).toBe(10); expect(swpRun(10000000, 40000, 0.08, 360).months).toBeNull(); });
});
describe('LRS', () => {
  const r = (date: string, inr: number, purpose: string, usd = 1000) => ({ date, amount_inr: inr, amount_usd: usd, purpose });
  it('collects TCS only above ₹10 lakh a year, at the rate for the purpose', () => {
    const y = lrsYear([r('2026-05-01', 800000, 'investment', 9000), r('2026-06-01', 500000, 'investment', 5000), r('2026-07-01', 100000, 'education', 1000), r('2026-07-02', 100000, 'education_loan'), r('2025-07-01', 9e6, 'investment')], 2026, RATES.lrs);
    expect(y.tcs).toBeCloseTo(300000 * 0.2 + 100000 * 0.02); expect(y.usd).toBe(16000); expect(y.usdLeft).toBe(234000);
  });
  it('taxes tour packages from the first rupee', () => { expect(lrsYear([r('2026-05-01', 200000, 'tour')], 2026, RATES.lrs).tcs).toBeCloseTo(4000); });
});
describe('kinds the brief needs', () => {
  it('ULIP return counts every premium, not just the fund value', () => {
    const v = valueHolding(h('ulip', { premium: 100000, frequency: 'yearly', start_date: '2021-12-24', pay_years: 5, current_value: 550000, value_date: '2026-12-20' }), [], ctx());
    expect(v.invested).toBe(500000); expect(v.value).toBe(550000); expect(v.xirr!).toBeCloseTo(0.0322, 2);
  });
  it('chit fund: money owed after winning the pot is a liability', () => {
    const c = h('chit', { monthly: 10000, months: 20, start_date: '2026-01-05', prize_amount: 150000, prize_date: '2026-06-05' }), v = valueHolding(c, [], ctx());
    expect(v.invested).toBe(120000); expect(v.value).toBe(0); expect(loanOf(c, ctx())).toBe(80000); expect(v.xirr).toBeNull();
    expect(valueHolding(h('chit', { monthly: 10000, months: 20, start_date: '2026-01-05' }), [], ctx()).value).toBe(120000);
  });
  it('bonds pay a plain coupon; savings show the balance', () => {
    const v = valueHolding(h('bond', { principal: 100000, rate: 9, start_date: '2025-12-24', maturity_date: '2028-12-24', payout: 'yearly' }), [], ctx()); expect(v.payout!.amount).toBe(9000); expect(v.xirr!).toBeCloseTo(0.09, 3);
    expect(valueHolding(h('savings', { balance: 55555.55, balance_date: '2026-12-01', account_type: 'nro' }), [], ctx())).toMatchObject({ value: 55555.55, gain: 0 });
  });
  it('NRO savings interest is not mistaken for a resident account', () => { expect(tdsByInstitution(buildItems([{ ...h('fd', { principal: 100000, rate: 7, start_date: '2026-04-01', maturity_date: '2028-04-01', account_type: 'nro' }), institution: 'X' }], [], ctx()), [{ ...person, residency: 'nri' }], 2026)[0].tds).toBeGreaterThan(2000); });
});
describe('paise', () => {
  it('a portfolio total equals the sum of its rows', () => { const it2 = buildItems([1, 2, 3].map((i) => ({ ...h('savings', { balance: 0.1 * i, balance_date: '2026-12-01' }), id: String(i) })), [], ctx()); expect(Math.round(totals(it2, ctx()).value * 100)).toBe(60); });
});
describe('privacy', () => {
  it('fund prices never reveal which funds you hold', async () => {
    const repo = await memoryRepo(); await repo.saveProfile(person); await repo.saveHolding(mk('f', 'mf', '122639')); const urls: string[] = [];
    const all = 'Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date\nOpen Ended Schemes(Equity Schemes - Flexi Cap Fund)\nPPFAS Mutual Fund\n122639;INF879O01027;-;Parag;Direct Plan;Growth;95.6431;24-Dec-2026';
    const old = 'Scheme Code;Scheme Name;Plan;Option;ISIN Div Payout/ISIN Growth;ISIN Div Reinvestment;Net Asset Value;Date\n122639;Parag;Direct Plan;Growth;INF879O01027;;96.3245;23-Dec-2026';
    const s = new LiveService({ repo, get: async (u) => { urls.push(u); return u.includes('NAVAll') ? all : old; }, onChange: () => {}, provider: () => yahoo, pause: async () => {}, now: () => now });
    await s.refresh([mk('f', 'mf', '122639')], { feeds: ['nav'] });
    expect(urls.join()).not.toContain('122639'); expect((await repo.quotes()).get('mf:122639')).toMatchObject({ price: 95.6431, prev_close: 96.3245 });
  });
});
