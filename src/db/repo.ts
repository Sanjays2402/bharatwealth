import { one, type Database, type Param, type Stmt } from './database';
import type { Details, Goal, Holding, Plan, Profile, Quote, Reminder, Remittance, Tx } from '../domain/types';
import type { ISODate } from '../domain/dates';
import { todayIST } from '../domain/dates';
import type { Scheme } from '../live/amfi';
import { isOfficial } from '../live/official';

export const newId = () => crypto.randomUUID();
type HoldingRow = Omit<Holding, 'details'> & { details: string };
export const holdingInsert = (h: Holding): Stmt => ({
  sql: `INSERT INTO holdings (id,profile_id,kind,name,symbol,institution,folio,details,notes,source) VALUES (?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET profile_id=excluded.profile_id,kind=excluded.kind,name=excluded.name,symbol=excluded.symbol,institution=excluded.institution,folio=excluded.folio,details=excluded.details,notes=excluded.notes`,
  rows: [[h.id, h.profile_id, h.kind, h.name, h.symbol, h.institution, h.folio, JSON.stringify(h.details), h.notes, h.source ?? 'manual']],
});
export const txInsert = (txs: Tx[]): Stmt => ({
  sql: `INSERT INTO transactions (id,holding_id,type,date,units,price,amount,fees,note,source) VALUES (?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET type=excluded.type,date=excluded.date,units=excluded.units,price=excluded.price,amount=excluded.amount,fees=excluded.fees,note=excluded.note`,
  rows: txs.map((t) => [t.id, t.holding_id, t.type, t.date, t.units, t.price, t.amount, t.fees, t.note, t.source ?? 'manual']),
});
/** Insert, or update everything except id and source, for the simpler tables. */
export function upsert(table: 'profiles' | 'plans' | 'goals' | 'remittances' | 'reminders', row: Record<string, Param | undefined>): Stmt {
  const cols = Object.keys(row).filter((c) => row[c] !== undefined), upd = cols.filter((c) => c !== 'id' && c !== 'source');
  return { sql: `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')}) ON CONFLICT(id) DO UPDATE SET ${upd.map((c) => `${c}=excluded.${c}`).join(',')}`, rows: [cols.map((c) => row[c]!)] };
}
export const goalRow = (g: Goal) => ({ ...g, holding_ids: JSON.stringify(g.holding_ids) });
const istStart = (d: ISODate) => Date.parse(d + 'T00:00:00+05:30');

