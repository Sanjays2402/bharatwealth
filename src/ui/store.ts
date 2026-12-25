import { create } from 'zustand';
import { openDatabase, type NativeBackups } from '../db';
import { Repo } from '../db/repo';
import { isTauri } from '../db/database';
import { httpGet } from '../live/http';
import { EXCHANGE_PROVIDERS, LiveService, type Feed } from '../live/service';
import type { Goal, Holding, Plan, Profile, Quote, Reminder, Remittance, Tx } from '../domain/types';
import { buildItems, totals, type History, type Item } from '../domain/portfolio';
import { makeCtx, type Ctx } from '../domain/valuation';
import { applyRateUpdate, type RateUpdate } from '../domain/rates';

export type Route = 'overview' | 'holdings' | 'dates' | 'goals' | 'markets' | 'tax' | 'calculators' | 'reports' | 'rates' | 'import' | 'agents' | 'settings';
export interface Settings { lang: 'en' | 'hi'; theme: 'system' | 'light' | 'dark'; currency: string; provider: string; slab: number; autoRefresh: boolean; [k: string]: unknown }
const DEFAULTS: Settings = { lang: 'en', theme: 'system', currency: 'INR', provider: 'yahoo', slab: 0.3, autoRefresh: true };

interface State {
  phase: 'loading' | 'ready' | 'failed'; error: string | null;
  repo: Repo; backups: NativeBackups | null; live: LiveService; liveTick: number;
  profiles: Profile[]; holdings: Holding[]; txs: Tx[]; plans: Plan[]; goals: Goal[]; remittances: Remittance[]; reminders: Reminder[]; pending: number; revision: string; quotes: Map<string, Quote>; snapshots: { profile_id: string; date: string; value: number; invested: number }[]; nifty: History;
  settings: Settings; now: number; route: Route; holdingId: string | null; profileId: string; toast: string | null; dialog: { kind: 'add' } | { kind: 'edit'; id: string } | null;
  init(): Promise<void>; reload(): Promise<void>; refresh(manual?: boolean, feeds?: Feed[]): Promise<void>;
  go(route: Route, holdingId?: string | null): void; set(p: Partial<State>): void; setSetting<K extends string>(k: K, v: unknown): Promise<void>; say(msg: string): void;
}
let toastTimer: ReturnType<typeof setTimeout>;
export const useApp = create<State>((set, get) => ({
  phase: 'loading', error: null, repo: null as unknown as Repo, backups: null, live: null as unknown as LiveService, liveTick: 0,
  profiles: [], holdings: [], txs: [], plans: [], goals: [], remittances: [], reminders: [], pending: 0, revision: '', quotes: new Map(), snapshots: [], nifty: [], settings: DEFAULTS, now: Date.now(), route: 'overview', holdingId: null, profileId: 'all', toast: null, dialog: null,
  async init() {
    try {
      const { db, backups } = await openDatabase();
      const repo = new Repo(db);
      const live = new LiveService({ repo, get: httpGet, provider: () => EXCHANGE_PROVIDERS.find((p) => p.id === get().settings.provider) ?? EXCHANGE_PROVIDERS[0], onChange: () => set((s) => ({ liveTick: s.liveTick + 1 })) });
      set({ repo, backups, live });
      await live.load(); await get().reload();
      live.coins = (get().settings.coins as typeof live.coins) ?? [];
      set({ phase: 'ready' });
      if (backups && get().settings['agent.enabled'] === true) void import('@tauri-apps/api/core').then(({ invoke }) => invoke('agent_start')).catch((e) => get().say(String(e)));
      if (backups) void dailyBackup(backups).catch((e) => get().say(`Automatic backup failed: ${e}`));
      if (get().settings.autoRefresh) void get().refresh();
      setInterval(() => { set({ now: Date.now() }); if (get().settings.autoRefresh && navigator.onLine) void get().refresh(); }, 30_000);
      // Picks up changes made by the agent service, which writes to the same database.
      setInterval(() => { void repo.revision().then((r) => { if (r !== get().revision) void get().reload(); }).catch(() => {}); }, 3000);
      window.addEventListener('online', () => void get().refresh());
    } catch (e) { set({ phase: 'failed', error: e instanceof Error ? e.message : String(e) }); }
  },
  async reload() {
    const { repo } = get();
    const revision = await repo.revision();
    const [goals, remittances, reminders, [{ n: pending }], profiles, holdings, txs, plans, quotes, snapshots, nifty, saved] = await Promise.all([repo.goals(), repo.remittances(), repo.reminders(), repo.db.select<{ n: number }>("SELECT COUNT(*) AS n FROM agent_actions WHERE status = 'pending'"), repo.profiles(), repo.holdings(), repo.transactions(), repo.plans(), repo.quotes(), repo.snapshots(), repo.indexHistory('^NSEI'), repo.settings()]);
    applyRateUpdate(saved['rates.small'] as RateUpdate | undefined);
    set((s) => ({ goals, remittances, reminders, pending, revision, profiles, holdings, txs, plans, quotes, snapshots, nifty, settings: { ...DEFAULTS, ...saved }, now: Date.now(), profileId: s.profileId === 'all' || profiles.some((p) => p.id === s.profileId) ? s.profileId : 'all' }));
  },
  async refresh(manual = false, feeds) {
    const { live, repo } = get();
    if (!get().profiles.length && !manual) return;
    const before = Math.max(0, ...[...live.status.values()].map((s) => s.last_attempt));
    await live.refresh(get().holdings, { manual, feeds });
    const added = await live.fetchMissing(get().holdings), changed = added || [...live.status.values()].some((s) => s.last_attempt > before);
    if (!changed) { if (manual && !feeds) get().say('Prices were just checked. Please wait a moment before trying again.'); return; }
    await get().reload();
    const s = get(), ctx = makeCtx(s.quotes);
    for (const p of s.profiles) {
      const items = buildItems(s.holdings.filter((h) => h.profile_id === p.id), s.txs, ctx), t = totals(items, ctx);
      // A day with missing prices would put a false dip in the history.
      if (items.length && !t.unpriced.length) await repo.saveSnapshot(p.id, ctx.today, t.netWorth, t.invested);
    }
    set({ snapshots: await repo.snapshots() });
  },
  go: (route, holdingId = null) => { set({ route, holdingId }); document.querySelector('.main')?.scrollTo(0, 0); },
  set: (p) => set(p),
  async setSetting(k, v) { set((s) => ({ settings: { ...s.settings, [k]: v } })); await get().repo.setSetting(k, v); },
  say(msg) { clearTimeout(toastTimer); set({ toast: msg }); toastTimer = setTimeout(() => set({ toast: null }), 5000); },
}));

async function dailyBackup(b: NativeBackups) {
  const last = Math.max(0, ...(await b.list()).filter((f) => f.name.includes('-auto')).map((f) => f.created));
  if (Date.now() - last > 20 * 3_600_000) await b.create('auto');
}
export async function openExternal(url: string) { if (isTauri()) { const { invoke } = await import('@tauri-apps/api/core'); await invoke('open_link', { url }); } else window.open(url, '_blank', 'noopener'); }

export interface View { items: Item[]; open: Item[]; ctx: Ctx; profiles: Profile[] }
// For browser tests only; removed from production builds.
if (import.meta.env.DEV && typeof window !== 'undefined') Object.assign(window, { __app: useApp });
