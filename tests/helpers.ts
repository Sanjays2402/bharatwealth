import initSqlJs from 'sql.js';
import { migrate } from '../src/db/database';
import { wrapSqlJs } from '../src/db/sqljs';
import { Repo } from '../src/db/repo';
import type { Holding } from '../src/domain/types';
export async function memoryRepo() { const SQL = await initSqlJs(); const db = wrapSqlJs(new SQL.Database()); await migrate(db); return new Repo(db); }
export const person = { id: 'p1', name: 'Asha', relation: 'Self', pan: 'ABCDE1234F', residency: 'resident' as const, is_senior: 0, home_currency: 'INR', is_sample: 0 };
export const mk = (id: string, kind: Holding['kind'], symbol: string | null, details: Holding['details'] = {}): Holding => ({ id, profile_id: 'p1', kind, name: id, symbol, institution: null, folio: null, details, notes: null, created_at: '' });
