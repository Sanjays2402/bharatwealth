import { newId, type Repo } from '../db/repo';
import { one, type Stmt } from '../db/database';
import { mask, scrub } from './mask';
import { issues, opByName } from './ops';
import { AgentError, RANK, SOURCE, type Change, type Channel, type Level, type Op, type OpCtx } from './types';

export const LIMITS = { read: 120, write: 30, denied: 30 } as const;
export type Confirm = 'always' | 'edits' | 'never';
export interface Caller { token: string | null; agent?: string; channel: Channel }
export interface Options { dryRun?: boolean; idempotencyKey?: string }
export type Outcome = { status: 'done'; data: unknown; changes?: Change[] } | { status: 'dry_run'; data: unknown; changes: Change[] } | { status: 'waiting_for_approval'; action_id: string; message: string; changes: Change[] };
interface Token { id: string; name: string; level: Level }

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const iso = (t: number) => new Date(t).toISOString();
/** 256 random bits. Only the hash is kept, so a token that is lost cannot be shown again. */
export async function createToken(repo: Repo, name: string, level: Level): Promise<string> {
  const raw = 'bw_' + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await repo.db.batch([one('INSERT INTO agent_tokens (id, name, hash, last4, level, created_at) VALUES (?,?,?,?,?,?)', newId(), name.trim().slice(0, 60) || 'Agent', await sha256(raw), raw.slice(-4), level, iso(Date.now()))]);
  return raw;
}
/** Revoking also rejects whatever that token still had waiting. */
export const revokeToken = (repo: Repo, tokenId: string) => { const t = iso(Date.now()); return repo.db.batch([one('UPDATE agent_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', t, tokenId), one("UPDATE agent_actions SET status = 'rejected', decided_at = ? WHERE token_id = ? AND status = 'pending'", t, tokenId)]); };

export const context = (repo: Repo, source: string, base: string, now = Date.now()): OpCtx => { let n = 0; return { repo, now, source, id: () => `${base}-${++n}`, staged: { holdings: new Map(), txs: [], removed: new Set(), profiles: new Set() } }; };
const auditStmt = (now: number, who: { agent: string; channel: Channel; token: Token | null }, op: string, level: string, summary: string, outcome: string, error: string | null): Stmt => one('INSERT INTO agent_audit (at, agent, channel, token_id, op, level, summary, outcome, error) VALUES (?,?,?,?,?,?,?,?,?)', iso(now), who.agent, who.channel, who.token?.id ?? null, op, level, summary, outcome, error && scrub(error).slice(0, 500));
const describe = (changes: Change[]) => scrub(changes.slice(0, 3).map((c) => `${c.action} ${c.entity}: ${c.label}`).join('; ') + (changes.length > 3 ? ` and ${changes.length - 3} more` : '')).slice(0, 400);
const eventStmt = (now: number, type: string, action: string): Stmt => one('INSERT INTO events (at, type, entity, entity_id, source, data) VALUES (?,?,?,?,?,?)', iso(now), type, 'action', action, 'manual', JSON.stringify({ action_id: action }));

/**
 * The single way in. MCP, HTTP, the command line and the inbox all call this, so none of them can skip
 * a check: switched on → token → rate limit → valid input → permission → seen before → approval → save → log.
 */
export class Gate {
  constructor(private repo: Repo, private clock: () => number = Date.now) {}
  private async setting<T>(k: string, d: T): Promise<T> { const [r] = await this.repo.db.select<{ value: string }>('SELECT value FROM settings WHERE key = ?', [k]); return r ? (JSON.parse(r.value) as T) : d; }

