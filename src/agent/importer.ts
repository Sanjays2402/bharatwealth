import { z } from 'zod';
import { todayIST } from '../domain/dates';
import type { Holding, Tx } from '../domain/types';
import { isUnitKind } from '../domain/types';
import { upsert } from '../db/repo';
import type { Repo } from '../db/repo';
import type { ImportDraft } from '../import/types';
import { mapCategory, isDirectPlan } from '../live/amfi';
import { AgentError, type OpCtx, type PlanResult } from './types';
import { change, date, find, id, owner, planCreate, planTxs, SCHEMAS, txNested, view, TABLE } from './entities';

export const FORMAT = 'bharatwealth/1';
const withId = <T extends z.ZodRawShape>(s: z.ZodObject<T>) => s.extend({ id: id.optional().describe('Keep the same id on retries: a record whose id already exists is skipped') });
export const priceItem = z.strictObject({ holding_id: id.optional(), instrument: z.string().regex(/^(XAU|XAG|fx:[A-Z]{3})$/).optional().describe('XAU or XAG for 24K gold or silver in rupees a gram, fx:USD for rupees per dollar'), price: z.number().positive().max(1e12), as_of: date.optional() }).refine((p) => !!p.holding_id !== !!p.instrument, 'Give either holding_id or instrument');
export const profileItem = z.strictObject({ id: id.optional(), name: z.string().trim().min(1).max(120), relation: z.string().trim().max(40).default('Other'), residency: z.enum(['resident', 'nri']).default('resident'), is_senior: z.boolean().default(false), home_currency: z.string().regex(/^[A-Z]{3}$/).default('INR') });
export const importSchema = z.strictObject({
  format: z.literal(FORMAT),
  exported_at: z.string().max(40).optional(),
  profiles: z.array(profileItem).max(50).default([]),
  holdings: z.array(withId(SCHEMAS.holding.create as unknown as z.ZodObject)).max(2000).default([]),
  transactions: z.array(withId(SCHEMAS.transaction.create as unknown as z.ZodObject)).max(20000).default([]),
  plans: z.array(withId(SCHEMAS.plan.create as unknown as z.ZodObject)).max(1000).default([]),
  goals: z.array(withId(SCHEMAS.goal.create as unknown as z.ZodObject)).max(200).default([]),
  remittances: z.array(withId(SCHEMAS.remittance.create as unknown as z.ZodObject)).max(2000).default([]),
  reminders: z.array(withId(SCHEMAS.reminder.create as unknown as z.ZodObject)).max(1000).default([]),
  prices: z.array(priceItem).max(2000).default([]),
});
export type ItemResult = { entity: string; index: number; status: 'created' | 'exists' | 'duplicate' | 'updated' | 'error'; id?: string; error?: string };
export const same = (a: Pick<Tx, 'date' | 'type' | 'units' | 'amount'>, b: typeof a) => a.date === b.date && a.type === b.type && Math.abs((a.units ?? 0) - (b.units ?? 0)) < 0.001 && Math.abs(a.amount - b.amount) < 1;

