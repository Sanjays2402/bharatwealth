import { describe, expect, it } from 'vitest';
import { formatMoney, formatPct, groupIndian, parseAmount } from '../src/domain/money';
import { addMonths, fyLabel, fyOf, monthsBetween, parseDate, todayIST } from '../src/domain/dates';
import { xirr } from '../src/domain/xirr';
import { fdInterestInFY, fdMaturityAmount, fdPayout, rdMaturityAmount, tdsEstimate } from '../src/domain/deposits';
import { epfSchedule, epfSplit, fixedScheme, npsExit, ppfMaturity, ppfMilestones, providentSchedule } from '../src/domain/schemes';
import { regularPlanCost, replay, taxSummary, termOf, taxClassOf, type Realised } from '../src/domain/gains';
import { lastSessionDate, marketState } from '../src/domain/market';
import { freshness } from '../src/domain/freshness';
import { fxRate, makeCtx, metalPerGram, RATES, valueHolding } from '../src/domain/valuation';
import { benchmark, buildItems, nextPlanDate, tdsByInstitution, totals } from '../src/domain/portfolio';
import type { Holding, Profile, Quote, Tx } from '../src/domain/types';

const ist = (s: string) => Date.parse(s + '+05:30');
let id = 0;
const tx = (type: Tx['type'], date: string, units: number | null, amount: number, fees = 0): Tx => ({ id: String(++id), holding_id: 'h', type, date, units, price: units ? amount / units : null, amount, fees, note: null });
const holding = (kind: Holding['kind'], details: Holding['details'] = {}, symbol: string | null = null): Holding => ({ id: 'h', profile_id: 'p', kind, name: 'Test', symbol, institution: null, folio: null, details, notes: null, created_at: '' });
const quote = (key: string, price: number, as_of: number, o: Partial<Quote> = {}): Quote => ({ key, price, currency: 'INR', prev_close: null, high52: null, low52: null, as_of, fetched_at: as_of, source: 'test', name: null, manual: 0, ...o });

describe('Indian number formatting', () => {
  it('groups in lakh and crore', () => {
    expect(formatMoney(1187239)).toBe('₹11,87,239');
    expect(groupIndian('123456789012')).toBe('1,23,45,67,89,012');
    expect(formatMoney(999)).toBe('₹999');
    expect(formatMoney(-100000)).toBe('−₹1,00,000');
  });
  it('never groups rupees the Western way', () => { for (let e = 5; e < 13; e++) expect(formatMoney(10 ** e)).not.toMatch(/,\d{3},\d{3}/); });
  it('compacts, choosing the unit after rounding', () => {
    expect(formatMoney(1187239, 'INR', { compact: true })).toBe('₹11.87 L');
    expect(formatMoney(9999999, 'INR', { compact: true })).toBe('₹1.00 Cr');
    expect(formatMoney(12345678901, 'INR', { compact: true })).toBe('₹1,234.57 Cr');
  });
  it('uses Western grouping for other currencies', () => { expect(formatMoney(1234567.891, 'USD')).toBe('$1,234,567.89'); expect(formatMoney(1234567, 'JPY')).toBe('JP¥1,234,567'); });
  it('does not show a sign on zero', () => { expect(formatMoney(-0.2)).toBe('₹0'); expect(formatPct(0)).toBe('0.00%'); });
  it('parses statement amounts', () => {
    expect(parseAmount('₹11,87,239.50')).toBe(1187239.5); expect(parseAmount('(1,200.00)')).toBe(-1200); expect(parseAmount('Rs. 500')).toBe(500); expect(parseAmount('abc')).toBeNull(); expect(parseAmount('')).toBeNull();
  });
});

describe('dates', () => {
  it('uses the India date regardless of local timezone', () => { expect(todayIST(Date.parse('2026-12-24T19:00:00Z'))).toBe('2026-12-25'); });
  it('knows the April to March year', () => { expect(fyOf('2027-03-31')).toBe(2026); expect(fyOf('2027-04-01')).toBe(2027); expect(fyLabel(2099)).toBe('FY 2099-00'); });
  it('clamps month ends', () => { expect(addMonths('2027-01-31', 1)).toBe('2027-02-28'); expect(monthsBetween('2027-01-31', '2027-02-28')).toBe(1); });
  it('reads day before month', () => { expect(parseDate('05/04/2024')).toBe('2024-04-05'); expect(parseDate('01-Jan-2020')).toBe('2020-01-01'); expect(parseDate('31/02/2024')).toBeNull(); });
});

