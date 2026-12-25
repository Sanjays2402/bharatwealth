import { isTauri, migrate, type Database, type Param, type Stmt } from './database';

export interface BackupFile { name: string; created: number; size: number }
/** Things only the desktop shell can do. Null in the browser preview. */
export interface NativeBackups { create(reason: string): Promise<string>; list(): Promise<BackupFile[]>; restore(name: string): Promise<void>; reveal(): Promise<string> }

export async function openDatabase(): Promise<{ db: Database; backups: NativeBackups | null }> {
  if (!isTauri()) {
    const db = await (await import('./sqljs')).openBrowserDb();
    await migrate(db);
    return { db, backups: null };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const db: Database = {
    select: <T>(sql: string, params: Param[] = []) => invoke<T[]>('db_select', { sql, params }),
    batch: (stmts: Stmt[]) => invoke('db_batch', { stmts: stmts.map((s) => ({ sql: s.sql, rows: s.rows ?? [[]] })) }),
  };
  const backups: NativeBackups = {
    create: (reason) => invoke('backup_create', { reason }), list: () => invoke('backup_list'),
    restore: (name) => invoke('backup_restore', { name }), reveal: () => invoke('backup_dir'),
  };
  await migrate(db, () => backups.create('before-upgrade'));
  return { db, backups };
}
