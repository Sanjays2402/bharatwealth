import type { Database as SqlJsDb, SqlJsStatic } from 'sql.js';
import type { Database, Param, Stmt } from './database';

/** SQLite in WebAssembly: used by the browser preview and by tests, with the same SQL as the desktop app. */
export function wrapSqlJs(raw: SqlJsDb, onWrite?: () => void): Database {
  raw.run('PRAGMA foreign_keys = ON');
  return {
    async select<T>(sql: string, params: Param[] = []) {
      const st = raw.prepare(sql, params);
      const out: T[] = [];
      try { while (st.step()) out.push(st.getAsObject() as T); } finally { st.free(); }
      return out;
    },
    async batch(stmts: Stmt[]) {
      raw.run('BEGIN');
      try {
        for (const s of stmts) {
          const st = raw.prepare(s.sql);
          try { for (const r of s.rows ?? [[]]) st.run(r); } finally { st.free(); }
        }
        raw.run('COMMIT');
      } catch (e) { raw.run('ROLLBACK'); throw e; }
      onWrite?.();
    },
  };
}

const STORE = 'files', KEY = 'bharatwealth.db';
const idb = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('bharatwealth', 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
export async function openBrowserDb(): Promise<Database> {
  const [{ default: init }, { default: wasm }] = await Promise.all([import('sql.js'), import('sql.js/dist/sql-wasm.wasm?url')]);
  const SQL: SqlJsStatic = await init({ locateFile: () => wasm });
  const store = await idb();
  const saved = await new Promise<Uint8Array | undefined>((ok) => { const r = store.transaction(STORE).objectStore(STORE).get(KEY); r.onsuccess = () => ok(r.result); r.onerror = () => ok(undefined); });
  const raw = new SQL.Database(saved);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => { clearTimeout(timer); timer = undefined; const data = raw.export(); raw.run('PRAGMA foreign_keys = ON'); store.transaction(STORE, 'readwrite').objectStore(STORE).put(data, KEY); };
  window.addEventListener('pagehide', () => { if (timer) save(); });
  return wrapSqlJs(raw, () => { clearTimeout(timer); timer = setTimeout(save, 150); });
}
