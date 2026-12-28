import { afterEach, describe, expect, it } from 'vitest';
import { approve, reject, revokeToken, type Outcome } from '../src/agent/gate';
import { OPS } from '../src/agent/ops';
import { mask, scrub } from '../src/agent/mask';
import { importSchema } from '../src/agent/importer';
import { RANK } from '../src/agent/types';
import { dump, restore } from '../src/backup/crypto';
import { FD, STOCK, world } from './agent-helpers';

type W = Awaited<ReturnType<typeof world>>;
let w: W; const make = async (o?: Parameters<typeof world>[0]) => (w = await world(o)); afterEach(() => w?.done());
const data = (r: Outcome) => (r as { data: any }).data, code = (p: Promise<unknown>) => p.then(() => 'ok', (e) => e.code);
const audit = () => w.repo.db.select<{ agent: string; op: string; outcome: string; summary: string; error: string | null }>('SELECT * FROM agent_audit ORDER BY id');

describe('access', () => {
  it('is off by default', async () => { await make({ enabled: false }); expect(await code(w.gate.call('get_summary', {}, w.as('full')))).toBe('disabled'); });
  it('needs a valid token; the hash alone is stored', async () => {
    await make(); expect(await code(w.gate.call('get_summary', {}, w.as(null)))).toBe('unauthorized'); expect(await code(w.gate.call('get_summary', {}, { token: 'bw_wrong', channel: 'http' }))).toBe('unauthorized');
    expect(JSON.stringify(await w.repo.db.select('SELECT * FROM agent_tokens'))).not.toContain(w.tokens.full);
  });
  it('tokenless mode reads only, and only once the owner allows it', async () => { await make(); await w.repo.setSetting('agent.open_read', true); expect(await code(w.gate.call('get_summary', {}, w.as(null)))).toBe('ok'); expect(await code(w.gate.call('create_reminder', { title: 'x', due_date: '2027-01-01' }, w.as(null)))).toBe('forbidden'); });
  it('a revoked token stops at once and loses its waiting requests', async () => {
    await make({ confirm: 'always' }); await w.gate.call('create_holding', FD, w.as('create'));
    const [t] = await w.repo.db.select<{ id: string }>("SELECT id FROM agent_tokens WHERE level='create'"); await revokeToken(w.repo, t.id);
    expect(await code(w.gate.call('get_summary', {}, w.as('create')))).toBe('unauthorized'); expect(await w.repo.db.select("SELECT status FROM agent_actions")).toEqual([{ status: 'rejected' }]);
  });
  it.each(OPS.map((o) => [o.name, o.level] as const))('%s refuses anyone below %s', async (name, level) => {
    await make(); for (const l of ['read', 'create', 'full'] as const) if (RANK[l] < RANK[level]) expect(await code(w.gate.call(name, {}, w.as(l)))).toBe('forbidden');
  });
  it('bulk needs the highest level of anything inside it', async () => { await make(); expect(await code(w.gate.call('bulk', { operations: [{ op: 'delete_holding', input: { id: 'x' } }] }, w.as('create')))).toBe('forbidden'); });
  it('limits how fast an agent can go, and recovers', async () => {
    let t = Date.now(); await make({ clock: () => t }); for (let i = 0; i < 120; i++) await w.gate.call('get_settings', {}, w.as('read'));
    expect(await code(w.gate.call('get_settings', {}, w.as('read')))).toBe('rate_limited'); expect(await code(w.gate.call('get_settings', {}, w.as('full')))).toBe('ok'); t += 61_000; expect(await code(w.gate.call('get_settings', {}, w.as('read')))).toBe('ok');
  });
});
describe('every read works', () => {
  it.each(OPS.filter((o) => o.read && !o.path.includes('{') && !['search', 'search_funds', 'simulate_sale', 'get_target_mix'].includes(o.name)).map((o) => o.name))('%s', async (n) => { await make(); await w.gate.call('create_holding', STOCK, w.as('full')); expect(data(await w.gate.call(n, {}, w.as('read')))).toBeTruthy(); });
  it('simulates a sale without recording it', async () => { await make(); const id = data(await w.gate.call('create_holding', STOCK, w.as('full'))).id, r = data(await w.gate.call('simulate_sale', { holding_id: id, units: 5, price: 150 }, w.as('read'))); expect(r).toMatchObject({ proceeds: 750, gain: 250, long_term: 250, tax_added: 0, price_status: 'given' }); expect(await w.repo.transactions()).toHaveLength(1); expect(await code(w.gate.call('simulate_sale', { holding_id: id, units: 11, price: 1 }, w.as('read')))).toBe('conflict'); });
  it('target mix needs targets, then splits new money', async () => { await make(); await w.gate.call('create_holding', STOCK, w.as('full')); expect(await code(w.gate.call('get_target_mix', {}, w.as('read')))).toBe('conflict'); await w.repo.setSetting('targets.all', { equity: 50, metals: 50 }); expect(data(await w.gate.call('get_target_mix', { new_money: 1000 }, w.as('read'))).items.map((x: any) => x.put_new_money)).toEqual([0, 1000]); });
  it('search', async () => { await make(); await w.gate.call('create_holding', FD, w.as('full')); expect(data(await w.gate.call('search', { q: 'state bank' }, w.as('read'))).items[0].entity).toBe('holding'); expect(data(await w.gate.call('search', { q: '%' }, w.as('read'))).items).toEqual([]); expect(data(await w.gate.call('search_funds', { q: 'parag' }, w.as('read'))).items).toEqual([]); });
});
describe('every record type can be added, read, changed and deleted', () => {
  it.each([
    ['holding', FD, { notes: 'renewed' }], ['transaction', { type: 'buy', date: '2025-02-01', units: 1, price: 5 }, { units: 2 }], ['plan', { type: 'sip', amount: 5000, day: 5, start_date: '2026-01-05' }, { amount: 6000 }],
    ['goal', { name: 'College', target_amount: 1e6, target_date: '2035-01-01' }, { target_amount: 2e6 }], ['remittance', { profile_id: 'p1', date: '2026-05-01', purpose: 'education', currency: 'USD', amount_foreign: 1000, amount_usd: 1000, amount_inr: 92000 }, { tcs_paid: 5 }], ['reminder', { title: 'Premium', due_date: '2027-01-01' }, { done: true }],
  ] as const)('%s', async (e, make1, change) => {
    await make(); const f = w.as('full'), hid = e === 'plan' ? data(await w.gate.call('create_holding', { kind: 'mf', symbol: '122639', name: 'Fund' }, f)).id : e === 'transaction' ? data(await w.gate.call('create_holding', STOCK, f)).id : null;
    const id = data(await w.gate.call(`create_${e}`, { ...make1, ...(hid ? { holding_id: hid } : {}) }, f)).id, got = data(await w.gate.call(`get_${e}`, { id }, f));
    expect(got.source).toBe('agent'); expect(got.created_at).toBeTruthy(); expect(got.updated_at).toBeTruthy();
    const up = await w.gate.call(`update_${e}`, { id, ...change }, f); expect(up.changes![0].fields.map((x) => x.field)).toContain(Object.keys(change)[0]); expect(data(await w.gate.call(`get_${e}`, { id }, f))).toMatchObject(change);
    await w.gate.call(`delete_${e}`, { id }, f); expect(await code(w.gate.call(`get_${e}`, { id }, f))).toBe('not_found');
    const ev = (await w.repo.db.select<{ type: string }>('SELECT type FROM events WHERE entity_id = ? ORDER BY id', [id])).map((x) => x.type); expect(ev).toEqual([`${e}.created`, `${e}.updated`, `${e}.deleted`]);
  });
  it('changing units works out the new amount', async () => { await make(); const h = data(await w.gate.call('create_holding', STOCK, w.as('full'))).id, [t] = await w.repo.transactions(); await w.gate.call('update_transaction', { id: t.id, units: 20 }, w.as('full')); expect((await w.repo.transactions())[0]).toMatchObject({ units: 20, amount: 2000, holding_id: h }); });
  it('refuses to overwrite a newer edit', async () => { await make(); const id = data(await w.gate.call('create_holding', FD, w.as('full'))).id; expect(await code(w.gate.call('update_holding', { id, notes: 'x', if_updated_at: '2020' }, w.as('full')))).toBe('conflict'); });
});
describe('validation', () => {
  it.each([
    ['create_holding', { ...FD, details: { ...FD.details, maturity_date: '2020-01-01' } }], ['create_holding', { ...FD, details: { ...FD.details, bogus: 1 } }], ['create_holding', { ...FD, extra: 1 }], ['create_holding', { kind: 'spaceship' }], ['create_holding', { ...FD, details: { ...FD.details, payout: 'hourly' } }],
    ['create_holding', { ...STOCK, symbol: "X'; DROP TABLE holdings;--" }], ['create_holding', { ...STOCK, transactions: [{ type: 'buy', date: '2999-01-01', units: 1, price: 1 }] }], ['create_holding', { ...STOCK, transactions: [{ type: 'rent', date: '2025-01-01', amount: 1 }] }], ['create_reminder', { title: 'x', due_date: '2026-02-30' }],
    ['create_reminder', { title: 'x'.repeat(201), due_date: '2027-01-01' }], ['set_price', { price: 5 }], ['set_price', { instrument: 'XAU', price: -1 }], ['list_holdings', { limit: 9999 }], ['import_document', { filename: '../../x.csv', content_base64: '' }], ['import_document', { filename: 'x.exe', content_base64: '' }],
  ])('%s refuses %j', async (n, i) => { await make(); expect(await code(w.gate.call(n, i, w.as('full')))).toBe('invalid'); expect((await w.repo.holdings()).length).toBe(0); });
  it('refuses selling more than is held', async () => { await make(); const id = data(await w.gate.call('create_holding', STOCK, w.as('full'))).id; expect(await code(w.gate.call('create_transaction', { holding_id: id, type: 'sell', date: '2025-06-01', units: 11, price: 1 }, w.as('full')))).toBe('conflict'); });
  it('unknown operations and people', async () => { await make(); expect(await code(w.gate.call('rm_rf', {}, w.as('full')))).toBe('not_found'); expect(await code(w.gate.call('create_holding', { ...FD, profile_id: 'nobody' }, w.as('full')))).toBe('not_found'); });
});
describe('approval', () => {
  it('changes nothing until the owner approves, then does exactly what was shown', async () => {
    await make({ confirm: 'always' }); const r = await w.gate.call('create_holding', FD, w.as('create')); expect(r.status).toBe('waiting_for_approval'); expect(await w.repo.holdings()).toEqual([]);
    const id = (r as { action_id: string }).action_id; expect(await approve(w.repo, id)).toBe('approved'); expect((await w.repo.holdings())[0].id).toBe((r as { changes: { id: string }[] }).changes[0].id);
    expect(data(await w.gate.call('get_action', { id }, w.as('read'))).status).toBe('approved'); await expect(approve(w.repo, id)).rejects.toThrow(/already decided/);
  });
  it('rejecting leaves everything alone', async () => { await make({ confirm: 'always' }); const r = await w.gate.call('create_holding', FD, w.as('create')); await reject(w.repo, (r as any).action_id); expect(await w.repo.holdings()).toEqual([]); expect((await audit()).at(-1)!.outcome).toBe('rejected'); });
  it('shows a new difference if the record changed while waiting', async () => {
    await make(); const id = data(await w.gate.call('create_holding', FD, w.as('full'))).id; await w.repo.setSetting('agent.confirm', 'always');
    const r = (await w.gate.call('update_holding', { id, notes: 'agent' }, w.as('full'))) as any; const [h] = await w.repo.holdings(); await w.repo.saveHolding({ ...h, notes: 'mine' });
    expect(await approve(w.repo, r.action_id)).toBe('changed'); expect((await w.repo.holdings())[0].notes).toBe('mine'); expect(await approve(w.repo, r.action_id)).toBe('approved'); expect((await w.repo.holdings())[0].notes).toBe('agent');
  });
  it('"edits" lets new records through but still asks before changes and deletions', async () => { await make({ confirm: 'edits' }); const c = await w.gate.call('create_holding', FD, w.as('full')); expect(c.status).toBe('done'); expect((await w.gate.call('delete_holding', { id: data(c).id }, w.as('full'))).status).toBe('waiting_for_approval'); });
  it('never queues a file or its password', async () => { await make({ confirm: 'always' }); await w.gate.call('import_document', { filename: 'h.csv', password: 'hunter2hunter2', content_base64: btoa('Symbol,Qty,Avg cost\nTCS,5,100') }, w.as('create')); const [a] = await w.repo.db.select<{ op: string; input: string }>('SELECT op, input FROM agent_actions'); expect(a.op).toBe('import_data'); expect(a.input).not.toContain('hunter2'); });
});
describe('retries and dry runs', () => {
  it('the same key never adds twice', async () => { await make(); const o = { idempotencyKey: 'k1' }, a = await w.gate.call('create_holding', FD, w.as('create'), o), b = await w.gate.call('create_holding', FD, w.as('create'), o); expect(b).toEqual(a); expect(await w.repo.holdings()).toHaveLength(1); expect(await code(w.gate.call('create_holding', STOCK, w.as('create'), o))).toBe('conflict'); });
  it('a retry after approval returns the saved result', async () => { await make({ confirm: 'always' }); const o = { idempotencyKey: 'k' }, a = (await w.gate.call('create_holding', FD, w.as('create'), o)) as any; expect(((await w.gate.call('create_holding', FD, w.as('create'), o)) as any).action_id).toBe(a.action_id); await approve(w.repo, a.action_id); expect((await w.gate.call('create_holding', FD, w.as('create'), o)).status).toBe('done'); expect(await w.repo.holdings()).toHaveLength(1); });
  it('a dry run shows the change and saves nothing', async () => { await make(); const r = await w.gate.call('create_holding', STOCK, w.as('create'), { dryRun: true }); expect(r.status).toBe('dry_run'); expect(r.changes).toHaveLength(2); expect(await w.repo.holdings()).toEqual([]); });
  it('bulk reports each item and lets later ones use earlier ones', async () => {
    await make(); const r = data(await w.gate.call('bulk', { operations: [{ op: 'create_reminder', input: { title: 'a', due_date: '2027-01-01' } }, { op: 'create_reminder', input: { title: 'b', due_date: 'soon' } }, { op: 'get_summary', input: {} }] }, w.as('create')));
    expect(r).toMatchObject({ succeeded: 1, failed: 2 }); expect(r.items.map((x: any) => x.ok)).toEqual([true, false, false]); expect(await w.repo.reminders()).toHaveLength(1);
  });
});
describe('import and export', () => {
  const file = { format: 'bharatwealth/1', holdings: [{ id: 'h1', ...STOCK }, { ...FD, details: {} }], transactions: [{ holding_id: 'h1', type: 'buy', date: '2025-03-01', units: 1, price: 50 }, { holding_id: 'nope', type: 'buy', date: '2025-03-01', units: 1, price: 50 }], prices: [{ holding_id: 'h1', price: 200, as_of: '2025-04-01' }] };
  it('reports every item, and importing again adds nothing', async () => {
    await make(); const a = data(await w.gate.call('import_data', file, w.as('create'))); expect(a.items.map((x: any) => x.status)).toEqual(['created', 'error', 'created', 'error', 'created']); expect(a).toMatchObject({ created: 3, failed: 2 });
    const b = data(await w.gate.call('import_data', file, w.as('create'))); expect(b.created).toBe(0); expect(await w.repo.transactions()).toHaveLength(2);
  });
  it('round-trips: export, import elsewhere, export again', async () => {
    await make(); const f = w.as('full'); await w.gate.call('import_data', file, f); await w.gate.call('create_holding', FD, f); await w.gate.call('create_goal', { name: 'Home', target_amount: 5e6, target_date: '2033-01-01', holding_ids: ['h1'] }, f); await w.gate.call('create_reminder', { title: 'KYC', due_date: '2027-02-02', holding_id: 'h1' }, f); await w.gate.call('create_remittance', { profile_id: 'p1', date: '2026-05-01', purpose: 'gift', currency: 'USD', amount_foreign: 10, amount_usd: 10, amount_inr: 920 }, f);
    const one = data(await w.gate.call('export_data', {}, f)); expect(importSchema.safeParse(one).success).toBe(true); const first = w; await make(); await w.repo.remove('profiles', 'p1');
    const res = data(await w.gate.call('import_data', one, w.as('create'))); expect(res.failed).toBe(0); const two = data(await w.gate.call('export_data', {}, w.as('read'))), sort = (x: any) => ({ ...x, exported_at: 0, holdings: [...x.holdings].sort((a: any, b: any) => (a.id < b.id ? -1 : 1)), transactions: [...x.transactions].sort((a: any, b: any) => (a.id < b.id ? -1 : 1)) }); expect(sort(two)).toEqual(sort(one)); first.done();
  });
});
describe('privacy and the log', () => {
  it('masks account numbers and PANs wherever they appear', async () => {
    await make(); await w.gate.call('create_holding', { ...FD, notes: 'PAN ABCDE1234F, a/c 1234 5678 9012' }, w.as('full'));
    for (const n of ['list_holdings', 'export_data', 'list_profiles', 'get_summary']) { const s = JSON.stringify(await w.gate.call(n, {}, w.as('read'))); expect(s).not.toMatch(/ABCDE1234F|123456789012|1234 5678 9012/); }
    expect(data(await w.gate.call('list_holdings', {}, w.as('read'))).items[0].folio).toBe('••••9012'); expect(mask({ pan: 'ABCDE1234F' }).pan).toBe('••••234F'); expect(scrub('₹11,87,239 on 2026-12-25')).toBe('₹11,87,239 on 2026-12-25');
  });
  it('will not save a masked value back over the real one', async () => { await make(); const id = data(await w.gate.call('create_holding', FD, w.as('full'))).id; expect(await code(w.gate.call('update_holding', { id, folio: '••••9012' }, w.as('full')))).toBe('invalid'); await w.gate.call('update_holding', { id, notes: 'n' }, w.as('full')); expect((await w.repo.holdings())[0].folio).toBe('123456789012'); });
  it('logs reads, writes and refusals with the agent name', async () => { await make(); await w.gate.call('get_summary', {}, w.as('read')); await w.gate.call('create_holding', FD, w.as('create')); await code(w.gate.call('create_holding', FD, w.as('read'))); expect((await audit()).map((a) => [a.agent, a.op, a.outcome])).toEqual([['Test agent', 'get_summary', 'done'], ['Test agent', 'create_holding', 'done'], ['Test agent', 'create_holding', 'denied']]); });
  it('an export file can never switch agent access on', async () => { await make(); const d = JSON.parse(await dump(w.repo.db)); expect(JSON.stringify(d)).not.toContain('agent.enabled'); d.tables.settings.push({ key: 'agent.enabled', value: 'true' }); await restore(w.repo.db, JSON.stringify(d)); expect((await w.repo.settings())['agent.enabled']).toBeUndefined(); });
  it('no operation touches settings, tokens or approvals', () => { expect(OPS.filter((o) => o.plan && /setting|token|approve|reject|audit|profile/.test(o.name))).toEqual([]); });
});
