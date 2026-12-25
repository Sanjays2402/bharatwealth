import { parseDate } from '../domain/dates';
import { parseAmount } from '../domain/money';
import { isDirectPlan } from '../live/amfi';
import type { ParseResult } from './types';

const qp = (s: string) => { const bytes: number[] = []; const t = s.replace(/=\r?\n/g, ''); for (let i = 0; i < t.length; i++) { if (t[i] === '=' && /^[0-9A-F]{2}$/i.test(t.slice(i + 1, i + 3))) { bytes.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; } else bytes.push(...new TextEncoder().encode(t[i])); } return new TextDecoder().decode(new Uint8Array(bytes)); };
const strip = (h: string) => h.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<\/(tr|p|div|li|h\d)>|<br\s*\/?>/gi, '\n').replace(/<\/t[dh]>/gi, ' : ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#8377;/g, '₹');
/** Pulls readable text out of an .eml file; plain text passes through. */
export function emailText(raw: string, depth = 0): string {
  const cut = raw.search(/\r?\n\r?\n/), head = cut < 0 ? '' : raw.slice(0, cut).replace(/\r?\n[ \t]+/g, ' ');
  if (depth > 5 || !/^(content-type|from|mime-version|received|return-path|subject|date|to):/im.test(head)) return /<html|<table/i.test(raw) ? strip(raw) : raw;
  let body = raw.slice(cut).replace(/^\s+/, '');
  const b = /content-type:\s*multipart\/[^;]+;[^\n]*boundary="?([^";\n]+)"?/i.exec(head);
  if (b) { const parts = body.split('--' + b[1].trim()).slice(1).filter((p) => !p.startsWith('--')).map((p) => p.replace(/^\r?\n/, '')); return emailText(parts.find((p) => /content-type:\s*text\/plain/i.test(p.slice(0, 500))) ?? parts[0] ?? '', depth + 1); }
  const enc = /content-transfer-encoding:\s*(\S+)/i.exec(head)?.[1].toLowerCase();
  if (enc === 'base64') { try { body = new TextDecoder().decode(Uint8Array.from(atob(body.replace(/\s/g, '')), (c) => c.charCodeAt(0))); } catch { return ''; } } else if (enc === 'quoted-printable') body = qp(body);
  return /content-type:\s*text\/html/i.test(head) || /<html|<table/i.test(body) ? strip(body) : body;
}
const pick = (t: string, label: string) => new RegExp(`(?:^|\\n)[ \\t*•-]*(?:${label})[ \\t]*[:\\-–][ \\t:]*([^\\n]+)`, 'i').exec(t)?.[1].replace(/[\s:]+$/, '').trim() ?? null;
/** Mutual fund allotment and redemption emails with "Label: value" lines. Anything less certain is refused, never guessed. */
export function parseEmail(raw: string): ParseResult {
  const t = emailText(raw).replace(/[ \t\u00a0]+/g, ' ').replace(/\r/g, '');
  const name = pick(t, 'scheme(?: name)?|fund(?: name)?'), folio = pick(t, 'folio(?: (?:no|number))?\\.?'), num = (l: string) => { const m = /[\d,]*\.?\d+/.exec(pick(t, l) ?? ''); return m ? parseAmount(m[0]) : null; };
  const amount = num('(?:net |gross |transaction |purchase |redemption |sip )?amount(?: \\([^)]*\\))?'), units = num('(?:no\\.? of )?units(?: allotted| redeemed)?'), nav = num('(?:applicable |purchase )?nav(?: \\([^)]*\\))?'), stamp = num('stamp duty');
  const date = parseDate((pick(t, '(?:nav |transaction |allotment |purchase |processed )?date') ?? '').replace(/,/g, '')), kind = pick(t, 'transaction(?: type)?|type') ?? t.slice(0, 1500);
  const missing = [!name && 'scheme name', !(units! > 0) && 'units', !(amount! > 0) && 'amount', !date && 'date'].filter(Boolean);
  if (missing.length) throw new Error(`This email could not be read safely: no ${missing.join(', ')} found`);
  const out = /redem|withdraw|switch.?out/i.test(kind), isin = /\bINF[A-Z0-9]{9}\b/.exec(t)?.[0] ?? null;
  return { source: 'Email', unread: [], drafts: [{ kind: 'mf', name: name!, isin, symbol: null, institution: null, folio: folio?.split(' ')[0] ?? null, details: { plan: isDirectPlan(name!) ? 'direct' : 'regular' }, closingUnits: null, warnings: isin ? [] : ['No ISIN in the email, so choose the right fund after importing for its price to update.'],
    txs: [{ type: out ? 'sell' : /\bsip\b|systematic/i.test(kind) ? 'sip' : 'buy', date: date!, units, price: nav ?? amount! / units!, amount: amount!, fees: stamp ?? 0, note: 'From an email' }] }] };
}