/** Newer wins, except that an exchange's own close for a day beats anyone else's price for that day after trading ended. */
const wins = (q: Quote, o: Quote) => { const same = todayIST(q.as_of) === todayIST(o.as_of), ended = (t: number) => t >= istStart(todayIST(t)) + 15.5 * 3_600_000; if (same && isOfficial(q.source) !== isOfficial(o.source) && ended(q.as_of) && ended(o.as_of)) return isOfficial(q.source); return q.as_of >= o.as_of; };
export class Repo {
  constructor(readonly db: Database) {}
  profiles = () => this.db.select<Profile>('SELECT id,name,relation,pan,residency,is_senior,home_currency,is_sample FROM profiles ORDER BY created_at, rowid');
  async holdings(): Promise<Holding[]> {
    return (await this.db.select<HoldingRow>('SELECT * FROM holdings ORDER BY created_at, rowid')).map((h) => ({ ...h, details: JSON.parse(h.details) as Details }));
  }
  transactions = () => this.db.select<Tx>('SELECT * FROM transactions ORDER BY date, rowid');
  async goals(): Promise<Goal[]> { return (await this.db.select<Omit<Goal, 'holding_ids'> & { holding_ids: string }>('SELECT * FROM goals ORDER BY target_date')).map((g) => ({ ...g, holding_ids: JSON.parse(g.holding_ids) as string[] })); }
  remittances = () => this.db.select<Remittance>('SELECT * FROM remittances ORDER BY date DESC');
  reminders = () => this.db.select<Reminder>('SELECT * FROM reminders ORDER BY due_date');
  saveGoal = (g: Goal) => this.db.batch([upsert('goals', goalRow(g))]);
  saveRemittance = (r: Remittance) => this.db.batch([upsert('remittances', { ...r })]);
  saveReminder = (r: Reminder) => this.db.batch([upsert('reminders', { ...r })]);
  /** Changes whenever anything a person cares about changes, including writes by the agent service. */
  async revision(): Promise<string> { const [r] = await this.db.select<{ e: number | null; a: number; u: string | null }>("SELECT (SELECT MAX(id) FROM events) AS e, (SELECT COUNT(*) FROM agent_actions WHERE status='pending') AS a, (SELECT MAX(id) FROM agent_audit) AS u"); return `${r.e}/${r.a}/${r.u}`; }
  plans = () => this.db.select<Plan>('SELECT * FROM plans');
  /** Everything needed to value the portfolio. Fund NAVs live in the scheme table and are joined in here. */
  async quotes(): Promise<Map<string, Quote>> {
    const m = new Map((await this.db.select<Quote>('SELECT * FROM quotes')).map((q) => [q.key, q]));
    const navs = await this.db.select<{ code: string; name: string; nav: number; nav_date: string; prev_nav: number | null; fetched_at: number }>(
      `SELECT code,name,nav,nav_date,prev_nav,fetched_at FROM mf_schemes WHERE code IN (SELECT symbol FROM holdings WHERE kind='mf')`);
    for (const n of navs) m.set(`mf:${n.code}`, { key: `mf:${n.code}`, price: n.nav, currency: 'INR', prev_close: n.prev_nav, high52: null, low52: null, as_of: istStart(n.nav_date), fetched_at: n.fetched_at, source: 'AMFI', name: n.name, manual: 0 });
    return m;
  }
  saveProfile = (p: Profile) => this.db.batch([one(
    `INSERT INTO profiles (id,name,relation,pan,residency,is_senior,home_currency,is_sample) VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name=excluded.name,relation=excluded.relation,pan=excluded.pan,residency=excluded.residency,is_senior=excluded.is_senior,home_currency=excluded.home_currency`,
    p.id, p.name, p.relation, p.pan, p.residency, p.is_senior, p.home_currency, p.is_sample)]);
  remove = (table: 'profiles' | 'holdings' | 'transactions' | 'plans' | 'goals' | 'remittances' | 'reminders', id: string) => this.db.batch([one(`DELETE FROM ${table} WHERE id = ?`, id)]);
  saveHolding = (h: Holding, txs: Tx[] = []) => this.db.batch([holdingInsert(h), ...(txs.length ? [txInsert(txs)] : [])]);
  saveTxs = (txs: Tx[]) => this.db.batch([txInsert(txs)]);
  savePlan = (p: Plan) => this.db.batch([one(
    `INSERT INTO plans (id,holding_id,type,amount,day,start_date,end_date,target_holding_id,active) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET type=excluded.type,amount=excluded.amount,day=excluded.day,start_date=excluded.start_date,end_date=excluded.end_date,target_holding_id=excluded.target_holding_id,active=excluded.active`,
    p.id, p.holding_id, p.type, p.amount, p.day, p.start_date, p.end_date, p.target_holding_id, p.active)]);

  /** An older quote never replaces a newer one. Feeds without a previous close get yesterday's stored price. */
  async saveQuotes(qs: Quote[]): Promise<void> {
    if (!qs.length) return;
    const old = new Map((await this.db.select<Quote>('SELECT * FROM quotes')).map((q) => [q.key, q]));
    // A price that loses to a better one can still supply the 52-week range the better one lacks.
    const ranges = qs.flatMap((q) => { const o = old.get(q.key); return o && !q.manual && !o.manual && !wins(q, o) && o.high52 == null && q.high52 != null && q.as_of > o.as_of - 7 * 86_400_000 ? [[q.high52, q.low52, q.key] as Param[]] : []; });
    if (ranges.length) await this.db.batch([{ sql: 'UPDATE quotes SET high52 = ?, low52 = ? WHERE key = ?', rows: ranges }]);
    const rows = qs.filter((q) => { const o = old.get(q.key); return !o || q.manual || wins(q, o); }).map((q): Param[] => {
      let prev = q.prev_close;
      const o = old.get(q.key);
      if (prev == null && o && !q.manual) {
        const newDay = todayIST(o.as_of) < todayIST(q.as_of);
        prev = !newDay ? o.prev_close : q.as_of - o.as_of < 4 * 86_400_000 ? o.price : null;
      }
      return [q.key, q.price, q.currency, prev, q.high52 ?? o?.high52 ?? null, q.low52 ?? o?.low52 ?? null, q.as_of, q.fetched_at, q.source, q.name, q.manual];
    });
    if (rows.length) await this.db.batch([{ sql: 'INSERT OR REPLACE INTO quotes (key,price,currency,prev_close,high52,low52,as_of,fetched_at,source,name,manual) VALUES (?,?,?,?,?,?,?,?,?,?,?)', rows }]);
  }
  removeQuote = (key: string) => this.db.batch([one('DELETE FROM quotes WHERE key = ?', key)]);

