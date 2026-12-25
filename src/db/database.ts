import { MIGRATIONS } from './migrations';
export type Param = string | number | null;
/** One statement, run once per row of parameters. */
export interface Stmt { sql: string; rows?: Param[][] }
export interface Database {
  select<T>(sql: string, params?: Param[]): Promise<T[]>;
  /** All statements commit together or not at all. */
  batch(stmts: Stmt[]): Promise<void>;
}
export const one = (sql: string, ...params: Param[]): Stmt => ({ sql, rows: [params] });
export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function migrate(db: Database, beforeUpgrade?: () => Promise<unknown>): Promise<void> {
  const [{ user_version: from }] = await db.select<{ user_version: number }>('PRAGMA user_version');
  if (from > MIGRATIONS.length) throw new Error('This data was created by a newer version of BharatWealth. Please update the app.');
  if (from > 0 && from < MIGRATIONS.length) await beforeUpgrade?.();
  for (let v = from; v < MIGRATIONS.length; v++) await db.batch([...MIGRATIONS[v].map((sql) => ({ sql })), { sql: `PRAGMA user_version = ${v + 1}` }]);
}
