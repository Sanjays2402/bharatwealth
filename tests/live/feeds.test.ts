import { expect, it } from 'vitest';
import { httpGet } from '../../src/live/http';
import { yahoo } from '../../src/live/providers';
import { FEEDS, LiveService } from '../../src/live/service';
import { makeCtx, metalPerGram, valueHolding } from '../../src/domain/valuation';
import { memoryRepo, mk, person } from '../helpers';

it('every feed answers and prices a mixed portfolio', async () => {
  const repo = await memoryRepo(); await repo.saveProfile(person);
  const hs = [mk('mf', 'mf', '122639'), mk('st', 'stock', 'RELIANCE.NS'), mk('reit', 'reit', 'EMBASSY-RR.NS'), mk('btc', 'crypto', 'bitcoin'), mk('nps', 'nps', null, { e_code: 'SM008001', e_units: 10 })];
  for (const h of hs) await repo.saveHolding(h, [{ id: 't' + h.id, holding_id: h.id, type: 'buy', date: '2024-01-01', units: 1, price: 1, amount: 1, fees: 0, note: null }]);
  const s = new LiveService({ repo, get: httpGet, onChange: () => {}, provider: () => yahoo });
  await s.refresh(hs);
  const ctx = makeCtx(await repo.quotes());
  for (const f of FEEDS) console.log(f, s.status.get(f)?.error ?? 'ok');
  for (const h of hs) { const v = valueHolding(h, (await repo.transactions()).filter((t) => t.holding_id === h.id), ctx); console.log(h.id, v.value.toFixed(2), v.dayChange?.toFixed(2), v.freshness); expect(v.freshness).not.toBe('none'); }
  console.log('24K per gram', metalPerGram('XAU', ctx)); console.log('fx', [...ctx.quotes.keys()].filter((k) => k.startsWith('fx:')).length, 'history', (await repo.indexHistory('^NSEI')).length);
  console.log((await repo.searchSchemes('hdfc gold direct', '2026-12-01')).map((x) => `${x.code} ${x.name} [${x.category}]`));
  for (const f of FEEDS) expect(s.status.get(f)?.last_success, `${f}: ${s.status.get(f)?.error}`).toBeTruthy();
});
