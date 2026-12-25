import { z } from 'zod';
import { CURRENCIES } from '../domain/money';
import { isISODate } from '../domain/dates';
import { KINDS, TX_TYPES, type Goal, type Holding, type Plan, type Reminder, type Remittance, type Tx } from '../domain/types';
import { replay } from '../domain/gains';
import { isUnitKind } from '../domain/types';
import { checkTx } from '../domain/txcheck';
import { autoName, FIELDS, toRecord, validate, type Values } from '../ui/fields';
import { goalRow, holdingInsert, txInsert, upsert } from '../db/repo';
import { one, type Stmt } from '../db/database';
import { mapCategory, isDirectPlan } from '../live/amfi';
import { AgentError, type Change, type OpCtx, type PlanResult } from './types';
import { isMasked } from './mask';

export const id = z.string().regex(/^[\w.:-]{1,80}$/, 'Not a valid id');
export const date = z.string().refine(isISODate, 'Use YYYY-MM-DD').meta({ format: 'date', example: '2026-12-25' });
const money = z.number().min(0).max(1e13), text = (n: number) => z.string().trim().max(n), rate = z.number().min(-0.5).max(0.5);
const currency = z.enum(CURRENCIES.map((c) => c.code) as [string, ...string[]]);
export const detailValue = z.union([text(300), z.number().min(-1e13).max(1e13), z.boolean(), z.null()]);

const txFields = { type: z.enum(TX_TYPES), date, units: z.number().positive().max(1e13).nullish().describe('Units, shares or grams. For a split, the new shares per old share'), price: money.nullish().describe('Rupees per unit'), amount: money.nullish().describe('Total rupees. Worked out from units × price if left out'), fees: money.nullish(), note: text(500).nullish() };
export const txNested = z.strictObject({ id: id.optional(), ...txFields });
const holdingFields = {
  profile_id: id.optional().describe('Who owns it. Defaults to the first person'), name: text(200).optional(), symbol: text(60).nullish().describe('AMFI scheme code for mf, NSE/BSE symbol such as TCS.NS for stock/etf/reit/invit, CoinGecko id for crypto'),
  institution: text(120).nullish().describe('Bank, broker, fund house or insurer'), folio: text(60).nullish().describe('Folio or account number. Always returned masked'), details: z.record(z.string().max(40), detailValue).optional().describe('Fields for this kind; see get_field_guide'), notes: text(2000).nullish(),
};
export const SCHEMAS = {
  holding: { create: z.strictObject({ kind: z.enum(KINDS), ...holdingFields, transactions: z.array(txNested).max(2000).optional() }), update: z.strictObject({ id, if_updated_at: z.string().max(40).optional().describe('Fail if the record changed since you read it'), ...holdingFields }) },
  transaction: { create: z.strictObject({ holding_id: id, ...txFields }), update: z.strictObject({ id, if_updated_at: z.string().max(40).optional(), ...txFields }).partial().required({ id: true }) },
  plan: { create: z.strictObject({ holding_id: id, type: z.enum(['sip', 'swp', 'stp']), amount: money.positive(), day: z.int().min(1).max(28), start_date: date, end_date: date.nullish(), target_holding_id: id.nullish() }), update: null as never },
  goal: { create: z.strictObject({ profile_id: id.nullish(), name: text(120).min(1), target_amount: money.positive().describe("Cost in today's rupees"), target_date: date, inflation: rate.default(0.06).describe('0.06 means 6% a year'), expected_return: rate.default(0.1), holding_ids: z.array(id).max(200).default([]), notes: text(1000).nullish() }), update: null as never },
  remittance: { create: z.strictObject({ profile_id: id, date, direction: z.enum(['lrs', 'nro_repatriation']).default('lrs'), purpose: z.enum(['investment', 'gift', 'travel', 'tour', 'education', 'education_loan', 'medical', 'other', 'repatriation']), currency, amount_foreign: money.positive(), amount_usd: money.positive(), amount_inr: money.positive(), tcs_paid: money.nullish(), note: text(500).nullish() }), update: null as never },
  reminder: { create: z.strictObject({ profile_id: id.nullish(), holding_id: id.nullish(), title: text(200).min(1), due_date: date, amount: money.nullish(), done: z.boolean().default(false), note: text(500).nullish() }), update: null as never },
} as const;
export type Entity = keyof typeof SCHEMAS;
export const TABLE = { holding: 'holdings', transaction: 'transactions', plan: 'plans', goal: 'goals', remittance: 'remittances', reminder: 'reminders' } as const;
/** Without defaults: leaving a field out of an update means "do not touch it". */
export const updateSchema = (e: Entity): z.ZodObject => {
  if (e === 'holding' || e === 'transaction') return SCHEMAS[e].update as unknown as z.ZodObject;
  const shape = Object.fromEntries(Object.entries(SCHEMAS[e].create.shape).map(([k, s]) => [k, (s instanceof z.ZodDefault ? s.unwrap() as z.ZodType : s as z.ZodType).optional()]));
  return z.strictObject({ id, if_updated_at: z.string().max(40).optional(), ...shape });
};

