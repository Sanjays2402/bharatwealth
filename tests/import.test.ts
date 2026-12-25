import { describe, expect, it } from 'vitest';
import { parseCAS } from '../src/import/cas';
import { parseCSV, parseTable } from '../src/import/table';
import { pdfLines, PasswordNeeded } from '../src/import/read';

// Invented data in the layout of a CAMS / KFintech detailed statement.
const CAS = `Consolidated Account Statement
01-Apr-2024 To 31-Mar-2025
PPFAS Mutual Fund
Folio No: 12345678 / 0 PAN: ABCDE1234F KYC: OK PAN: OK
Asha Rao
PP001ZG-Parag Parikh Flexi Cap Fund - Direct Plan Growth (Non-Demat) - ISIN: INF879O01027(Advisor: DIRECT) Registrar : CAMS
Opening Unit Balance: 0.000
05-Apr-2024 Purchase - SIP - Instalment 1/120 9,999.50 130.000 76.9192 130.000
05-Apr-2024 *** Stamp Duty *** 0.50
06-May-2024 Purchase - SIP - Instalment 2/120 9,999.50 125.000 79.9960 255.000
06-May-2024 *** Stamp Duty *** 0.50
05-Jun-2024 Purchase - SIP - Instalment 3/120 9,999.50 120.000 83.3292 375.000
07-Jun-2024 Purchase - SIP - Instalment 3/120 - Rejection Reversal (9,999.50) (120.000) 83.3292 255.000
10-Jan-2025 Redemption - ELECTRONIC PAYMENT , less STT (4,000.00) (50.000) 80.0000 205.000
Closing Unit Balance: 205.000 NAV on 31-Mar-2025: INR 80.0000 Total Cost Value: 16,000.00 Market Value on 31-Mar-2025: INR 16,400.00
HDFC Mutual Fund
Folio No: 987 / 12 PAN: ABCDE1234F
HDGT-HDFC Balanced Advantage Fund - Regular Plan
- Growth ISIN: INF179K01830(Advisor: ARN-1) Registrar : CAMS
Opening Unit Balance: 10.000
05-Apr-2024 Switch-In - From HDFC Liquid 1,000.00 2.000 500.0000 12.000
Closing Unit Balance: 13.000 NAV on 31-Mar-2025: INR 500.0000`.split('\n');

describe('CAS reader', () => {
  const r = parseCAS(CAS);
  it('finds each scheme with its folio, ISIN and plan', () => {
    expect(r.drafts.map((d) => [d.folio, d.isin, d.details.plan, d.institution])).toEqual([['12345678', 'INF879O01027', 'direct', 'PPFAS Mutual Fund'], ['987/12', 'INF179K01830', 'regular', 'HDFC Mutual Fund']]);
    expect(r.drafts[0].name).toBe('Parag Parikh Flexi Cap Fund - Direct Plan Growth'); expect(r.drafts[1].name).toBe('HDFC Balanced Advantage Fund - Regular Plan - Growth');
  });
  it('reads SIPs, adds stamp duty, cancels bounced instalments', () => { expect(r.drafts[0].txs.map((t) => [t.type, t.units, t.fees])).toEqual([['sip', 130, 0.5], ['sip', 125, 0.5], ['sell', 50, 0]]); });
  it('reconciles against the printed closing balance', () => { expect(r.drafts[0].warnings).toEqual([]); expect(r.drafts[1].warnings.join(' ')).toMatch(/Opened with 10 units[\s\S]*12\.000 units but the statement says 13\.000/); });
  it('skips nothing silently', () => { expect(r.unread).toEqual([]); expect(parseCAS([...CAS.slice(0, 7), '05-Apr-2024 Something odd 12']).unread).toHaveLength(1); });
});

describe('spreadsheet reader', () => {
  it('reads a Zerodha-style holdings file', () => {
    const d = parseTable(parseCSV('"Instrument","Qty.","Avg. cost","LTP","Invested"\n"RELIANCE",10,"1,200.50",1300,"12,005"\n"NIFTYBEES",5,250,280,1250\nTotal,,,,13255'), '2026-01-01').drafts;
    expect(d).toHaveLength(2); expect(d[0]).toMatchObject({ kind: 'stock', symbol: 'RELIANCE.NS' }); expect(d[0].txs[0]).toMatchObject({ units: 10, price: 1200.5, amount: 12005, date: '2026-01-01' }); expect(d[0].warnings[0]).toMatch(/no purchase dates/);
  });
  it('reads a tradebook below a title block', () => {
    const d = parseTable(parseCSV('Client,AB1234\n\nSymbol,ISIN,Trade Date,Exchange,Trade Type,Quantity,Price\nTCS,INE467B01029,2025-04-01,BSE,buy,2,3500\nTCS,INE467B01029,2025-05-01,BSE,sell,1,3600'), 'x').drafts;
    expect(d[0].symbol).toBe('TCS.BO'); expect(d[0].txs.map((t) => [t.type, t.amount])).toEqual([['buy', 7000], ['sell', 3600]]);
  });
  it('reads fund transactions with folios', () => { expect(parseTable(parseCSV('Scheme Name,Transaction Type,Units,NAV,Amount,Date,Folio No\nX Flexi Cap Fund Direct Growth,PURCHASE,10,50,"₹500",05-04-2024,99'), 'x').drafts[0]).toMatchObject({ kind: 'mf', folio: '99', details: { plan: 'direct' } }); });
  it('reports rows it could not use', () => { expect(parseTable(parseCSV('Symbol,Qty\nTCS,5'), 'x').unread).toHaveLength(1); expect(() => parseTable([['a', 'b']], 'x')).toThrow(/heading row/); });
  it('handles quotes, commas and newlines in CSV', () => { expect(parseCSV('\uFEFFa,"b ""x"", c"\r\n"1\n2",3')).toEqual([['a', 'b "x", c'], ['1\n2', '3']]); });
});

describe('PDF text', () => {
  it('rebuilds lines from positioned text, whatever order it was drawn in', async () => {
    const s = 'BT /F 10 Tf 1 0 0 1 200 700 Tm (9,999.50) Tj ET BT /F 10 Tf 1 0 0 1 50 701 Tm (05-Apr-2024 Purchase) Tj ET BT /F 10 Tf 1 0 0 1 50 720 Tm (Folio No: 1) Tj ET';
    const objs = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>', `<</Length ${s.length}>>stream\n${s}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
    let pdf = '%PDF-1.4\n'; const off: number[] = [];
    objs.forEach((o, i) => { off.push(pdf.length); pdf += `${i + 1} 0 obj${o}endobj\n`; });
    const x = pdf.length; pdf += `xref\n0 6\n0000000000 65535 f \n${off.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
    expect(await pdfLines(new TextEncoder().encode(pdf))).toEqual(['Folio No: 1', '05-Apr-2024 Purchase 9,999.50']);
  });
  it('explains an unreadable file', async () => { await expect(pdfLines(new TextEncoder().encode('nope'))).rejects.toThrow(/could not be read/); expect(new PasswordNeeded(true).wrong).toBe(true); });
});
