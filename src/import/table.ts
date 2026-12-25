import { parseDate } from '../domain/dates';
import { parseAmount } from '../domain/money';
import { isDirectPlan } from '../live/amfi';
import type { TxType } from '../domain/types';
import type { ImportDraft, ParseResult } from './types';

export type Cell = string | number | Date | boolean | null | undefined;
/** Handles quotes, doubled quotes, line breaks inside quotes and a byte-order mark. */
export function parseCSV(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], f = '', q = false;
  const t = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
/** Column headings used by Zerodha, Groww, Upstox, Angel One, Dhan, ICICI Direct, HDFC Sec and MF platforms. */
const HEAD: Record<string, RegExp> = {
  isin: /^isin/i, name: /^(scheme ?name|stock ?name|company( name)?|security( name)?|scrip name|fund name|name)$/i,
  symbol: /^(instrument|symbol|trading ?symbol|stock symbol|ticker|nse symbol|scrip)$/i, units: /^(units?|qty\.?|quantity|quantity available|total quantity|net qty|closing units)$/i,
  avg: /^(avg\.? ?cost|average (buy )?price|avg\.? (buy )?price|average cost( price)?|buy (avg\.?|average)( price)?|avg trading price)$/i,
  price: /^(price|nav|rate|trade price)$/i, amount: /^(amount|value|trade value|transaction amount)$/i, invested: /^(invested( value| amount)?|buy value|investment( value)?|cost value)$/i,
  date: /^(date|trade ?date|transaction date|order date|purchase date)$/i, type: /^(type|trade ?type|transaction ?type|order type|buy\/sell|side)$/i, folio: /^folio( ?(no\.?|number))?$/i, exchange: /^exchange$/i,
};
const str = (c: Cell) => (c instanceof Date ? c.toISOString().slice(0, 10) : c == null ? '' : String(c).trim());
const num = (c: Cell) => (typeof c === 'number' ? c : parseAmount(str(c)));

export function parseTable(rows: Cell[][], assumedDate: string): ParseResult {
  let col: Partial<Record<keyof typeof HEAD, number>> = {}, start = -1;
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const c: typeof col = {};
    rows[i].forEach((cell, j) => { const s = str(cell).replace(/\s+/g, ' '); for (const [k, re] of Object.entries(HEAD)) if (c[k] == null && re.test(s)) { c[k] = j; break; } });
    if (c.units != null && (c.name != null || c.symbol != null || c.isin != null)) { col = c; start = i + 1; break; }
  }
  if (start < 0) throw new Error('Could not find a heading row with a name and a quantity column');
  const at = (r: Cell[], k: string) => (col[k] == null ? null : r[col[k]!]);
  const drafts = new Map<string, ImportDraft>(), unread: string[] = [], trades = col.date != null && col.type != null;
  for (const r of rows.slice(start)) {
    const name = str(at(r, 'name')) || str(at(r, 'symbol')), units = num(at(r, 'units'));
    if (!name || /^(grand )?total/i.test(name)) continue;
    if (!units) { unread.push(r.map(str).join(', ')); continue; }
    const isin = /^IN[A-Z0-9]{10}$/.exec(str(at(r, 'isin')))?.[0] ?? null, rawSym = str(at(r, 'symbol')).toUpperCase(), folio = str(at(r, 'folio')) || null;
    const isMf = isin?.startsWith('INF') && !rawSym ? true : folio != null || /\b(fund|direct plan|growth)\b/i.test(name);
    const symbol = !isMf && /^[A-Z0-9&-]+$/.test(rawSym) ? `${rawSym.replace(/-(EQ|BE)$/, '')}.${/bse/i.test(str(at(r, 'exchange'))) ? 'BO' : 'NS'}` : null;
    const key = [isin ?? name.toLowerCase(), folio].join('|');
    let d = drafts.get(key);
    if (!d) drafts.set(key, (d = { kind: isMf ? 'mf' : 'stock', name, isin, symbol, institution: null, folio, details: isMf ? { plan: isDirectPlan(name) ? 'direct' : 'regular' } : {}, txs: [], closingUnits: null, warnings: [] }));
    if (trades) {
      const date = parseDate(str(at(r, 'date'))), t = str(at(r, 'type')).toLowerCase();
      const type: TxType | null = /sell|redem|switch.?out|^s$/.test(t) ? 'sell' : /sip/.test(t) ? 'sip' : /buy|purchase|switch.?in|^b$/.test(t) ? 'buy' : null;
      const price = num(at(r, 'price')) ?? num(at(r, 'avg')), amount = num(at(r, 'amount')) ?? (price != null ? price * Math.abs(units) : null);
      if (!date || !type || amount == null) { unread.push(r.map(str).join(', ')); continue; }
      d.txs.push({ type, date, units: Math.abs(units), price: price ?? Math.abs(amount) / Math.abs(units), amount: Math.abs(amount), fees: 0, note: null });
    } else {
      const inv = num(at(r, 'invested')), avg = num(at(r, 'avg')) ?? (inv != null ? inv / units : null);
      if (avg == null) { unread.push(r.map(str).join(', ')); continue; }
      d.txs.push({ type: 'buy', date: assumedDate, units, price: avg, amount: inv ?? avg * units, fees: 0, note: 'Average cost from a holdings file; the purchase date is assumed' });
      if (!d.warnings.length) d.warnings.push('This file has no purchase dates, so returns and tax terms use the date you choose.');
    }
  }
  return { source: trades ? 'Transactions file' : 'Holdings file', drafts: [...drafts.values()].filter((d) => d.txs.length), unread };
}