const missing = (e: string, x: string) => new AgentError('not_found', `No ${e} with id ${x}`);
export async function find<T extends { id: string }>(c: OpCtx, e: Entity, x: string): Promise<T> {
  if (c.staged.removed.has(x)) throw missing(e, x);
  if (e === 'holding' && c.staged.holdings.has(x)) return c.staged.holdings.get(x) as unknown as T;
  const [r] = await c.repo.db.select<Record<string, unknown>>(`SELECT * FROM ${TABLE[e]} WHERE id = ?`, [x]);
  if (!r) throw missing(e, x);
  return view(e, r) as T;
}
export function view(e: Entity, r: Record<string, unknown>): Record<string, unknown> {
  if (e === 'holding' && typeof r.details === 'string') return { ...r, details: JSON.parse(r.details) };
  if (e === 'goal' && typeof r.holding_ids === 'string') return { ...r, holding_ids: JSON.parse(r.holding_ids) };
  if (e === 'reminder') return { ...r, done: !!r.done };
  return r;
}
const HIDE = new Set(['id', 'source', 'created_at', 'updated_at', 'is_sample']);
function flat(o: object | null): Record<string, unknown> { const out: Record<string, unknown> = {}; for (const [k, v] of Object.entries(o ?? {})) { if (HIDE.has(k) || v == null || v === '') continue; if (k === 'details') Object.assign(out, flat(v as object)); else out[k] = v; } return out; }
export function change(action: Change['action'], entity: string, x: string, label: string, before: object | null, after: object | null): Change {
  const a = flat(before), b = flat(after), keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  return { action, entity, id: x, label, fields: keys.filter((k) => action !== 'update' || JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => ({ field: k, before: a[k] ?? null, after: b[k] ?? null })) };
}
export async function owner(c: OpCtx, p: string | null | undefined): Promise<string> {
  const ps = await c.repo.profiles();
  if (!ps.length && !c.staged.profiles.size) throw new AgentError('conflict', 'The app has not been set up yet. Open BharatWealth and add a person first.');
  if (!p) return ps[0]?.id ?? [...c.staged.profiles][0];
  if (!ps.some((x) => x.id === p) && !c.staged.profiles.has(p)) throw missing('profile', p);
  return p;
}
/** Runs the same field checks as the form in the app. */
async function buildHolding(c: OpCtx, base: Holding | null, i: Record<string, unknown>, newId: string): Promise<Holding> {
  const kind = (base?.kind ?? i.kind) as Holding['kind'], keep = (k: 'symbol' | 'institution' | 'folio' | 'notes') => (i[k] !== undefined ? (i[k] as string | null) || null : base?.[k] ?? null);
  if (base && isMasked([i.folio, i.details])) throw new AgentError('invalid', 'A masked value (••••) cannot be saved. Leave that field out to keep it.');
  let symbol = keep('symbol'); let name = (i.name as string | undefined) ?? base?.name ?? ''; let institution = keep('institution');
  const defaults = Object.fromEntries(FIELDS[kind].filter((f) => f.in !== 'root' && f.initial !== undefined).map((f) => [f.key, f.initial!])), details = { ...(base ? base.details : defaults), ...((i.details as object) ?? {}) } as Holding['details'];
  if (['stock', 'etf', 'reit', 'invit', 'sgb'].includes(kind) && symbol) { symbol = symbol.toUpperCase(); if (!/^[A-Z0-9&-]+(\.(NS|BO))?$/.test(symbol)) throw new AgentError('invalid', 'Use an NSE or BSE symbol such as TCS.NS'); if (!symbol.includes('.')) symbol += '.NS'; }
  if (kind === 'mf' && symbol && symbol !== base?.symbol) {
    const [s] = await c.repo.db.select<{ name: string; amc: string; category: string }>('SELECT name, amc, category FROM mf_schemes WHERE code = ?', [symbol]);
    if (s) { name = (i.name as string) || s.name; institution ??= s.amc; const given = (i.details ?? {}) as object; if (!('category' in given)) details.category = mapCategory(s.category, s.name); if (!('plan' in given)) details.plan = isDirectPlan(s.name) ? 'direct' : 'regular'; }
  }
  const known = new Set([...FIELDS[kind].filter((f) => f.in !== 'root').map((f) => f.key), 'isin']), odd = Object.keys((i.details as object) ?? {}).filter((k) => !known.has(k));
  if (odd.length) throw new AgentError('invalid', `Unknown details for ${kind}: ${odd.join(', ')}. Allowed: ${[...known].join(', ')}`);
  const roots: Record<string, unknown> = { symbol, institution, folio: keep('folio'), name }, values: Values = {};
  for (const f of FIELDS[kind]) { const v = f.in === 'root' ? roots[f.key] : details[f.key]; values[f.key] = typeof v === 'boolean' ? v : v == null ? '' : String(v); if (f.type === 'select' && values[f.key] && !f.options!.some(([k]) => k === values[f.key])) throw new AgentError('invalid', `${f.key} must be one of ${f.options!.map(([k]) => k).join(', ')}`); if (f.type === 'date' && values[f.key] && !isISODate(values[f.key])) throw new AgentError('invalid', `${f.key} must be a date like 2026-12-25`); }
  if (kind === 'mf' && !symbol && name) values.symbol = 'unmatched'; // an imported fund may have no code yet
  if (isUnitKind(kind) && kind !== 'mf' && !symbol && base) values.symbol = 'unmatched';
  const errs = validate(kind, values);
  if (Object.keys(errs).length) throw new AgentError('invalid', `Check these fields: ${Object.entries(errs).map(([k, m]) => `${k} (${m})`).join('; ')}`, errs);
  const rec = toRecord(kind, values);
  return { id: base?.id ?? newId, profile_id: i.profile_id ? await owner(c, i.profile_id as string) : base?.profile_id ?? (await owner(c, null)), kind, name: name || autoName(kind, values, null), symbol, institution, folio: keep('folio'), details: { ...(details.isin ? { isin: details.isin } : {}), ...rec.details }, notes: keep('notes'), created_at: base?.created_at ?? '', source: c.source };
}
const txLabel = (t: { type: string; date: string }, h: Holding) => `${t.type} on ${t.date}, ${h.name}`;
async function txsOf(c: OpCtx, h: string): Promise<Tx[]> { return [...(await c.repo.db.select<Tx>('SELECT * FROM transactions WHERE holding_id = ?', [h])), ...c.staged.txs.filter((t) => t.holding_id === h)].filter((t) => !c.staged.removed.has(t.id)); }
function goodTx(h: Holding, i: Record<string, unknown>): Omit<Tx, 'id' | 'holding_id'> { const r = checkTx(i as never, h.kind); if ('errors' in r) throw new AgentError('invalid', `Check these fields: ${Object.entries(r.errors).map(([k, m]) => `${k} (${m})`).join('; ')}`, r.errors); return r.tx; }
function noOversell(h: Holding, all: Tx[]) { if (!isUnitKind(h.kind)) return; const over = replay(h, all).oversold; if (over > 1e-6) throw new AgentError('conflict', `This would sell ${over.toFixed(3)} more units of ${h.name} than were held on that date`); }
export async function planTxs(c: OpCtx, h: Holding, items: Record<string, unknown>[]): Promise<PlanResult> {
  const txs = items.map((i): Tx => ({ ...goodTx(h, i), id: (i.id as string) ?? c.id(), holding_id: h.id, source: c.source }));
  noOversell(h, [...(await txsOf(c, h.id)), ...txs]);
  c.staged.txs.push(...txs);
  return { changes: txs.map((t) => change('create', 'transaction', t.id, txLabel(t, h), null, t)), stmts: txs.length ? [txInsert(txs)] : [], result: txs };
}