  saveSchemes = (s: Scheme[], now: number) => this.db.batch([{
    sql: `INSERT INTO mf_schemes (code,isin,isin2,name,amc,category,nav,nav_date,fetched_at) VALUES (?,?,?,?,?,?,?,?,?)
          ON CONFLICT(code) DO UPDATE SET prev_nav = CASE WHEN excluded.nav_date > nav_date THEN nav ELSE prev_nav END, isin=excluded.isin, isin2=excluded.isin2, name=excluded.name, amc=excluded.amc,
          category=excluded.category, nav=excluded.nav, nav_date=excluded.nav_date, fetched_at=excluded.fetched_at WHERE excluded.nav_date >= nav_date`,
    rows: s.map((x) => [x.code, x.isin, x.isin2, x.name, x.amc, x.category, x.nav, x.navDate, now]),
  }]);
  setPrevNav = (code: string, navDate: string, prev: number) => this.db.batch([one('UPDATE mf_schemes SET prev_nav = ? WHERE code = ? AND nav_date = ? AND prev_nav IS NULL', prev, code, navDate)]);
  /** Every word must appear, in any order: "parag flexi direct" works. Dead schemes are left out. */
  searchSchemes(q: string, activeSince: ISODate) {
    const words = q.trim().split(/\s+/).filter(Boolean).slice(0, 6);
    return this.db.select<SchemeRow>(`SELECT code,name,amc,category,nav,nav_date,isin,isin2 FROM mf_schemes WHERE nav_date >= ? ${words.map(() => `AND (name || ' ' || code || ' ' || IFNULL(isin,'')) LIKE ? ESCAPE '\\'`).join(' ')} ORDER BY name LIMIT 40`,
      [activeSince, ...words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`)]);
  }
  schemesByIsin = (isins: string[]) => isins.length
    ? this.db.select<SchemeRow>(`SELECT code,name,amc,category,nav,nav_date,isin,isin2 FROM mf_schemes WHERE isin IN (${isins.map(() => '?').join()}) OR isin2 IN (${isins.map(() => '?').join()})`, [...isins, ...isins])
    : Promise.resolve([]);

  saveIndexHistory = (symbol: string, h: { date: string; close: number }[]) => this.db.batch([{ sql: 'INSERT OR REPLACE INTO index_history VALUES (?,?,?)', rows: h.map((x) => [symbol, x.date, x.close]) }]);
  indexHistory = (symbol: string) => this.db.select<{ date: string; close: number }>('SELECT date, close FROM index_history WHERE symbol = ? ORDER BY date', [symbol]);
  saveSnapshot = (profile: string, date: string, value: number, invested: number) => this.db.batch([one('INSERT OR REPLACE INTO snapshots VALUES (?,?,?,?)', profile, date, value, invested)]);
  snapshots = () => this.db.select<{ profile_id: string; date: string; value: number; invested: number }>('SELECT * FROM snapshots ORDER BY date');
  async settings(): Promise<Record<string, unknown>> { return Object.fromEntries((await this.db.select<{ key: string; value: string }>('SELECT * FROM settings')).map((s) => [s.key, JSON.parse(s.value)])); }
  setSetting = (key: string, value: unknown) => this.db.batch([one('INSERT OR REPLACE INTO settings VALUES (?,?)', key, JSON.stringify(value))]);
  feedStatus = () => this.db.select<FeedStatus>('SELECT * FROM feed_status');
  saveFeedStatus = (f: FeedStatus) => this.db.batch([one('INSERT OR REPLACE INTO feed_status (feed,last_attempt,last_success,failures,retry_at,error) VALUES (?,?,?,?,?,?)', f.feed, f.last_attempt, f.last_success, f.failures, f.retry_at, f.error)]);
}
export interface SchemeRow { code: string; name: string; amc: string | null; category: string | null; nav: number; nav_date: string; isin: string | null; isin2: string | null }
export interface FeedStatus { feed: string; last_attempt: number; last_success: number | null; failures: number; retry_at: number; error: string | null }
