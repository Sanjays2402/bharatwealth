import { createHmac } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Repo } from '../src/db/repo';
import { one } from '../src/db/database';
import type { Gate } from '../src/agent/gate';
import { AgentError } from '../src/agent/types';
import { addDays, todayIST } from '../src/domain/dates';
import { buildItems, isClosed, upcoming } from '../src/domain/portfolio';
import { makeCtx } from '../src/domain/valuation';

const MAX = 10 * 1024 * 1024, KINDS = /\.(json|csv|pdf|xlsx|eml|txt)$/i;
/**
 * The inbox: a file dropped here is read, turned into a request, and always waits for approval,
 * whatever the approval setting says. Files move to processed/ or failed/ and are never deleted.
 */
export class Inbox {
  private seen = new Map<string, string>();
  constructor(readonly dir: string, private gate: Gate) { for (const d of ['', 'processed', 'failed']) mkdirSync(join(dir, d), { recursive: true }); }
  async scan(): Promise<number> {
    let n = 0;
    for (const name of readdirSync(this.dir).filter((f) => KINDS.test(f) && !f.startsWith('.')).slice(0, 20)) {
      const path = join(this.dir, name), st = lstatSync(path);
      if (!st.isFile()) continue; // no links or folders
      // Wait until a file has stopped growing before reading it.
      const size = `${st.size}/${st.mtimeMs}`; if (this.seen.get(name) !== size) { this.seen.set(name, size); continue; }
      this.seen.delete(name); n++;
      try {
        if (st.size > MAX) throw new AgentError('too_large', 'Files can be up to 10 MB');
        const buf = readFileSync(path), opt = { idempotencyKey: `inbox-${createHmac('sha256', 'inbox').update(buf).digest('hex')}` };
        const who = { token: null, agent: `Inbox (${name})`, channel: 'inbox' as const };
        let r;
        if (/\.json$/i.test(name)) { let j; try { j = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, '')); } catch { throw new AgentError('invalid', 'This is not valid JSON'); } r = await this.gate.call('import_data', j, who, opt); }
        else r = await this.gate.call('import_document', { filename: name.replace(/[^\w. ()-]/g, '_').slice(-120), content_base64: buf.toString('base64') }, who, opt);
        this.move(name, 'processed', r);
      } catch (e) {
        if (e instanceof AgentError && ['disabled', 'rate_limited'].includes(e.code)) return n; // leave it for later
        this.move(name, 'failed', { error: e instanceof Error ? e.message : String(e) });
      }
    }
    return n;
  }
  private move(name: string, to: string, note: unknown) { const base = join(this.dir, to, `${Date.now()}-${name}`); renameSync(join(this.dir, name), base); writeFileSync(base + '.result.json', JSON.stringify(note, null, 2)); }
}
/** Adds item.due, threshold.crossed and prices.updated. Each is written once, however often this runs. */
export async function addEvents(repo: Repo, now = Date.now()): Promise<void> {
  const s = await repo.settings(), ctx = makeCtx(await repo.quotes(), now), items = buildItems(await repo.holdings(), await repo.transactions(), ctx).filter((i) => !isClosed(i)), at = new Date(now).toISOString(), days = Number(s['agent.due_days'] ?? 7), pct = Number(s['agent.alert_percent'] ?? 5);
  const rows: [string, string, string | null, object, string][] = upcoming(items, await repo.plans(), ctx.today, days).map((u) => ['item.due', 'holding', u.h.id, { date: u.date, kind: u.type }, `due:${u.type}:${u.h.id}:${u.date}`]);
  for (const r of await repo.reminders()) if (!r.done && r.due_date <= addDays(ctx.today, days)) rows.push(['item.due', 'reminder', r.id, { date: r.due_date, kind: 'reminder' }, `due:reminder:${r.id}:${r.due_date}`]);
  for (const i of items) if (i.v.dayChange != null && i.v.value - i.v.dayChange > 0) { const p = (i.v.dayChange / (i.v.value - i.v.dayChange)) * 100; if (Math.abs(p) >= pct) rows.push(['threshold.crossed', 'holding', i.h.id, { day_change_percent: Math.round(p * 100) / 100, limit_percent: pct }, `move:${i.h.id}:${todayIST(i.v.asOf ?? now)}`]); }
  const last = Math.max(0, ...[...ctx.quotes.values()].map((q) => q.fetched_at)); if (last) rows.push(['prices.updated', 'price', null, { fetched_at: new Date(last).toISOString() }, `prices:${last}`]);
  const known = new Set((await repo.db.select<{ dedupe: string }>('SELECT dedupe FROM events WHERE dedupe IS NOT NULL')).map((r) => r.dedupe)), fresh = rows.filter((r) => !known.has(r[4]));
  if (fresh.length) await repo.db.batch([{ sql: 'INSERT OR IGNORE INTO events (at, type, entity, entity_id, source, data, dedupe) VALUES (?,?,?,?,?,?,?)', rows: fresh.map(([t, e, x, d, k]) => [at, t, e, x, 'app', JSON.stringify(d), k]) }, one('DELETE FROM events WHERE id <= (SELECT MAX(id) FROM events) - 20000')]);
}
export function localWebhook(u: unknown): URL | null { try { const x = new URL(String(u)); return x.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(x.hostname) && !x.username ? x : null; } catch { return null; } }
/** Sends new events, oldest first, to an address on this computer only. Stops at the first failure and retries later. */
export class Webhook {
  private wait = 0; private fails = 0;
  constructor(private repo: Repo, private post: typeof fetch = fetch) {}
  async flush(now = Date.now()): Promise<number> {
    if (now < this.wait) return 0;
    const s = await this.repo.settings(), url = localWebhook(s['agent.webhook_url']); if (!url || s['agent.enabled'] !== true) return 0;
    let cursor = Number(s['agent.webhook_cursor'] ?? -1), sent = 0;
    if (cursor < 0) { const [{ m }] = await this.repo.db.select<{ m: number | null }>('SELECT MAX(id) AS m FROM events'); await this.repo.setSetting('agent.webhook_cursor', m ?? 0); return 0; }
    for (const e of await this.repo.db.select<{ id: number; data: string | null }>('SELECT id, at, type, entity, entity_id, source, data FROM events WHERE id > ? ORDER BY id LIMIT 50', [cursor])) {
      const body = JSON.stringify({ ...e, data: e.data ? JSON.parse(e.data) : null });
      try { const r = await this.post(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json', 'x-bharatwealth-event': String((e as unknown as { type: string }).type), 'x-bharatwealth-signature': 'sha256=' + createHmac('sha256', String(s['agent.webhook_secret'] ?? '')).update(body).digest('hex') }, body }); if (!r.ok) throw new Error(String(r.status)); }
      catch { this.fails++; this.wait = now + Math.min(3_600_000, 5000 * 2 ** this.fails); break; }
      cursor = e.id; sent++; this.fails = 0;
    }
    if (sent) await this.repo.setSetting('agent.webhook_cursor', cursor);
    return sent;
  }
}