async function check(c: OpCtx, e: Entity, r: Record<string, unknown>) {
  if (r.profile_id) await owner(c, r.profile_id as string);
  for (const k of ['holding_id', 'target_holding_id']) if (r[k]) await find(c, 'holding', r[k] as string);
  if (e === 'goal') for (const x of r.holding_ids as string[]) await find(c, 'holding', x);
  if (e === 'plan') { const p = r as unknown as Plan; if ((await find<Holding>(c, 'holding', p.holding_id)).kind !== 'mf') throw new AgentError('invalid', 'SIP, SWP and STP plans belong to mutual funds'); if (p.type === 'stp' && !p.target_holding_id) throw new AgentError('invalid', 'An STP needs target_holding_id'); if (p.end_date && p.end_date <= p.start_date) throw new AgentError('invalid', 'end_date must be after start_date'); }
}
const rowStmt = (e: Entity, r: Record<string, unknown>): Stmt => e === 'goal' ? upsert('goals', goalRow(r as unknown as Goal)) : e === 'plan' ? upsert('plans', { ...(r as unknown as Plan), active: (r.active as number | undefined) ?? 1 }) : e === 'remittance' ? upsert('remittances', { ...(r as unknown as Remittance) }) : upsert('reminders', { ...(r as unknown as Reminder), done: r.done ? 1 : 0 });
const labelOf = (r: Record<string, unknown>) => String(r.name ?? r.title ?? [r.type ?? r.purpose, r.date ?? r.start_date].filter(Boolean).join(' '));