describe('XIRR', () => {
  it('matches the Excel documentation example', () => {
    const r = xirr([{ date: '2008-01-01', amount: -10000 }, { date: '2008-03-01', amount: 2750 }, { date: '2008-10-30', amount: 4250 }, { date: '2009-02-15', amount: 3250 }, { date: '2009-04-01', amount: 2750 }]);
    expect(r).toBeCloseTo(0.373362535, 5);
  });
  it('handles large losses', () => { expect(xirr([{ date: '2024-01-01', amount: -100 }, { date: '2024-12-31', amount: 1 }])).toBeCloseTo(-0.99, 2); });
  it('declines to annualise a few days or one-sided flows', () => { expect(xirr([{ date: '2024-01-01', amount: -100 }, { date: '2024-01-10', amount: 105 }])).toBeNull(); expect(xirr([{ date: '2024-01-01', amount: -100 }])).toBeNull(); });
});

describe('deposits', () => {
  const fd = { principal: 100000, ratePct: 7, start: '2024-04-01', maturity: '2029-04-01', payout: 'cumulative' as const };
  it('compounds FDs quarterly', () => { expect(fdMaturityAmount(fd)).toBeCloseTo(100000 * 1.0175 ** 20, 2); });
  it('splits interest by financial year without losing a rupee', () => {
    const total = [2024, 2025, 2026, 2027, 2028, 2029].reduce((s, fy) => s + fdInterestInFY(fd, fy), 0);
    expect(total).toBeCloseTo(fdMaturityAmount(fd) - 100000, 4);
  });
  it('discounts monthly payouts', () => { expect(fdPayout({ ...fd, payout: 'monthly' })).toBeCloseTo(579.95, 1); expect(fdPayout({ ...fd, payout: 'quarterly' })).toBeCloseTo(1750, 6); });
  it('matches the published post office RD figure', () => { expect(rdMaturityAmount(5000, 6.7, '2026-10-01', 60)).toBeCloseTo(356830, -1.5); });
  it('applies TDS thresholds', () => {
    const o = { account: 'resident' as const, senior: false, nbfc: false, hasPan: true }, r = RATES.tax.tds;
    expect(tdsEstimate(50000, o, r).tds).toBe(0); expect(tdsEstimate(50001, o, r).tds).toBeCloseTo(5000.1);
    expect(tdsEstimate(90000, { ...o, senior: true }, r).tds).toBe(0); expect(tdsEstimate(90000, { ...o, account: 'nre' }, r).reason).toBe('exempt');
    expect(tdsEstimate(1000, { ...o, account: 'nro' }, r).tds).toBeCloseTo(312);
  });
});

