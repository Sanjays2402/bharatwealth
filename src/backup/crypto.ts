import { USER_TABLES } from '../db/migrations';
import { MIGRATIONS } from '../db/migrations';
import type { Database, Param, Stmt } from '../db/database';

const ITER = 600_000;
export interface Envelope { app: 'BharatWealth'; format: 1; kdf: 'PBKDF2-SHA256'; iterations: number; salt: string; iv: string; data: string }
const b64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function key(pass: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const aad = new TextEncoder().encode('BharatWealth/1');
/** AES-256-GCM. There is no recovery: without the password the file cannot be read by anyone. */
export async function encrypt(plain: string, pass: string): Promise<string> {
  if (pass.length < 8) throw new Error('Use a password of at least 8 characters');
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, await key(pass, salt, ITER), new TextEncoder().encode(plain));
  const e: Envelope = { app: 'BharatWealth', format: 1, kdf: 'PBKDF2-SHA256', iterations: ITER, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(data)) };
  return JSON.stringify(e);
}
export async function decrypt(file: string, pass: string): Promise<string> {
  let e: Envelope;
  try { e = JSON.parse(file); } catch { throw new Error('This is not a BharatWealth export file'); }
  if (e?.app !== 'BharatWealth') throw new Error('This is not a BharatWealth export file');
  if (e.format !== 1) throw new Error('This file was made by a newer version of BharatWealth');
  if (!(e.iterations >= 100_000 && e.iterations <= 5_000_000)) throw new Error('This file is damaged');
  try {
    const iv = unb64(e.iv);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, await key(pass, unb64(e.salt), e.iterations), unb64(e.data)));
  } catch { throw new Error('Wrong password, or the file is damaged'); }
}

type Dump = { schema: number; exported_at: string; tables: Record<keyof typeof USER_TABLES, Record<string, Param>[]> };
export async function dump(db: Database): Promise<string> {
  const tables = {} as Dump['tables'];
  for (const [t, cols] of Object.entries(USER_TABLES)) tables[t as keyof typeof USER_TABLES] = await db.select(`SELECT ${cols.join(',')} FROM ${t}${t === 'settings' ? '' : ' ORDER BY rowid'}`.replace('snapshots ORDER BY rowid', 'snapshots').replace(/FROM settings$/, "FROM settings WHERE key NOT LIKE 'agent.%'"));
  return JSON.stringify({ schema: MIGRATIONS.length, exported_at: new Date().toISOString(), tables } satisfies Dump);
}
/** Replaces everything in one transaction, so a bad file leaves the current data untouched. */
export async function restore(db: Database, json: string): Promise<{ profiles: number; holdings: number; transactions: number }> {
  const d = JSON.parse(json) as Dump;
  if (!d.tables || !(d.schema <= MIGRATIONS.length)) throw new Error('This file was made by a newer version of BharatWealth');
  const names = Object.keys(USER_TABLES) as (keyof typeof USER_TABLES)[];
  const stmts: Stmt[] = [...names].reverse().map((t) => ({ sql: `DELETE FROM ${t}` }));
  for (const t of names) {
    const cols = USER_TABLES[t] as readonly string[], rows = (d.tables[t] ?? []).filter((r) => t !== 'settings' || !String(r.key).startsWith('agent.')); // a file can never switch agent access on
    // Column names come from this app's own list, never from the file.
    if (rows.length) stmts.push({ sql: `INSERT INTO ${t} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, rows: rows.map((r) => cols.map((c) => r[c] ?? (c === 'source' ? 'manual' : null))) });
  }
  await db.batch(stmts);
  return { profiles: d.tables.profiles.length, holdings: d.tables.holdings.length, transactions: d.tables.transactions.length };
}
