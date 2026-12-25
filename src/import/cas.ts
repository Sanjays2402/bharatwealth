import { parseDate } from '../domain/dates';
import { parseAmount } from '../domain/money';
import { isDirectPlan } from '../live/amfi';
import type { TxType } from '../domain/types';
import type { DraftTx, ImportDraft, ParseResult } from './types';

const NUM = String.raw`\(?-?[\d,]+\.\d+\)?`;
const TX = new RegExp(String.raw`^(\d{2}-[A-Za-z]{3}-\d{4})\s+(.+?)\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(${NUM})$`);
/** Stamp duty, STT and tax lines have a single amount and no units. */
const CHARGE = new RegExp(String.raw`^(\d{2}-[A-Za-z]{3}-\d{4})\s+\*{0,3}\s*(.*?(?:stamp duty|STT|TDS).*?)\s*\*{0,3}\s+(${NUM})$`, 'i');
const PAYOUT = new RegExp(String.raw`^(\d{2}-[A-Za-z]{3}-\d{4})\s+(.*(?:dividend|IDCW).*?)\s+(${NUM})$`, 'i');

function classify(desc: string, units: number): TxType {
  const d = desc.toLowerCase(), out = units < 0;
  if (/switch|s\s*t\s*p|systematic transfer/.test(d)) return out ? 'switch_out' : 'switch_in';
  if (out) return /swp|systematic withdrawal/.test(d) ? 'swp' : 'sell';
  if (/\bsip\b|systematic|instal/.test(d)) return 'sip';
  return 'buy';
}
/**
 * Reads the text of a CAMS / KFintech consolidated account statement (detailed version).
 * Every scheme's transactions are re-added and compared with the printed closing balance;
 * any mismatch is reported instead of being quietly accepted.
 */
export function parseCAS(lines: string[]): ParseResult {
  if (/\b(NSDL|CDSL)\b/.test(lines.slice(0, 80).join(' ')) && !lines.some((l) => /Closing Unit Balance/i.test(l))) throw new Error('This is the NSDL or CDSL demat statement, which has no transaction history. Ask CAMS or KFintech for the detailed mutual fund statement, and use a tradebook from your broker for shares.');
  const drafts: ImportDraft[] = [], unread: string[] = [];
  let folio: string | null = null, amc: string | null = null, cur: ImportDraft | null = null, opening = 0, header = '';
  const finish = (closing: number | null) => {
    if (!cur) return;
    const sum = opening + cur.txs.reduce((s, t) => s + (['sell', 'swp', 'switch_out'].includes(t.type) ? -(t.units ?? 0) : t.units ?? 0), 0);
    cur.closingUnits = closing;
    if (opening > 0) cur.warnings.push(`Opened with ${opening} units from before this statement. Their cost is unknown, so download a statement from the first investment.`);
    if (closing != null && Math.abs(sum - closing) > 0.01) cur.warnings.push(`Transactions add up to ${sum.toFixed(3)} units but the statement says ${closing.toFixed(3)}.`);
    if (cur.txs.length || (closing ?? 0) > 0) drafts.push(cur);
    cur = null; opening = 0;
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    let m = /^Folio No\s*:\s*([\w/ -]+?)(?:\s+(?:PAN|KYC)\b.*)?$/i.exec(line);
    if (m) { finish(null); folio = m[1].replace(/\s*\/\s*0*$/, '').replace(/\s+/g, ''); header = ''; continue; }
    if (/Mutual Fund$/i.test(line) && line.length < 80) { amc = line; continue; }
    // A long scheme name wraps, so the ISIN may be on the line after the scheme code.
    m = /ISIN\s*:?\s*(IN[A-Z0-9]{10})/i.exec(line);
    if (m || (!cur && /^[A-Z0-9]{2,12}-\S/.test(line) && !TX.test(line))) {
      if (!m) { header = line; continue; }
      finish(null);
      const full = (header && !line.startsWith(header) ? header + ' ' + line : line);
      header = '';
      const name = full.slice(0, full.search(/\s*-?\s*ISIN/i)).replace(/^[A-Z0-9]{2,12}-/, '').replace(/\((?:Non-)?Demat\)/i, '').replace(/\s*-\s*$/, '').trim();
      cur = { kind: 'mf', name, isin: m[1].toUpperCase(), symbol: null, institution: amc, folio, details: { plan: isDirectPlan(name) ? 'direct' : 'regular' }, txs: [], closingUnits: null, warnings: [] };
      continue;
    }
    if (!cur) continue;
    m = new RegExp(String.raw`Opening Unit Balance\s*:?\s*(${NUM})`, 'i').exec(line);
    if (m) opening = parseAmount(m[1]) ?? 0;
    const close = new RegExp(String.raw`Closing Unit Balance\s*:?\s*(${NUM})`, 'i').exec(line);
    if (close) { finish(parseAmount(close[1])); continue; }
    if (m) continue;
    m = TX.exec(line);
    if (m) {
      const [amount, units, price] = [m[3], m[4], m[5]].map((x) => parseAmount(x)!), date = parseDate(m[1])!;
      const t: DraftTx = { type: classify(m[2], units), date, units: Math.abs(units), price, amount: Math.abs(amount), fees: 0, note: m[2].replace(/\*+/g, '').trim() };
      if (/revers|reject/i.test(m[2])) {
        // A bounced instalment: cancel the purchase it reverses rather than booking a sale.
        const i = cur.txs.findLastIndex((x) => Math.abs((x.units ?? 0) - Math.abs(units)) < 0.0005 && x.type !== t.type);
        if (i >= 0) { cur.txs.splice(i, 1); continue; }
        cur.warnings.push(`Reversal on ${m[1]} could not be matched to a purchase.`);
      }
      cur.txs.push(t); continue;
    }
    m = CHARGE.exec(line);
    if (m) { const date = parseDate(m[1]), t = cur.txs.findLast((x) => x.date === date); if (t) t.fees += Math.abs(parseAmount(m[3]) ?? 0); continue; }
    m = PAYOUT.exec(line);
    if (m && !/reinvest/i.test(m[2])) { cur.txs.push({ type: 'dividend', date: parseDate(m[1])!, units: null, price: null, amount: Math.abs(parseAmount(m[3]) ?? 0), fees: 0, note: m[2] }); continue; }
    if (/^\d{2}-[A-Za-z]{3}-\d{4}\b/.test(line) && !/^\d{2}-[A-Za-z]{3}-\d{4}\s+(to|\*\*\*)/i.test(line)) unread.push(line);
  }
  finish(null);
  return { source: 'Consolidated account statement', drafts, unread };
}
