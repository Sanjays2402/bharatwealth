import { expect, it } from 'vitest';
import { httpGet } from '../../src/live/http';
import { NavHistory } from '../../src/live/navhistory';
it('finds the NAV an instalment got, over a weekend and for an old date', async () => { const n = new NavHistory(httpGet), a = await n.on('122639', '2026-12-05', '2026-12-24'), b = await n.on('122639', '2026-01-26', '2026-12-24'); console.log(a, b); expect(a!.date).toBe('2026-12-07'); expect(a!.nav).toBeGreaterThan(50); expect(b!.date > '2026-01-25').toBe(true); });