describe('government schemes', () => {
  const flat = [{ from: '2000-01-01', rate: 7.1 }];
  it('PPF: ₹1.5 lakh every April for 15 years at 7.1% gives ₹40,68,209', () => {
    const deposits = Array.from({ length: 15 }, (_, i) => ({ date: `${2021 + i}-04-01`, amount: 150000 }));
    const r = providentSchedule({ start: '2021-04-01', deposits, asOf: '2036-03-31', until: '2036-03-31', rates: flat });
    expect(r.rows).toHaveLength(15); expect(Math.abs(r.rows[14].closing - 4068209)).toBeLessThan(15);
  });
  it('PPF: depositing after the 5th loses that month', () => {
    const run = (d: string) => providentSchedule({ start: '2025-04-01', deposits: [{ date: d, amount: 120000 }], asOf: '2026-03-31', until: '2026-03-31', rates: flat }).rows[0].interest;
    expect(run('2025-04-05')).toBe(8520); expect(run('2025-04-06')).toBe(7810);
  });
  it('PPF projects future deposits only after today', () => {
    const r = providentSchedule({ start: '2025-04-01', deposits: [{ date: '2025-04-01', amount: 1000 }], futureYearly: 1000, asOf: '2026-12-25', until: '2029-03-31', rates: flat });
    expect(r.rows.map((x) => x.deposits)).toEqual([1000, 0, 1000, 1000]); expect(r.rows.map((x) => x.projected)).toEqual([false, true, true, true]);
  });
  it('PPF matures 15 years after the end of the opening year', () => { expect(ppfMaturity('2020-08-15')).toBe('2036-04-01'); expect(ppfMilestones('2020-08-15').partialFrom).toBe('2026-04-01'); });
  it('NSC, KVP, MIS, SCSS and TD match published figures', () => {
    const f = (k: Parameters<typeof fixedScheme>[0], a: number, r: number, m?: number) => fixedScheme(k, a, r, '2026-11-01', '2026-11-01', m);
    expect(f('nsc', 100000, 7.7).maturityAmount).toBeCloseTo(144903, 0); expect(f('kvp', 100000, 7.5, 115).maturityAmount).toBe(200000); expect(f('kvp', 1, 7.5, 115).maturity).toBe('2036-06-01');
    expect(f('mis', 900000, 7.4).payout).toBeCloseTo(5550, 5); expect(f('scss', 600000, 8.2).payout).toBeCloseTo(12300, 5); expect(f('td', 100000, 7.5, 60).payout).toBeCloseTo(7714, 0);
  });
  it('EPF splits employer money between EPF and EPS', () => { expect(epfSplit(50000, 15000)).toEqual({ employee: 6000, eps: 1250, employerEpf: 4750 }); });
  it('EPF credits a year of interest', () => {
    const r = epfSchedule({ balanceEmployee: 100000, balanceEmployer: 0, balanceDate: '2025-03-31', monthlyEmployee: 0, monthlyEmployer: 0, monthlyVpf: 0, asOf: '2026-03-31', until: '2026-03-31', rates: [{ from: '2000-01-01', rate: 8.25 }] });
    expect(r.rows[0].closing).toBeCloseTo(108250, 2); expect(r.employee + r.employer + r.accrued).toBeCloseTo(108250, 2);
  });
  it('NPS exit follows the 80/20 rule', () => {
    expect(npsExit(5000000, RATES.nps.rules)).toEqual({ lumpSum: 4000000, annuity: 1000000 }); expect(npsExit(700000, RATES.nps.rules).annuity).toBe(0);
    expect(npsExit(5000000, RATES.nps.rules, true).lumpSum).toBe(1000000);
  });
});

describe('lots and capital gains', () => {
  it('sells the oldest units first and includes charges', () => {
    const r = replay(holding('stock'), [tx('buy', '2024-01-01', 10, 1000, 10), tx('buy', '2026-01-01', 10, 2000), tx('sell', '2026-06-01', 15, 4500, 15)]);
    expect(r.units).toBe(5); expect(r.invested).toBe(1000); expect(r.realised.map((x) => x.term)).toEqual(['long', 'short']);
    expect(r.realised.reduce((s, x) => s + x.gain, 0)).toBeCloseTo(4485 - 1010 - 1000);
  });
  it('keeps cost and holding period through splits; bonus shares cost nothing', () => {
    const r = replay(holding('stock'), [tx('buy', '2024-01-01', 10, 1000), tx('split', '2025-01-01', 5, 0), tx('bonus', '2025-06-01', 50, 0)]);
    expect(r.units).toBe(100); expect(r.invested).toBe(1000); expect(r.lots[0]).toMatchObject({ date: '2024-01-01', units: 50, cost: 20 });
  });
  it('flags selling more than was bought', () => { expect(replay(holding('stock'), [tx('buy', '2024-01-01', 1, 10), tx('sell', '2024-02-01', 3, 30)]).oversold).toBe(2); });
  it('needs MORE than 12 months for long term', () => { expect(termOf('equity', '2025-01-10', '2026-01-10')).toBe('short'); expect(termOf('equity', '2025-01-10', '2026-01-11')).toBe('long'); });
  it('classifies funds by category and purchase date', () => {
    const c = (kind: Holding['kind'], d: Holding['details'], b = '2024-01-01') => taxClassOf({ kind, details: d }, b);
    expect(c('mf', { category: 'debt' })).toBe('slab'); expect(c('mf', { category: 'debt' }, '2022-01-01')).toBe('unlisted_other'); expect(c('mf', { category: 'arbitrage' })).toBe('equity');
    expect(c('mf', { category: 'gold_fof' })).toBe('unlisted_other'); expect(c('etf', { etf_type: 'gold' })).toBe('listed_other');
  });
  const g = (taxClass: Realised['taxClass'], term: Realised['term'], gain: number): Realised => ({ taxClass, term, gain, buyDate: '2020-01-01', sellDate: '2026-06-01', units: 1, cost: 0, proceeds: 0 });
  it('applies the ₹1.25 lakh exemption and cess', () => { expect(taxSummary([g('equity', 'long', 225000)], 2026, 0.3, RATES.tax).tax).toBeCloseTo(100000 * 0.125 * 1.04); });
  it('lets short-term losses offset long-term gains but not the reverse', () => {
    expect(taxSummary([g('equity', 'short', -100000), g('equity', 'long', 225000)], 2026, 0.3, RATES.tax).tax).toBe(0);
    expect(taxSummary([g('equity', 'long', -100000), g('equity', 'short', 100000)], 2026, 0.3, RATES.tax).tax).toBeCloseTo(20800);
  });
  it('taxes crypto gains without netting losses', () => { expect(taxSummary([g('crypto', 'short', 1000), g('crypto', 'short', -1000), g('equity', 'short', -500)], 2026, 0.3, RATES.tax).tax).toBeCloseTo(312); });
  it('exempts SGB redemption only for original subscribers at maturity', () => {
    const t = [tx('buy', '2016-01-01', 1, 2600), tx('sell', '2024-01-01', 1, 6000)];
    expect(replay(holding('sgb', { original_subscriber: true, maturity_date: '2024-01-01' }), t).realised[0].taxClass).toBe('exempt');
    expect(replay(holding('sgb', { original_subscriber: false, maturity_date: '2024-01-01' }), t).realised[0].taxClass).toBe('listed_other');
  });
  it('shows what a regular plan costs', () => { const r = regularPlanCost(100000, 0, 10, 0.12, 0.018, 0.008); expect(r.lost).toBeCloseTo(100000 * (1.112 ** 10 - 1.102 ** 10), 0); });
});