export async function planCreate(c: OpCtx, e: Entity, i: Record<string, unknown>): Promise<PlanResult> {
  const nid = (i.id as string) ?? c.id();
  if (e === 'holding') {
    const h = await buildHolding(c, null, i, nid); c.staged.holdings.set(h.id, h);
    const t = await planTxs(c, h, (i.transactions as Record<string, unknown>[]) ?? []);
    return { changes: [change('create', 'holding', h.id, h.name, null, h), ...t.changes], stmts: [holdingInsert(h), ...t.stmts], result: { ...h, transactions: (t.result as Tx[]).length } };
  }
  if (e === 'transaction') { const h = await find<Holding>(c, 'holding', i.holding_id as string), r = await planTxs(c, h, [i]); return { ...r, result: (r.result as Tx[])[0] }; }
  const row = { ...Object.fromEntries(Object.entries(i).map(([k, v]) => [k, v ?? null])), id: nid, source: c.source } as Record<string, unknown>;
  await check(c, e, row);
  return { changes: [change('create', e, nid, labelOf(row), null, row)], stmts: [rowStmt(e, row)], result: row };
}
export async function planUpdate(c: OpCtx, e: Entity, i: Record<string, unknown>): Promise<PlanResult> {
  const old = await find<Record<string, unknown> & { id: string }>(c, e, i.id as string), { id: x, if_updated_at, ...patch } = i;
  if (if_updated_at && if_updated_at !== old.updated_at) throw new AgentError('conflict', 'This record changed since you read it. Read it again first.', { updated_at: old.updated_at });
  if (e === 'holding') { const h = await buildHolding(c, old as unknown as Holding, patch, ''); return { changes: [change('update', 'holding', h.id, h.name, old, h)], stmts: [holdingInsert(h)], result: h }; }
  if (e === 'transaction') {
    const o = old as unknown as Tx, h = await find<Holding>(c, 'holding', o.holding_id), m = { ...o, ...patch };
    // A changed unit count or price makes the old total wrong, so work it out again unless it was given.
    if (patch.amount === undefined && (patch.units !== undefined || patch.price !== undefined) && isUnitKind(h.kind)) (m as { amount: number | null }).amount = null;
    const t: Tx = { ...goodTx(h, m as unknown as Record<string, unknown>), id: o.id, holding_id: h.id };
    noOversell(h, [...(await txsOf(c, h.id)).filter((y) => y.id !== t.id), t]);
    return { changes: [change('update', 'transaction', t.id, txLabel(t, h), o, t)], stmts: [txInsert([t])], result: t };
  }
  const { created_at: _c, updated_at: _u, source: _s, ...keep } = old, row = { ...keep, ...patch, id: x } as Record<string, unknown>;
  await check(c, e, row);
  return { changes: [change('update', e, x as string, labelOf(row), old, row)], stmts: [rowStmt(e, { ...row, source: undefined })], result: row };
}
export async function planDelete(c: OpCtx, e: Entity, x: string): Promise<PlanResult> {
  const old = await find<Record<string, unknown> & { id: string }>(c, e, x), extra: Change[] = [];
  if (e === 'holding') for (const t of await txsOf(c, x)) extra.push(change('delete', 'transaction', t.id, txLabel(t, old as unknown as Holding), t, null));
  if (e === 'transaction') { const h = await find<Holding>(c, 'holding', old.holding_id as string); noOversell(h, (await txsOf(c, h.id)).filter((t) => t.id !== x)); }
  c.staged.removed.add(x);
  return { changes: [change('delete', e, x, labelOf(old), old, null), ...extra], stmts: [one(`DELETE FROM ${TABLE[e]} WHERE id = ?`, x)], result: { id: x, deleted: true } };
}