export async function planPrice(c: OpCtx, p: z.infer<typeof priceItem>): Promise<PlanResult> {
  const key = p.holding_id ? `manual:${p.holding_id}` : p.instrument!.startsWith('fx:') ? `manual:${p.instrument}` : `manual:${p.instrument}`, label = p.holding_id ? (await find<Holding>(c, 'holding', p.holding_id)).name : p.instrument!;
  if (p.holding_id && !isUnitKind((await find<Holding>(c, 'holding', p.holding_id)).kind)) throw new AgentError('invalid', 'This investment has no unit price. Update current_value or balance in its details instead.');
  const d = p.as_of ?? todayIST(c.now); if (d > todayIST(c.now)) throw new AgentError('invalid', 'as_of cannot be in the future');
  const [old] = await c.repo.db.select<{ price: number }>('SELECT price FROM quotes WHERE key = ?', [key]), at = Date.parse(d + 'T00:00:00+05:30');
  return { changes: [{ action: old ? 'update' : 'create', entity: 'price', id: key, label: `Price of ${label}`, fields: [{ field: 'price', before: old?.price ?? null, after: p.price }, { field: 'as_of', before: null, after: d }] }], stmts: [{ sql: 'INSERT OR REPLACE INTO quotes (key,price,currency,prev_close,high52,low52,as_of,fetched_at,source,name,manual) VALUES (?,?,?,NULL,NULL,NULL,?,?,?,NULL,1)', rows: [[key, p.price, 'INR', at, c.now, 'Manual']] }], result: { key, price: p.price, as_of: d } };
}
export async function planImport(c: OpCtx, f: z.infer<typeof importSchema>): Promise<PlanResult> {
  const out: PlanResult = { changes: [], stmts: [], result: null }, items: ItemResult[] = [];
  const each = async (entity: string, list: unknown[], one: (x: any, i: number) => Promise<Omit<ItemResult, 'entity' | 'index'>>) => { for (const [index, x] of list.entries()) try { items.push({ entity, index, ...(await one(x, index)) }); } catch (e) { if (!(e instanceof AgentError)) throw e; items.push({ entity, index, status: 'error', error: e.message }); } };
  const add = (p: PlanResult) => { out.changes.push(...p.changes); out.stmts.push(...p.stmts); };
  const has = async (t: string, x?: string) => !!x && (await c.repo.db.select(`SELECT 1 FROM ${t} WHERE id = ?`, [x])).length > 0;
  await each('profile', f.profiles, async (p) => { if (await has('profiles', p.id)) return { status: 'exists', id: p.id }; const row = { ...p, id: p.id ?? c.id(), is_senior: p.is_senior ? 1 : 0, is_sample: 0, source: c.source }; c.staged.profiles.add(row.id); add({ changes: [change('create', 'profile', row.id, row.name, null, row)], stmts: [upsert('profiles', row)], result: null }); return { status: 'created', id: row.id }; });
  const stored = await c.repo.holdings(), txs = await c.repo.transactions(), left = new Map<string, Tx[]>(), remap = new Map<string, string>();
  for (const t of txs) left.set(t.holding_id, [...(left.get(t.holding_id) ?? []), t]);
  /** Drops transactions already recorded. Each stored one cancels a single match, so two equal instalments on one day survive. */
  const fresh = async (h: string, list: Record<string, unknown>[]) => { const keep: Record<string, unknown>[] = []; let dup = 0; const pool = left.get(h) ?? []; for (const t of list) { const k = pool.findIndex((o) => o.id === t.id || same(o, { units: null, amount: (t.units as number) * (t.price as number) || 0, ...t } as never)); if (k >= 0) { pool.splice(k, 1); dup++; } else keep.push(t); } left.set(h, pool); return { keep, dup }; };
  await each('holding', f.holdings, async (h) => {
    const who = await owner(c, h.profile_id), old = stored.find((s) => s.id === h.id) ?? (isUnitKind(h.kind) && h.symbol ? stored.find((s) => s.profile_id === who && s.kind === h.kind && s.symbol === h.symbol && (s.folio ?? '') === (h.folio ?? '')) : undefined);
    if (!old) { const p = await planCreate(c, 'holding', h); add(p); return { status: 'created', id: (p.result as Holding).id }; }
    if (h.id) remap.set(h.id, old.id);
    const { keep, dup } = await fresh(old.id, h.transactions ?? []);
    if (!keep.length) return { status: dup ? 'duplicate' : 'exists', id: old.id };
    add(await planTxs(c, old, keep)); return { status: 'updated', id: old.id };
  });
  await each('transaction', f.transactions, async (t) => { const hid = remap.get(t.holding_id) ?? t.holding_id, h = await find<Holding>(c, 'holding', hid), { keep } = await fresh(hid, [t]); if (!keep.length) return { status: t.id && txs.some((x) => x.id === t.id) ? 'exists' : 'duplicate', id: t.id }; const { holding_id: _h, ...rest } = keep[0], p = await planTxs(c, h, [rest]); add(p); return { status: 'created', id: (p.result as Tx[])[0].id }; });
  for (const [e, list] of [['plan', f.plans], ['goal', f.goals], ['remittance', f.remittances], ['reminder', f.reminders]] as const) await each(e, list, async (x) => { if (await has(TABLE[e], x.id)) return { status: 'exists', id: x.id }; const p = await planCreate(c, e, x); add(p); return { status: 'created', id: (p.result as { id: string }).id }; });
  await each('price', f.prices, async (p) => { const r = await planPrice(c, p); add(r); return { status: r.changes[0].action === 'create' ? 'created' : 'updated' }; });
  const count = (s: ItemResult['status']) => items.filter((i) => i.status === s).length;
  out.result = { created: count('created'), updated: count('updated'), skipped: count('exists') + count('duplicate'), failed: count('error'), items };
  return out;
}
/** Everything except PANs and downloaded prices, in the same shape import_data accepts. */
export async function exportData(repo: Repo, now: number): Promise<z.input<typeof importSchema>> {
  const clean = (r: Record<string, unknown>, drop: string[] = []) => Object.fromEntries(Object.entries(r).filter(([k, v]) => v != null && !['source', 'created_at', 'updated_at', 'active', ...drop].includes(k)));
  const manual = await repo.db.select<{ key: string; price: number; as_of: number }>("SELECT key, price, as_of FROM quotes WHERE manual = 1");
  const rows = async (t: 'plans' | 'goals' | 'remittances' | 'reminders', e: 'plan' | 'goal' | 'remittance' | 'reminder') => (await repo.db.select<Record<string, unknown>>(`SELECT * FROM ${t} ORDER BY id`)).map((r) => clean(view(e, r)));
  return {
    format: FORMAT, exported_at: new Date(now).toISOString(),
    profiles: (await repo.profiles()).map((p) => ({ id: p.id, name: p.name, relation: p.relation, residency: p.residency, is_senior: !!p.is_senior, home_currency: p.home_currency })),
    holdings: (await repo.holdings()).map((h) => clean(h as unknown as Record<string, unknown>)) as never,
    transactions: (await repo.transactions()).map((t) => clean(t as unknown as Record<string, unknown>)) as never,
    plans: (await rows('plans', 'plan')) as never, goals: (await rows('goals', 'goal')) as never, remittances: (await rows('remittances', 'remittance')) as never, reminders: (await rows('reminders', 'reminder')) as never,
    prices: manual.map((m) => { const k = m.key.slice(7); return { ...(/^(XAU|XAG|fx:)/.test(k) ? { instrument: k } : { holding_id: k }), price: m.price, as_of: todayIST(m.as_of) }; }),
  };
}
/** Turns what the file readers found into an import, matching funds to AMFI by ISIN. */
export async function draftsToImport(repo: Repo, drafts: ImportDraft[], profile_id?: string): Promise<z.input<typeof importSchema>> {
  const schemes = await repo.schemesByIsin([...new Set(drafts.map((d) => d.isin).filter((x): x is string => !!x))].slice(0, 900));
  return { format: FORMAT, holdings: drafts.map((d) => { const s = d.kind === 'mf' ? schemes.find((x) => d.isin && (x.isin === d.isin || x.isin2 === d.isin)) : undefined; return { ...(profile_id ? { profile_id } : {}), kind: d.kind, name: (s?.name ?? d.name).slice(0, 200), symbol: s?.code ?? d.symbol, institution: s?.amc ?? d.institution, folio: d.folio, details: { ...d.details, ...(d.isin ? { isin: d.isin } : {}), ...(s ? { category: mapCategory(s.category ?? '', s.name), plan: isDirectPlan(s.name) ? 'direct' : 'regular' } : {}) }, transactions: d.txs.map((t) => ({ ...t, note: t.note?.slice(0, 500) ?? null })) }; }) as never };
}
export { txNested };