  private async authenticate(c: Caller): Promise<{ token: Token | null; level: Level }> {
    if ((await this.setting('agent.enabled', false)) !== true) throw new AgentError('disabled', 'Agent access is off. Turn it on in BharatWealth under AI agents.');
    if (c.channel === 'inbox') return { token: null, level: 'create' };
    if (c.token) {
      const [t] = await this.repo.db.select<Token>('SELECT id, name, level FROM agent_tokens WHERE hash = ? AND revoked_at IS NULL', [await sha256(c.token)]);
      if (!t) throw new AgentError('unauthorized', 'This token is not valid or was revoked');
      return { token: t, level: t.level };
    }
    if (await this.setting('agent.open_read', false) === true) return { token: null, level: 'read' };
    throw new AgentError('unauthorized', 'A token is needed. Create one in BharatWealth under AI agents.');
  }
  private async throttle(token: Token | null, write: boolean, now: number) {
    const [{ n }] = await this.repo.db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM agent_audit WHERE at > ? AND token_id IS ? AND outcome <> 'denied' AND level ${write ? '<>' : '='} 'read'`, [iso(now - 60_000), token?.id ?? null]), max = write ? LIMITS.write : LIMITS.read;
    if (n >= max) throw new AgentError('rate_limited', `Too many requests: the limit is ${max} a minute. Try again shortly.`, { retry_after_seconds: 60 });
  }

  async call(name: string, raw: unknown, caller: Caller, o: Options = {}): Promise<Outcome> {
    const now = this.clock(), who = { agent: scrub((caller.agent ?? '').replace(/[^\p{L}\p{N} ._/()-]/gu, '').trim().slice(0, 60)) || 'Unnamed agent', channel: caller.channel, token: null as Token | null }, op = opByName.get(name);
    let level: Level = op?.level ?? 'read', summary = op ? op.title : 'Unknown operation';
    const log = (outcome: string, error: string | null = null) => this.repo.db.batch([auditStmt(now, who, op?.name ?? 'unknown', level, summary, outcome, error), one('DELETE FROM agent_audit WHERE id <= (SELECT MAX(id) FROM agent_audit) - 20000')]);
    try {
      const auth = await this.authenticate(caller); who.token = auth.token; if (auth.token && !caller.agent) who.agent = auth.token.name;
      if (!op) throw new AgentError('not_found', `There is no operation called ${String(name).slice(0, 60)}`);
      const known = op.levelFor && raw && typeof raw === 'object' && Array.isArray((raw as { operations?: unknown }).operations) ? op.levelFor(raw) : op.level; level = known;
      await this.throttle(auth.token, level !== 'read', now);
      if (RANK[auth.level] < RANK[level]) throw new AgentError('forbidden', `This needs ${level === 'full' ? 'full' : 'read and create'} access, and this ${auth.token ? 'token' : 'connection'} allows ${auth.level === 'read' ? 'reading only' : 'reading and creating'}. The owner can create another token in BharatWealth.`);
      const parsed = op.input.safeParse(raw ?? {});
      if (!parsed.success) throw new AgentError('invalid', issues(parsed.error), parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message })));
      if (auth.token) await this.repo.db.batch([one('UPDATE agent_tokens SET last_used_at = ? WHERE id = ?', iso(now), auth.token.id)]);
      if (op.read) { const data = mask(await op.read(context(this.repo, 'agent', 'r', now), parsed.data)); await log('done'); return { status: 'done', data }; }
      return await this.write(op, parsed.data, caller.channel, who, level, o, now, (s) => { summary = s; });
    } catch (e) {
      const err = e instanceof AgentError ? e : new AgentError('internal', 'Something went wrong inside BharatWealth');
      const denied = ['disabled', 'unauthorized', 'forbidden', 'rate_limited'].includes(err.code);
      // A flood of refused calls must not fill the log.
      const [{ n }] = denied ? await this.repo.db.select<{ n: number }>("SELECT COUNT(*) AS n FROM agent_audit WHERE at > ? AND outcome = 'denied'", [iso(now - 60_000)]) : [{ n: 0 }];
      if (n < LIMITS.denied) await log(denied ? 'denied' : 'failed', e instanceof AgentError ? e.message : `internal: ${e instanceof Error ? e.message : e}`);
      throw new AgentError(err.code, scrub(err.message), mask(err.details));
    }
  }

  private async write(op: Op, input: unknown, channel: Channel, who: { agent: string; channel: Channel; token: Token | null }, level: Level, o: Options, now: number, say: (s: string) => void): Promise<Outcome> {
    const owner = who.token?.id ?? channel, hash = await sha256(op.name + JSON.stringify(input)), key = o.dryRun ? undefined : o.idempotencyKey;
    if (key !== undefined && !/^[\x21-\x7e]{1,120}$/.test(key)) throw new AgentError('invalid', 'An idempotency key is 1 to 120 visible characters');
    if (key) {
      const [seen] = await this.repo.db.select<{ input_hash: string; response: string }>('SELECT input_hash, response FROM agent_idempotency WHERE token_id = ? AND key = ?', [owner, key]);
      if (seen) {
        if (seen.input_hash !== hash) throw new AgentError('conflict', 'This idempotency key was already used for a different request');
        const old = JSON.parse(seen.response) as Outcome; say(`${op.title} (repeat of an earlier request)`);
        if (old.status === 'waiting_for_approval') { const [a] = await this.repo.db.select<{ status: string; result: string | null }>('SELECT status, result FROM agent_actions WHERE id = ?', [old.action_id]); if (a?.status === 'approved') { await this.repo.db.batch([auditStmt(now, who, op.name, level, op.title, 'repeat', null)]); return { status: 'done', data: a.result ? mask(JSON.parse(a.result)) : null }; } if (a && a.status !== 'pending') throw new AgentError('conflict', `This request was ${a.status}`); }
        await this.repo.db.batch([auditStmt(now, who, op.name, level, op.title, 'repeat', null)]); return old;
      }
    }
    const actionId = newId(), p = await op.plan!(context(this.repo, SOURCE[channel], actionId, now), input), text = describe(p.changes) || `${op.title}: nothing to change`; say(text);
    const shown = mask(p.changes.slice(0, 200)), data = mask(p.result);
    if (o.dryRun) { await this.repo.db.batch([auditStmt(now, who, op.name, level, text, 'dry run', null)]); return { status: 'dry_run', data, changes: shown }; }
    const confirm = channel === 'inbox' ? 'always' : await this.setting<Confirm>('agent.confirm', 'always'), ask = p.changes.length > 0 && (confirm === 'always' || (confirm === 'edits' && p.changes.some((c) => c.action !== 'create')));
    const remember = (r: Outcome): Stmt[] => (key ? [one('INSERT INTO agent_idempotency (key, token_id, op, input_hash, response, at) VALUES (?,?,?,?,?,?)', key, owner, op.name, hash, JSON.stringify(r), now), one('DELETE FROM agent_idempotency WHERE at < ?', now - 30 * 86_400_000)] : []);
    if (ask) {
      const [{ n }] = await this.repo.db.select<{ n: number }>("SELECT COUNT(*) AS n FROM agent_actions WHERE status = 'pending'");
      if (n >= 200) throw new AgentError('rate_limited', 'Too many changes are already waiting for approval');
      const r: Outcome = { status: 'waiting_for_approval', action_id: actionId, message: 'Saved for review. The owner needs to approve this in BharatWealth under AI agents.', changes: shown };
      // The preview is stored unmasked: only the owner sees it, inside the app.
      await this.repo.db.batch([one('INSERT INTO agent_actions (id, op, input, preview, agent, channel, token_id, idempotency_key, created_at) VALUES (?,?,?,?,?,?,?,?,?)', actionId, p.queue?.op ?? op.name, JSON.stringify(p.queue?.input ?? input), JSON.stringify(p.changes), who.agent, channel, who.token?.id ?? null, key ?? null, iso(now)), ...remember(r), auditStmt(now, who, op.name, level, text, 'waiting', null)]);
      return r;
    }
    const r: Outcome = { status: 'done', data, changes: shown };
    // Change, idempotency record and log entry commit together or not at all.
    await this.repo.db.batch([...p.stmts, ...remember(r), auditStmt(now, who, op.name, level, text, 'done', null)]);
    return r;
  }
}

export interface Action { id: string; op: string; input: string; preview: string; agent: string; channel: Channel; token_id: string | null; status: 'pending' | 'approved' | 'rejected' | 'failed'; result: string | null; created_at: string; decided_at: string | null }
/** Called only by the app window, when the owner presses Approve. No agent channel can reach these two. */
export async function approve(repo: Repo, actionId: string, now = Date.now()): Promise<'approved' | 'changed'> {
  const [a] = await repo.db.select<Action>("SELECT * FROM agent_actions WHERE id = ? AND status = 'pending'", [actionId]);
  if (!a) throw new Error('This was already decided');
  const op = opByName.get(a.op)!, who = { agent: a.agent, channel: a.channel, token: a.token_id ? { id: a.token_id, name: '', level: 'read' as Level } : null };
  try {
    const p = await op.plan!(context(repo, SOURCE[a.channel], a.id, now), JSON.parse(a.input)), preview = JSON.stringify(p.changes);
    // The data moved on since this was requested: show the new difference and ask again.
    if (preview !== a.preview) { await repo.db.batch([one('UPDATE agent_actions SET preview = ? WHERE id = ?', preview, a.id)]); return 'changed'; }
    await repo.db.batch([...p.stmts, one("UPDATE agent_actions SET status = 'approved', result = ?, input = '{}', decided_at = ? WHERE id = ?", JSON.stringify(p.result), iso(now), a.id), auditStmt(now, who, a.op, op.level, describe(p.changes), 'approved', null), eventStmt(now, 'action.approved', a.id)]);
    return 'approved';
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    await repo.db.batch([one("UPDATE agent_actions SET status = 'failed', result = ?, input = '{}', decided_at = ? WHERE id = ?", JSON.stringify({ error: m }), iso(now), a.id), auditStmt(now, who, a.op, op.level, op.title, 'failed', m), eventStmt(now, 'action.failed', a.id)]);
    throw e;
  }
}
export async function reject(repo: Repo, actionId: string, now = Date.now()): Promise<void> {
  const [a] = await repo.db.select<Action>("SELECT * FROM agent_actions WHERE id = ? AND status = 'pending'", [actionId]);
  if (!a) return;
  await repo.db.batch([one("UPDATE agent_actions SET status = 'rejected', input = '{}', decided_at = ? WHERE id = ?", iso(now), a.id), auditStmt(now, { agent: a.agent, channel: a.channel, token: a.token_id ? { id: a.token_id, name: '', level: 'read' } : null }, a.op, 'create', describe(JSON.parse(a.preview) as Change[]), 'rejected', null), eventStmt(now, 'action.rejected', a.id)]);
}
