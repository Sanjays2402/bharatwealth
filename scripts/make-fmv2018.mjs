// One-off: builds src/data/fmv2018.json from the exchange and AMFI files for 31 January 2018.
// Shares use the day's HIGHEST price and funds use the NAV, as the grandfathering rule says.
import { readFileSync, writeFileSync } from 'node:fs';
const [nse, amfi] = process.argv.slice(2).map((f) => readFileSync(f, 'utf8')), stocks = {}, funds = {};
for (const l of nse.split(/\r?\n/).slice(1)) { const c = l.split(','); if (['EQ', 'BE'].includes(c[1]) && +c[3] > 0) stocks[c[0]] = +c[3]; }
for (const l of amfi.split(/\r?\n/)) { const c = l.split(';'); if (/^\d+$/.test(c[0]) && c[7]?.trim() === '31-Jan-2018' && +c[6] > 0) funds[c[0]] = +c[6]; }
writeFileSync('src/data/fmv2018.json', JSON.stringify({ date: '2018-01-31', source: 'NSE bhavcopy (day high) and AMFI NAV history', stocks, funds }));
console.log(Object.keys(stocks).length, 'shares', Object.keys(funds).length, 'funds');
