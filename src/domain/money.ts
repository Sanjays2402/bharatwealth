export interface CurrencyInfo { code: string; name: string; symbol: string; decimals?: number }
export const CURRENCIES: CurrencyInfo[] = [
  ['INR', 'Indian rupee', '₹'], ['USD', 'US dollar', '$'], ['AED', 'UAE dirham', 'AED '], ['SGD', 'Singapore dollar', 'S$'],
  ['GBP', 'British pound', '£'], ['EUR', 'Euro', '€'], ['AUD', 'Australian dollar', 'A$'], ['CAD', 'Canadian dollar', 'C$'],
  ['JPY', 'Japanese yen', 'JP¥', 0], ['SAR', 'Saudi riyal', 'SAR '], ['QAR', 'Qatari riyal', 'QAR '], ['OMR', 'Omani rial', 'OMR ', 3],
  ['KWD', 'Kuwaiti dinar', 'KWD ', 3], ['BHD', 'Bahraini dinar', 'BHD ', 3], ['CHF', 'Swiss franc', 'CHF '], ['NZD', 'New Zealand dollar', 'NZ$'],
  ['HKD', 'Hong Kong dollar', 'HK$'], ['CNY', 'Chinese yuan', 'CN¥'], ['MYR', 'Malaysian ringgit', 'RM '], ['THB', 'Thai baht', '฿'],
  ['IDR', 'Indonesian rupiah', 'Rp ', 0], ['KRW', 'South Korean won', '₩', 0], ['PHP', 'Philippine peso', '₱'], ['VND', 'Vietnamese dong', '₫', 0],
  ['SEK', 'Swedish krona', 'SEK '], ['NOK', 'Norwegian krone', 'NOK '], ['DKK', 'Danish krone', 'DKK '], ['PLN', 'Polish zloty', 'zł '],
  ['CZK', 'Czech koruna', 'CZK '], ['ZAR', 'South African rand', 'R '], ['KES', 'Kenyan shilling', 'KSh '], ['NGN', 'Nigerian naira', '₦'],
  ['BRL', 'Brazilian real', 'R$'], ['MXN', 'Mexican peso', 'MX$'], ['ILS', 'Israeli shekel', '₪'], ['TRY', 'Turkish lira', '₺'],
  ['LKR', 'Sri Lankan rupee', 'LKR '], ['NPR', 'Nepalese rupee', 'NPR '], ['BDT', 'Bangladeshi taka', '৳'], ['MUR', 'Mauritian rupee', 'MUR '],
].map(([code, name, symbol, decimals]) => ({ code, name, symbol, decimals }) as CurrencyInfo);
export const CURRENCY = new Map(CURRENCIES.map((c) => [c.code, c]));

/** 1187239 → "11,87,239": last three digits, then pairs. */
export function groupIndian(intDigits: string): string {
  if (intDigits.length <= 3) return intDigits;
  return intDigits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + intDigits.slice(-3);
}
const groupWestern = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export interface FormatOptions { decimals?: number; compact?: boolean; sign?: boolean }
export function formatNumber(n: number, decimals = 0, indian = true): string {
  if (!Number.isFinite(n)) return '–';
  const [i, f] = Math.abs(n).toFixed(decimals).split('.');
  const zero = Number(i) === 0 && !Number(f ?? 0);
  return (n < 0 && !zero ? '−' : '') + (indian ? groupIndian(i) : groupWestern(i)) + (f ? '.' + f : '');
}
/** `amount` is already in `currency`. INR always uses lakh/crore grouping. */
export function formatMoney(amount: number, currency = 'INR', o: FormatOptions = {}): string {
  if (!Number.isFinite(amount)) return '–';
  const info = CURRENCY.get(currency) ?? { code: currency, name: currency, symbol: currency + ' ' };
  const inr = currency === 'INR';
  const abs = Math.abs(amount);
  let body: string;
  if (o.compact && abs >= (inr ? 1e5 : 1e4)) {
    const steps: [number, string][] = inr ? [[1e7, ' Cr'], [1e5, ' L']] : [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
    // Pick the unit after rounding, so 99,99,999 reads "1.00 Cr" and not "100.00 L".
    const [div, suffix] = steps.find(([d]) => abs / d >= 0.99995) ?? steps[steps.length - 1];
    body = formatNumber(abs / div, 2, inr) + suffix;
  } else {
    body = formatNumber(abs, o.decimals ?? (inr ? 0 : info.decimals ?? 2), inr);
  }
  const isZero = !/[1-9]/.test(body);
  const sign = isZero ? '' : amount < 0 ? '−' : o.sign ? '+' : '';
  return sign + info.symbol + body;
}
export const formatPct = (x: number | null | undefined, decimals = 2, sign = true): string =>
  x == null || !Number.isFinite(x) ? '–' : `${x < 0 ? '−' : sign && x > 0 ? '+' : ''}${Math.abs(x * 100).toFixed(decimals)}%`;

/** Accepts "₹11,87,239.50", "(1,200.00)", "-5" and returns a number, or null. */
export function parseAmount(s: string | number | null | undefined): number | null {
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  if (!s) return null;
  const neg = /^\s*\(.*\)\s*$/.test(s) || /^\s*[-−]/.test(s);
  const t = s.replace(/₹|Rs\.?|INR|[,\s()−-]/gi, '');
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
  return neg ? -Number(t) : Number(t);
}