describe('market clock', () => {
  it('opens 9:15 and closes 3:30 IST', () => {
    expect(marketState(ist('2026-12-24T09:14:59')).open).toBe(false); expect(marketState(ist('2026-12-24T09:15:00')).open).toBe(true); expect(marketState(ist('2026-12-24T15:30:00')).reason).toBe('after');
  });
  it('knows holidays and weekends', () => { expect(marketState(ist('2026-12-25T11:00:00'))).toMatchObject({ open: false, reason: 'holiday', holiday: 'Christmas' }); expect(marketState(ist('2026-12-26T11:00:00')).reason).toBe('weekend'); });
  it('admits when the holiday calendar runs out', () => { expect(marketState(ist('2028-02-01T11:00:00')).calendarKnown).toBe(false); });
  it('finds the last session', () => { expect(lastSessionDate(ist('2026-12-27T11:00:00'))).toBe('2026-12-24'); expect(lastSessionDate(ist('2026-12-28T08:00:00'))).toBe('2026-12-24'); });
});

describe('freshness never overclaims', () => {
  const open = ist('2026-12-24T11:00:00');
  it('calls exchange prices delayed at best', () => { expect(freshness({ as_of: open - 60000, manual: 0 }, 'exchange', open)).toBe('delayed'); expect(freshness({ as_of: open - 3600000, manual: 0 }, 'exchange', open)).toBe('stale'); });
  it('calls a two-year-old quote stale when the market is shut', () => { expect(freshness({ as_of: 1721764800000, manual: 0 }, 'exchange', ist('2026-12-26T11:00:00'))).toBe('stale'); });
  it('accepts the last close over a long weekend', () => { expect(freshness({ as_of: ist('2026-12-24T15:30:00'), manual: 0 }, 'exchange', ist('2026-12-27T11:00:00'))).toBe('closed'); });
  it('warns on NAVs more than two trading days old', () => { const now = ist('2026-12-24T20:00:00'); expect(freshness({ as_of: ist('2026-12-22T00:00:00'), manual: 0 }, 'nav', now)).toBe('daily'); expect(freshness({ as_of: ist('2026-12-18T00:00:00'), manual: 0 }, 'nav', now)).toBe('stale'); });
  it('drops the live label from crypto after 15 minutes', () => { expect(freshness({ as_of: open - 16 * 60000, manual: 0 }, 'crypto', open)).toBe('stale'); });
});

