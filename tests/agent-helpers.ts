import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { wrap } from '../agent/db';
import { migrate } from '../src/db/database';
import { Repo } from '../src/db/repo';
import { createToken, Gate, type Caller, type Confirm } from '../src/agent/gate';
import type { Level } from '../src/agent/types';
import { person } from './helpers';

/** A real SQLite file, set up the way the app would, with agent access on. */
export async function world(o: { enabled?: boolean; confirm?: Confirm; clock?: () => number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bw-test-')), file = join(dir, 'bharatwealth.db'), raw = new DatabaseSync(file, { enableForeignKeyConstraints: true }); raw.exec('PRAGMA journal_mode = WAL');
  const db = wrap(raw), repo = new Repo(db); await migrate(db); await repo.saveProfile(person);
  if (o.enabled !== false) await repo.setSetting('agent.enabled', true);
  await repo.setSetting('agent.confirm', o.confirm ?? 'never');
  const gate = new Gate(repo, o.clock), tokens = {} as Record<Level, string>;
  for (const l of ['read', 'create', 'full'] as const) tokens[l] = await createToken(repo, `${l} token`, l);
  const as = (l: Level | null, channel: Caller['channel'] = 'mcp'): Caller => ({ token: l && tokens[l], agent: 'Test agent', channel });
  return { dir, file, repo, gate, tokens, as, done: () => { if (!raw.isOpen) return; db.close(); rmSync(dir, { recursive: true, force: true }); } };
}
export const FD = { kind: 'fd', institution: 'State Bank of India', folio: '123456789012', details: { principal: 100000, rate: 7, start_date: '2026-01-01', maturity_date: '2028-01-01' } };
export const STOCK = { kind: 'stock', symbol: 'TCS', name: 'TCS', transactions: [{ type: 'buy', date: '2025-01-01', units: 10, price: 100 }] };
