import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { Database, Param, Stmt } from '../src/db/database';
import { MIGRATIONS } from '../src/db/migrations';

const APP = 'in.bharatwealth.desktop';
export const defaultDb = (): string => process.env.BHARATWEALTH_DB ?? join(process.platform === 'win32' ? process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming') : process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') : process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'), APP, 'bharatwealth.db');

/** Opens the app's own database. Never creates or upgrades one: only the app does that. */
export function openDb(file: string): Database & { close(): void } {
  if (!existsSync(file)) throw new Error(`No BharatWealth data at ${file}. Open the app once first.`);
  const raw = new DatabaseSync(file, { timeout: 5000, enableForeignKeyConstraints: true });
  const v = (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  if (v !== MIGRATIONS.length) { raw.close(); throw new Error(v < MIGRATIONS.length ? 'Open BharatWealth once to finish updating your data.' : 'This agent tool is older than the app. Use the one that came with it.'); }
  raw.exec('PRAGMA journal_mode = WAL');
  return wrap(raw);
}
export function wrap(raw: DatabaseSync): Database & { close(): void } {
  return {
    async select<T>(sql: string, params: Param[] = []) { return raw.prepare(sql).all(...(params as SQLInputValue[])).map((r) => ({ ...r })) as T[]; },
    async batch(stmts: Stmt[]) { raw.exec('BEGIN IMMEDIATE'); try { for (const s of stmts) { const st = raw.prepare(s.sql); for (const r of s.rows ?? [[]]) st.run(...(r as SQLInputValue[])); } raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; } },
    close: () => raw.close(),
  };
}