describe('valuation', () => {
  const now = ist('2026-12-24T16:00:00');
  const ctx = (...q: Quote[]) => makeCtx(new Map(q.map((x) => [x.key, x])), now);
  it('values units at the latest price', () => {
    const v = valueHolding(holding('stock', {}, 'X.NS'), [tx('buy', '2025-01-01', 10, 1000)], ctx(quote('ex:X.NS', 150, now, { prev_close: 140 })));
    expect(v).toMatchObject({ value: 1500, gain: 500, dayChange: 100, freshness: 'closed' });
  });
  it('shows cost, and says so, when there is no price', () => { expect(valueHolding(holding('stock', {}, 'X.NS'), [tx('buy', '2025-01-01', 10, 1000)], ctx())).toMatchObject({ value: 1000, freshness: 'none' }); });
  it('hides the day change of a stale quote', () => { expect(valueHolding(holding('stock', {}, 'X.NS'), [tx('buy', '2025-01-01', 10, 1000)], ctx(quote('ex:X.NS', 150, now - 30 * 86400000, { prev_close: 140 }))).dayChange).toBeNull(); });
  it('prefers a manual price and a manual exchange rate', () => {
    const c = ctx(quote('ex:X.NS', 150, now), quote('manual:h', 200, now, { manual: 1 }), quote('fx:USD', 92, now), quote('manual:fx:USD', 90, now, { manual: 1 }));
    expect(valueHolding(holding('stock', {}, 'X.NS'), [tx('buy', '2025-01-01', 10, 1000)], c).value).toBe(2000); expect(fxRate('USD', c)).toMatchObject({ rate: 90, manual: true });
  });
  it('converts spot gold to rupees per gram with duty and purity', () => {
    const c = ctx(quote('metal:XAU', 3110.34768, now), quote('fx:USD', 100, now));
    expect(metalPerGram('XAU', c)!.perGram).toBeCloseTo(11500, 6);
    expect(valueHolding(holding('gold', { purity: 22 }), [tx('buy', '2025-01-01', 12, 100000)], c).value).toBeCloseTo((12 * 11500 * 22) / 24, 4);
  });
  it('a payout FD returns about its rate', () => {
    const v = valueHolding(holding('fd', { principal: 100000, rate: 7, start_date: '2024-12-24', maturity_date: '2027-12-24', payout: 'quarterly' }), [], ctx());
    expect(v.value).toBe(100000); expect(v.xirr!).toBeCloseTo(1.0175 ** 4 - 1, 2);
  });
  it('totals, allocation and loans', () => {
    const re = { ...holding('real_estate', { purchase_price: 100, current_value: 300, loan_outstanding: 50, ownership_pct: 50 }), id: 'r' };
    const t = totals(buildItems([re], [], ctx()), ctx()); expect(t).toMatchObject({ value: 150, loans: 25, netWorth: 125, invested: 50 });
  });
  it('benchmark mirrors the same cashflows', () => {
    const b = benchmark([{ date: '2025-01-05', amount: -100 }], [{ date: '2025-01-03', close: 50 }, { date: '2026-01-05', close: 60 }], '2026-01-05')!;
    expect(b.value).toBe(120); expect(b.xirr!).toBeCloseTo(0.2, 3); expect(benchmark([{ date: '2020-01-01', amount: -1 }], [{ date: '2025-01-03', close: 50 }], '2026-01-05')).toBeNull();
  });
  it('pools interest per bank before testing the TDS limit', () => {
    const p: Profile = { id: 'p', name: 'A', relation: 'Self', pan: null, residency: 'resident', is_senior: 0, home_currency: 'INR', is_sample: 0 };
    const mk = (i: string, institution: string) => ({ ...holding('fd', { principal: 500000, rate: 7, start_date: '2026-04-01', maturity_date: '2028-04-01', payout: 'cumulative' }), id: i, institution });
    const rows = tdsByInstitution(buildItems([mk('1', 'SBI'), mk('2', 'sbi'), mk('3', 'HDFC')], [], ctx()), [p], 2026);
    expect(rows).toHaveLength(2); expect(rows[0].tds).toBeGreaterThan(7000); expect(rows[1].tds).toBe(0);
  });
  it('schedules the next SIP', () => { const p = { id: '', holding_id: '', type: 'sip' as const, amount: 1, day: 5, start_date: '2026-01-10', end_date: null, target_holding_id: null, active: 1 }; expect(nextPlanDate(p, '2026-01-01')).toBe('2026-02-05'); expect(nextPlanDate(p, '2026-12-25')).toBe('2027-01-05'); });
});
