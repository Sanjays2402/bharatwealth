import type { Details, Kind } from '../domain/types';
import { RATES } from '../domain/valuation';
import { addMonths, todayIST } from '../domain/dates';

export type FieldType = 'text' | 'number' | 'pct' | 'date' | 'select' | 'check' | 'scheme' | 'symbol' | 'coin' | 'nps' | 'bond';
export interface Field { key: string; label: string; type?: FieldType; options?: [string, string][]; required?: boolean; help?: string; initial?: string | number | boolean; in?: 'details' | 'root'; wide?: boolean; list?: string[]; min?: number }
const scheme = (id: string) => RATES.small_savings.schemes.find((s) => s.id === id)!.rate;
const root = (key: string, label: string, x: Partial<Field> = {}): Field => ({ key, label, in: 'root', ...x });
const BANKS = ['State Bank of India', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak Mahindra Bank', 'Punjab National Bank', 'Bank of Baroda', 'Canara Bank', 'IDFC First Bank', 'Post Office', 'Bajaj Finance', 'Shriram Finance'];
const DEMAT = ['Zerodha', 'Groww', 'Upstox', 'Angel One', 'Dhan', 'ICICI Direct', 'HDFC Securities', 'Kotak Securities', 'SBI Securities'];
const joint: Field = { key: 'joint_holders', label: 'Joint holders', help: 'Names, if held jointly' };
const nominee: Field = { key: 'nominee', label: 'Nominee' };
const symbolField = (label: string): Field => root('symbol', label, { type: 'symbol', required: true, wide: true, help: 'Search by company, or type an NSE or BSE symbol such as TCS.NS' });
const demat = root('institution', 'Demat account', { list: DEMAT });
const deposit = (rate: number, months?: string): Field[] => [
  { key: 'principal', label: 'Amount invested (₹)', type: 'number', required: true, min: 1 }, { key: 'rate', label: 'Interest rate (% a year)', type: 'pct', required: true, initial: rate, help: 'Use the rate on your certificate; it stays fixed' },
  { key: 'start_date', label: 'Date invested', type: 'date', required: true }, ...(months ? [{ key: 'months', label: 'Term (months)', type: 'number', required: true, initial: months, min: 1 } as Field] : []), root('folio', 'Certificate or account no.'), joint, nominee,
];
export const CATEGORY: [string, string][] = [['large', 'Large cap'], ['mid', 'Mid cap'], ['small', 'Small cap'], ['large_mid', 'Large & mid cap'], ['flexi', 'Flexi cap'], ['multi', 'Multi cap'], ['index', 'Index fund'], ['elss', 'ELSS (tax saver)'], ['thematic', 'Sector, value or thematic'], ['hybrid_equity', 'Hybrid, mostly equity'], ['hybrid_balanced', 'Hybrid, balanced or multi asset'], ['hybrid_conservative', 'Hybrid, conservative'], ['arbitrage', 'Arbitrage'], ['debt', 'Debt'], ['liquid', 'Liquid or money market'], ['international_fof', 'International fund of funds'], ['gold_fof', 'Gold fund of funds'], ['silver_fof', 'Silver fund of funds']];

export const FIELDS: Record<Kind, Field[]> = {
  mf: [root('symbol', 'Fund', { type: 'scheme', required: true, wide: true, help: 'Search AMFI by fund name, or type the AMFI scheme code' }), { key: 'category', label: 'Category', type: 'select', options: CATEGORY, initial: 'flexi', help: 'Decides how gains are taxed' }, { key: 'plan', label: 'Plan', type: 'select', options: [['direct', 'Direct'], ['regular', 'Regular']], initial: 'direct' },
    root('institution', 'Fund house (AMC)'), root('folio', 'Folio number'), { key: 'expense_ratio', label: 'Expense ratio (%)', type: 'pct' }, { key: 'direct_expense_ratio', label: 'Direct plan expense ratio (%)', type: 'pct', help: 'Only for regular plans, to show what you pay extra' }, joint, nominee],
  stock: [symbolField('Company'), demat, { key: 'pledged', label: 'Pledged shares', type: 'number', help: 'Number pledged as margin or for a loan' }, joint, nominee],
  etf: [symbolField('ETF'), { key: 'etf_type', label: 'What it tracks', type: 'select', options: [['equity', 'Indian equity'], ['gold', 'Gold'], ['silver', 'Silver'], ['debt', 'Bonds'], ['international', 'International']], initial: 'equity', help: 'Decides how gains are taxed' }, demat, nominee],
  reit: [symbolField('REIT'), demat], invit: [symbolField('InvIT'), demat],
  fd: [root('institution', 'Bank or NBFC', { required: true, list: BANKS }), { key: 'principal', label: 'Amount deposited (₹)', type: 'number', required: true, min: 1 }, { key: 'rate', label: 'Interest rate (% a year)', type: 'pct', required: true }, { key: 'start_date', label: 'Start date', type: 'date', required: true }, { key: 'maturity_date', label: 'Maturity date', type: 'date', required: true },
    { key: 'payout', label: 'Interest', type: 'select', options: [['cumulative', 'Paid at maturity (cumulative)'], ['monthly', 'Paid monthly'], ['quarterly', 'Paid quarterly'], ['yearly', 'Paid yearly']], initial: 'cumulative' }, { key: 'account_type', label: 'Account type', type: 'select', options: [['resident', 'Resident'], ['nro', 'NRO'], ['nre', 'NRE'], ['fcnr', 'FCNR']], initial: 'resident', help: 'Changes how TDS works' },
    root('folio', 'FD number'), { key: 'is_nbfc', label: 'This is an NBFC or company deposit', type: 'check', help: 'Not covered by DICGC insurance' }, joint, nominee, { key: 'premature_note', label: 'Early withdrawal terms', wide: true, help: 'For example: 1% penalty after 7 days' }],
  rd: [root('institution', 'Bank or post office', { required: true, list: BANKS }), { key: 'monthly', label: 'Monthly deposit (₹)', type: 'number', required: true, min: 1 }, { key: 'rate', label: 'Interest rate (% a year)', type: 'pct', required: true, initial: scheme('rd') }, { key: 'start_date', label: 'First deposit', type: 'date', required: true }, { key: 'months', label: 'Term (months)', type: 'number', required: true, initial: 60, min: 1 }, { key: 'account_type', label: 'Account type', type: 'select', options: [['resident', 'Resident'], ['nro', 'NRO'], ['nre', 'NRE']], initial: 'resident' }, root('folio', 'Account number'), nominee],
  td: deposit(scheme('td5'), '60'), nsc: deposit(scheme('nsc')), kvp: deposit(scheme('kvp'), '115'), mis: deposit(scheme('mis')), scss: deposit(scheme('scss')),
  ssy: [{ key: 'open_date', label: 'Account opened', type: 'date', required: true }, { key: 'girl_name', label: "Girl's name" }, { key: 'opening_balance', label: 'Passbook balance (₹)', type: 'number', help: 'Optional. Start from a known balance instead of entering every old deposit' }, { key: 'opening_balance_date', label: 'Balance as of', type: 'date', help: 'Use a 31 March balance for the best accuracy' }, { key: 'future_yearly', label: 'Planned yearly deposit (₹)', type: 'number', help: 'Up to ₹1,50,000, used for the projection' }, root('institution', 'Bank or post office', { list: BANKS }), root('folio', 'Account number')],
  ppf: [{ key: 'open_date', label: 'Account opened', type: 'date', required: true }, { key: 'opening_balance', label: 'Passbook balance (₹)', type: 'number', help: 'Optional. Start from a known balance instead of entering every old deposit' }, { key: 'opening_balance_date', label: 'Balance as of', type: 'date', help: 'Use a 31 March balance for the best accuracy' }, { key: 'future_yearly', label: 'Planned yearly deposit (₹)', type: 'number', help: 'Up to ₹1,50,000, used for the projection' }, { key: 'maturity_date', label: 'Extended until', type: 'date', help: 'Only if you extended after 15 years' }, root('institution', 'Bank or post office', { list: BANKS }), root('folio', 'Account number'), nominee],
  epf: [{ key: 'balance_date', label: 'Passbook balance as of', type: 'date', required: true, help: 'Interest and contributions are added from here' }, { key: 'balance_employee', label: 'Your balance (₹)', type: 'number', required: true, min: 0 }, { key: 'balance_employer', label: 'Employer balance (₹)', type: 'number', required: true, min: 0 }, { key: 'monthly_employee', label: 'Your monthly share (₹)', type: 'number', help: 'Usually 12% of basic pay' }, { key: 'monthly_employer', label: 'Employer monthly EPF share (₹)', type: 'number', help: 'After the pension (EPS) part is taken out' }, { key: 'monthly_vpf', label: 'Voluntary PF per month (₹)', type: 'number' }, { key: 'retirement_date', label: 'Project until', type: 'date' }, root('institution', 'Employer'), root('folio', 'UAN or member ID'), nominee],
  nps: [{ key: 'tier', label: 'Tier', type: 'select', options: [['1', 'Tier 1 (retirement)'], ['2', 'Tier 2 (flexible)']], initial: '1' }, { key: 'sector', label: 'Subscriber', type: 'select', options: [['private', 'Private or individual'], ['government', 'Government employee']], initial: 'private', help: 'Exit rules differ' }, { key: 'pran', label: 'PRAN', help: 'Optional' }, nominee, root('institution', 'Pension fund manager'), { key: 'contributed', label: 'Total contributed (₹)', type: 'number', required: true, min: 0 }, { key: 'balance', label: 'Current balance (₹)', type: 'number', help: 'Used unless you add units below' }, { key: 'balance_date', label: 'Balance as of', type: 'date' },
    { key: 'e', label: 'E: equity (%)', type: 'pct', initial: 75 }, { key: 'c', label: 'C: corporate bonds (%)', type: 'pct', initial: 15 }, { key: 'g', label: 'G: government bonds (%)', type: 'pct', initial: 10 }, { key: 'a', label: 'A: alternatives (%)', type: 'pct', initial: 0 },
    ...(['e', 'c', 'g', 'a'] as const).flatMap((c): Field[] => [{ key: `${c}_code`, label: `Scheme ${c.toUpperCase()} for daily NAV`, type: 'nps', help: 'Optional' }, { key: `${c}_units`, label: `Scheme ${c.toUpperCase()} units`, type: 'number' }])],
  gold: [root('name', 'Description', { required: true, initial: 'Gold' }), { key: 'purity', label: 'Purity', type: 'select', options: [['24', '24K'], ['22', '22K'], ['18', '18K'], ['14', '14K']], initial: '24' }, { key: 'form', label: 'Form', type: 'select', options: [['coin', 'Coin or bar'], ['jewellery', 'Jewellery'], ['digital', 'Digital gold']], initial: 'coin' }, root('institution', 'Kept at')],
  silver: [root('name', 'Description', { required: true, initial: 'Silver' }), root('institution', 'Kept at')],
  sgb: [root('name', 'Series', { required: true, initial: 'SGB ', help: 'For example SGB 2023-24 Series III' }), root('symbol', 'NSE code', { type: 'bond', help: 'Such as SGBAUG28V. Gives the real closing price; without it the value follows the gold rate' }), { key: 'maturity_date', label: 'Maturity date', type: 'date', help: '8 years after issue' }, { key: 'issue_price', label: 'Issue price (₹ a gram)', type: 'number', help: 'Interest of 2.5% a year is paid on this' }, { key: 'original_subscriber', label: 'I bought this at issue, not on the exchange', type: 'check', initial: true, help: 'Redemption at maturity is tax free only for original buyers' }, root('institution', 'Held at', { list: DEMAT }), nominee],
  crypto: [root('symbol', 'Coin', { type: 'coin', required: true, wide: true }), root('institution', 'Exchange or wallet')],
  real_estate: [root('name', 'Property', { required: true, wide: true }), { key: 'purchase_price', label: 'Purchase price (₹)', type: 'number', required: true, min: 1 }, { key: 'purchase_date', label: 'Purchase date', type: 'date' }, { key: 'other_costs', label: 'Stamp duty and other costs (₹)', type: 'number' }, { key: 'current_value', label: 'Value today (₹)', type: 'number', help: 'Your own estimate' }, { key: 'value_date', label: 'Valued on', type: 'date' }, { key: 'loan_outstanding', label: 'Loan outstanding (₹)', type: 'number', help: 'Taken off your net worth' }, { key: 'ownership_pct', label: 'Your share (%)', type: 'pct', initial: 100 }, joint],
  bond: [root('name', 'Bond', { required: true, wide: true, help: 'Corporate bonds, G-Secs, T-bills, NCDs' }), root('institution', 'Issuer'), { key: 'principal', label: 'Face value (₹)', type: 'number', required: true, min: 1 }, { key: 'cost', label: 'Price you paid (₹)', type: 'number', help: 'If different from face value' }, { key: 'rate', label: 'Coupon (% a year)', type: 'pct', required: true }, { key: 'payout', label: 'Coupon paid', type: 'select', options: [['yearly', 'Yearly'], ['half_yearly', 'Every six months'], ['quarterly', 'Quarterly'], ['monthly', 'Monthly'], ['cumulative', 'At maturity']], initial: 'yearly' }, { key: 'start_date', label: 'Date bought', type: 'date', required: true }, { key: 'maturity_date', label: 'Maturity date', type: 'date', required: true }, { key: 'current_value', label: 'Market value today (₹)', type: 'number', help: 'Optional' }, { key: 'value_date', label: 'Valued on', type: 'date' }],
  savings: [root('institution', 'Bank', { required: true, list: BANKS }), { key: 'account_type', label: 'Account type', type: 'select', options: [['resident', 'Resident savings'], ['nre', 'NRE (repatriable, tax free)'], ['nro', 'NRO (income earned in India)'], ['fcnr', 'FCNR'], ['rfc', 'RFC']], initial: 'resident' }, { key: 'balance', label: 'Balance (₹)', type: 'number', required: true, min: 0 }, { key: 'balance_date', label: 'Balance as of', type: 'date', required: true }, root('folio', 'Account number'), joint, nominee],
  ulip: [root('name', 'Policy', { required: true, wide: true }), root('institution', 'Insurer'), root('folio', 'Policy number'), { key: 'premium', label: 'Premium (₹)', type: 'number', required: true, min: 1 }, { key: 'frequency', label: 'Paid', type: 'select', options: [['yearly', 'Yearly'], ['half_yearly', 'Every six months'], ['quarterly', 'Quarterly'], ['monthly', 'Monthly']], initial: 'yearly' }, { key: 'pay_years', label: 'Years of premium', type: 'number', required: true, min: 1 }, { key: 'start_date', label: 'Policy started', type: 'date', required: true }, { key: 'current_value', label: 'Fund value today (₹)', type: 'number', required: true, min: 0 }, { key: 'value_date', label: 'Fund value as of', type: 'date' }, { key: 'sum_assured', label: 'Life cover (₹)', type: 'number' }, nominee, { key: 'maturity_date', label: 'Policy ends', type: 'date' }],
  chit: [root('name', 'Chit', { required: true, wide: true, initial: 'Chit fund' }), root('institution', 'Chit company or foreman'), { key: 'monthly', label: 'Monthly instalment (₹)', type: 'number', required: true, min: 1 }, { key: 'months', label: 'Number of months', type: 'number', required: true, min: 1 }, { key: 'start_date', label: 'First instalment', type: 'date', required: true }, { key: 'prize_date', label: 'Prize taken on', type: 'date', help: 'Leave empty until you win the auction' }, { key: 'prize_amount', label: 'Prize received (₹)', type: 'number' }, { key: 'registered', label: 'Registered under the Chit Funds Act', type: 'check' }],
  other: [root('name', 'Name', { required: true, wide: true, help: 'Unlisted shares, loans you gave, and anything else' }), root('institution', 'Institution'), { key: 'principal', label: 'Amount invested (₹)', type: 'number', required: true, min: 0 }, { key: 'start_date', label: 'Date invested', type: 'date' }, { key: 'current_value', label: 'Value today (₹)', type: 'number' }, { key: 'value_date', label: 'Valued on', type: 'date' }, { key: 'maturity_date', label: 'Maturity date', type: 'date' }],
};
export type Values = Record<string, string | boolean>;
export const initialValues = (kind: Kind): Values => Object.fromEntries(FIELDS[kind].map((f) => [f.key, typeof f.initial === 'boolean' ? f.initial : f.type === 'check' ? false : String(f.initial ?? '')]));

/** Checks one form. Returns messages by field; an empty object means it can be saved. */
export function validate(kind: Kind, v: Values, today = todayIST()): Record<string, string> {
  const e: Record<string, string> = {}, num = (k: string) => Number(v[k]);
  for (const f of FIELDS[kind]) {
    const x = v[f.key];
    if (f.type === 'check') continue;
    if (!String(x ?? '').trim()) { if (f.required) e[f.key] = 'Needed'; continue; }
    if (f.type === 'number' || f.type === 'pct') {
      if (!Number.isFinite(num(f.key)) || num(f.key) < (f.min ?? 0)) e[f.key] = f.min ? 'Enter a number above zero' : 'Enter a number';
      else if (f.type === 'pct' && num(f.key) > 100) e[f.key] = 'Cannot be above 100';
    }
  }
  if ((kind === 'fd' || kind === 'bond') && v.start_date && v.maturity_date && v.maturity_date <= v.start_date) e.maturity_date = 'Must be after the start date';
  for (const k of ['start_date', 'open_date', 'balance_date', 'opening_balance_date', 'purchase_date', 'value_date', 'prize_date']) if (v[k] && String(v[k]) > today && !e[k]) e[k] = 'Cannot be in the future';
  if ((kind === 'ppf' || kind === 'ssy') && num('future_yearly') > 150000) e.future_yearly = 'The limit is ₹1,50,000 a year';
  if ((kind === 'ppf' || kind === 'ssy') && num('opening_balance') > 0 && !v.opening_balance_date) e.opening_balance_date = 'Needed with a balance';
  if (kind === 'nps') { const s = ['e', 'c', 'g', 'a'].reduce((a, k) => a + (num(k) || 0), 0); if (Math.abs(s - 100) > 0.5) e.a = `E, C, G and A add up to ${s}%, not 100%`; }
  if (kind === 'scss' && num('principal') > 3000000) e.principal = 'The limit is ₹30,00,000';
  return e;
}
export function toRecord(kind: Kind, v: Values): { root: Record<string, string | null>; details: Details } {
  const r: Record<string, string | null> = {}, d: Details = {};
  for (const f of FIELDS[kind]) {
    const x = v[f.key], s = typeof x === 'string' ? x.trim() : x;
    if (f.in === 'root') r[f.key] = (s as string) || null;
    else if (f.type === 'check') d[f.key] = !!x;
    else if (s !== '' && s != null) d[f.key] = f.type === 'number' || f.type === 'pct' ? Number(s) : s;
  }
  return { root: r, details: d };
}
export function autoName(kind: Kind, v: Values, picked: string | null): string {
  if (picked) return picked;
  if (v.name) return String(v.name).trim();
  const inst = String(v.institution ?? '').trim();
  switch (kind) {
    case 'fd': return `${inst} FD`; case 'rd': return `${inst} RD`; case 'nps': return `NPS Tier ${v.tier}`; case 'epf': return inst ? `EPF, ${inst}` : 'EPF';
    case 'ssy': return v.girl_name ? `Sukanya Samriddhi, ${v.girl_name}` : 'Sukanya Samriddhi'; case 'ppf': return inst ? `PPF, ${inst}` : 'PPF';
    case 'td': return `Post Office TD, ${v.months} months`; case 'nsc': return 'NSC'; case 'kvp': return 'KVP'; case 'mis': return 'Post Office MIS'; case 'scss': return 'SCSS';
    case 'savings': return `${inst} ${v.account_type === 'resident' ? 'savings' : String(v.account_type).toUpperCase()}`;
    default: return String(v.symbol ?? '').toUpperCase();
  }
}
export const elssUnlock = (buy: string) => addMonths(buy, 36);
