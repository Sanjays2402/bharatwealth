/** Keeps identity and account numbers from leaving through any agent channel. Applied to every response in one place. */
const SECRET = new Set(['pan', 'folio', 'pran', 'uan', 'account_number', 'card_number', 'aadhaar', 'dp_id', 'client_id']);
const OPAQUE = /^(id|.*_ids?|symbol|isin|code|key|.*_at|date|.*_date|as_of|cursor|url)$/;
export const last4 = (s: string) => (s.startsWith('••••') ? s : '••••' + s.replace(/\s/g, '').slice(-4));
/** Catches the same numbers typed into names or notes: PANs, and any run of 9 or more digits. */
export const scrub = (s: string) => s.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, last4).replace(/(?<![\w.])\d(?:[ -]?\d){8,}(?![\w.])/g, last4);
export function mask<T>(v: T, key = ''): T {
  if (typeof v === 'string') return (SECRET.has(key) ? (v ? last4(v) : v) : OPAQUE.test(key) ? v : scrub(v)) as T;
  if (typeof v === 'number' && SECRET.has(key)) return last4(String(v)) as T;
  if (Array.isArray(v)) return v.map((x) => mask(x, key)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mask(x, k)])) as T;
  return v;
}
export const isMasked = (v: unknown): boolean => (typeof v === 'string' ? v.includes('••••') : !!v && typeof v === 'object' && Object.values(v).some(isMasked));
