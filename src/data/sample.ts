import { addDays, addMonths, todayIST } from '../domain/dates';
import type { Details, Holding, Kind, Plan, Profile, Tx, TxType } from '../domain/types';
import type { Repo } from '../db/repo';
import { holdingInsert, txInsert } from '../db/repo';

/** An invented family. Fund codes and symbols are real so live prices work; people, amounts and history are not. */
export async function loadSample(repo: Repo): Promise<void> {
  const today = todayIST(), back = (m: number, day = 5) => addMonths(today, -m).slice(0, 8) + String(day).padStart(2, '0');
  const P = (id: string, name: string, x: Partial<Profile>): Profile => ({ id, name, relation: 'Self', pan: null, residency: 'resident', is_senior: 0, home_currency: 'INR', is_sample: 1, ...x });
  const people = [P('sample-asha', 'Asha (sample)', { residency: 'nri', home_currency: 'USD' }), P('sample-papa', 'Papa (sample)', { relation: 'Parent', is_senior: 1 })];
  const hs: Holding[] = [], ts: Tx[] = [], plans: Plan[] = []; let n = 0;
  const add = (who: number, kind: Kind, name: string, symbol: string | null, institution: string | null, details: Details, txs: [TxType, string, number | null, number][] = [], folio: string | null = null) => {
    const id = `sample-h${++n}`; hs.push({ id, profile_id: people[who].id, kind, name, symbol, institution, folio, details, notes: null, created_at: '' });
    for (const [type, date, units, amount] of txs) ts.push({ id: `${id}-t${ts.length}`, holding_id: id, type, date, units, price: units ? amount / units : null, amount, fees: 0, note: null });
    return id;
  };
  const sip = (months: number, amount: number, nav0: number, nav1: number): [TxType, string, number, number][] => Array.from({ length: months }, (_, i) => { const k = i / months, nav = nav0 + (nav1 - nav0) * k + Math.sin(i / 2.7) * nav0 * 0.04; return ['sip', back(months - i), Math.round((amount / nav) * 1000) / 1000, amount]; });
  const f1 = add(0, 'mf', 'Parag Parikh Flexi Cap Fund - Direct Plan - Growth', '122639', 'PPFAS Mutual Fund', { category: 'flexi', plan: 'direct' }, sip(40, 25000, 58, 92), '1002003');
  add(0, 'mf', 'HDFC Balanced Advantage Fund - Regular Plan - Growth Option', '100119', 'HDFC Mutual Fund', { category: 'hybrid_equity', plan: 'regular' }, [['buy', back(44, 12), 1250, 425000]], '887766');
  add(0, 'mf', 'Axis ELSS Tax Saver Fund - Direct Plan - Growth Option', '120503', 'Axis Mutual Fund', { category: 'elss', plan: 'direct' }, [['buy', back(45, 20), 1900, 150000], ['buy', back(21, 20), 1450, 150000]]);
  add(0, 'stock', 'Reliance Industries Limited', 'RELIANCE.NS', 'Zerodha', {}, [['buy', back(30, 14), 160, 187200], ['buy', back(8, 9), 40, 55600], ['dividend', back(4, 20), null, 1100]]);
  add(0, 'stock', 'HDFC Bank Limited', 'HDFCBANK.NS', 'Zerodha', {}, [['buy', back(26, 18), 220, 176000], ['sell', back(3, 11), 60, 57600]]);
  add(0, 'etf', 'Nippon India ETF Nifty 50 BeES', 'NIFTYBEES.NS', 'Zerodha', { etf_type: 'equity' }, [['buy', back(28, 3), 900, 212400]]);
  add(0, 'reit', 'Embassy Office Parks REIT', 'EMBASSY-RR.NS', 'Zerodha', {}, [['buy', back(20, 6), 600, 222000], ['dividend', back(5, 12), null, 3700], ['dividend', back(2, 12), null, 3900]]);
  add(0, 'fd', 'HDFC Bank NRE FD', null, 'HDFC Bank', { principal: 1000000, rate: 6.9, start_date: back(14, 10), maturity_date: addMonths(back(14, 10), 36), payout: 'cumulative', account_type: 'nre' });
  add(0, 'nps', 'NPS Tier 1', null, 'HDFC Pension', { tier: '1', sector: 'private', contributed: 600000, balance: 812000, balance_date: back(1, 28), e: 75, c: 15, g: 10, a: 0 });
  add(0, 'crypto', 'Bitcoin', 'bitcoin', 'CoinDCX', {}, [['buy', back(27, 8), 0.035, 178000]]);
  add(0, 'real_estate', 'Flat in Pune', null, null, { purchase_price: 7200000, purchase_date: back(70, 1), other_costs: 520000, current_value: 9800000, value_date: back(2, 1), loan_outstanding: 2650000, ownership_pct: 100 }, [['rent', back(1, 3), null, 28000], ['rent', back(2, 3), null, 28000]]);
  const opened = back(100, 2);
  add(1, 'ppf', 'PPF, State Bank of India', null, 'State Bank of India', { open_date: opened, future_yearly: 150000 }, Array.from({ length: 9 }, (_, i): [TxType, string, null, number] => ['deposit', addMonths(opened, i * 12), null, 150000]).filter(([, d]) => d <= today));
  add(1, 'scss', 'SCSS', null, 'Post Office', { principal: 1500000, rate: 8.2, start_date: back(17, 15) });
  add(1, 'fd', 'State Bank of India FD', null, 'State Bank of India', { principal: 1200000, rate: 7.1, start_date: back(20, 4), maturity_date: addMonths(back(20, 4), 24), payout: 'cumulative', account_type: 'resident', premature_note: '1% penalty on the rate' });
  add(1, 'fd', 'Bajaj Finance FD', null, 'Bajaj Finance', { principal: 500000, rate: 7.6, start_date: back(9, 22), maturity_date: addMonths(back(9, 22), 48), payout: 'quarterly', account_type: 'resident', is_nbfc: true });
  add(1, 'nsc', 'NSC', null, 'Post Office', { principal: 300000, rate: 7.7, start_date: back(31, 7) });
  add(1, 'gold', 'Family jewellery', null, 'Bank locker', { purity: 22, form: 'jewellery' }, [['buy', back(90, 12), 85, 262000]]);
  add(1, 'sgb', 'SGB 2020-21 Series V', null, 'State Bank of India', { maturity_date: '2028-08-11', issue_price: 5334, original_subscriber: true }, [['buy', '2020-08-11', 40, 213360]]);
  plans.push({ id: 'sample-plan', holding_id: f1, type: 'sip', amount: 25000, day: 5, start_date: back(40), end_date: null, target_holding_id: null, active: 1 });
  await repo.db.batch([
    { sql: 'INSERT INTO profiles (id,name,relation,pan,residency,is_senior,home_currency,is_sample) VALUES (?,?,?,?,?,?,?,?)', rows: people.map((p) => [p.id, p.name, p.relation, p.pan, p.residency, p.is_senior, p.home_currency, 1]) },
    ...hs.map(holdingInsert), txInsert(ts),
    { sql: 'INSERT INTO plans (id,holding_id,type,amount,day,start_date,end_date,target_holding_id,active) VALUES (?,?,?,?,?,?,?,?,?)', rows: plans.map((p) => [p.id, p.holding_id, p.type, p.amount, p.day, p.start_date, p.end_date, p.target_holding_id, p.active]) },
    // Invented history, so the chart has something to show.
    { sql: 'INSERT INTO snapshots VALUES (?,?,?,?)', rows: Array.from({ length: 52 }, (_, i) => 52 - i).flatMap((w) => { const g = 1 - w * 0.0031 + Math.sin(w / 3.2) * 0.011, d = addDays(today, -7 * w); return [['sample-asha', d, Math.round(1.247e7 * g), Math.round(1.187e7 - w * 9000)], ['sample-papa', d, Math.round(7.07e6 * (1 - w * 0.0014 + Math.sin(w / 4) * 0.003)), Math.round(5.33e6 - w * 2900)]] as (string | number)[][]; }) },
  ]);
}
