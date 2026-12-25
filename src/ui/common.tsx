import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { HI } from '../i18n/hi';
import { formatMoney, formatPct, type FormatOptions } from '../domain/money';
import { formatDate, formatIST, todayIST } from '../domain/dates';
import { buildItems, isClosed } from '../domain/portfolio';
import { fxRate, makeCtx, type Valuation } from '../domain/valuation';
import type { AssetClass, Kind, TxType } from '../domain/types';
import { openExternal, useApp, type View } from './store';

export function useT() { const lang = useApp((s) => s.settings.lang); return useCallback((s: string) => (lang === 'hi' ? HI[s] ?? s : s), [lang]); }
/** The portfolio for whoever is selected, valued once per change. */
export function useView(): View {
  const { holdings, txs, quotes, profileId, profiles, now } = useApp();
  return useMemo(() => {
    const ctx = makeCtx(quotes, now), items = buildItems(profileId === 'all' ? holdings : holdings.filter((h) => h.profile_id === profileId), txs, ctx);
    return { items, open: items.filter((i) => !isClosed(i)), ctx, profiles: profileId === 'all' ? profiles : profiles.filter((p) => p.id === profileId) };
  }, [holdings, txs, quotes, profileId, profiles, now]);
}
/** Formats rupee amounts in the chosen display currency; falls back to rupees if there is no rate. */
export function useMoney() {
  const quotes = useApp((s) => s.quotes), cur = useApp((s) => s.settings.currency), now = useApp((s) => s.now);
  return useMemo(() => {
    const fx = fxRate(cur, makeCtx(quotes, now)), code = fx ? cur : 'INR', rate = fx?.rate ?? 1;
    const m = (inr: number, o?: FormatOptions) => formatMoney(inr / rate, code, { ...(code !== 'INR' && Math.abs(inr / rate) >= 1000 ? { decimals: 0 } : {}), ...o });
    return Object.assign(m, { code, fx, missing: !fx });
  }, [quotes, cur, now]);
}
export function Money({ v, compact, sign, tone }: { v: number | null | undefined; compact?: boolean; sign?: boolean; tone?: boolean }) {
  const m = useMoney();
  if (v == null) return <span className="muted">–</span>;
  const flat = Math.abs(v) < 0.5;
  return <span className={`num ${tone && !flat ? (v > 0 ? 'gain' : 'loss') : ''}`} title={compact ? m(v) : undefined}>{m(v, { compact, sign: sign ?? tone })}</span>;
}
export const Pct = ({ v, tone = true }: { v: number | null | undefined; tone?: boolean }) => <span className={`num ${tone && v && Math.abs(v) >= 0.00005 ? (v > 0 ? 'gain' : 'loss') : ''}`}>{formatPct(v)}</span>;

export const KIND_LABEL: Record<Kind, string> = { mf: 'Mutual fund', stock: 'Stock', etf: 'ETF', reit: 'REIT', invit: 'InvIT', fd: 'Fixed deposit', rd: 'Recurring deposit', td: 'Post office TD', nsc: 'NSC', kvp: 'KVP', mis: 'Monthly Income Scheme', scss: 'Senior Citizens Savings', ssy: 'Sukanya Samriddhi', ppf: 'PPF', epf: 'EPF', nps: 'NPS', gold: 'Gold', silver: 'Silver', sgb: 'Sovereign Gold Bond', crypto: 'Crypto', real_estate: 'Real estate property', bond: 'Bond', savings: 'Savings account', ulip: 'ULIP', chit: 'Chit fund', other: 'Other investment' };
export const CLASS_LABEL: Record<AssetClass, string> = { equity: 'Equity', fixed_income: 'Fixed income', retirement: 'Retirement', metals: 'Gold & silver', real_estate: 'Real estate', crypto: 'Crypto', other: 'Other' };
export const TX_LABEL: Record<TxType, string> = { buy: 'Buy', sip: 'SIP instalment', switch_in: 'Switch / STP in', sell: 'Sell', swp: 'SWP', switch_out: 'Switch / STP out', dividend: 'Dividend / distribution', bonus: 'Bonus units', split: 'Split', deposit: 'Deposit', employer_deposit: 'Employer deposit', withdrawal: 'Withdrawal', interest: 'Interest', rent: 'Rent' };
const FRESH: Record<Valuation['freshness'], string> = { live: 'Live', delayed: 'Delayed', closed: 'Market close', daily: 'Daily', manual: 'Entered by you', stale: 'Out of date', none: 'No price', computed: 'Calculated' };

/** Says what kind of price this is, in words, with the time it was struck. */
export function Fresh({ f, at, source, dateOnly, time = true }: { f: Valuation['freshness']; at: number | null; source?: string | null; dateOnly?: boolean; time?: boolean }) {
  const t = useT();
  const when = at ? (dateOnly || f === 'daily' || f === 'manual' ? formatDate(todayIST(at)) : formatIST(at)) : null;
  return <span title={[when, source].filter(Boolean).join(' · ') || undefined}><span className={`tag ${f === 'stale' || f === 'none' ? 'stale' : ''}`}>{t(FRESH[f])}</span>{time && when && <span className="muted small"> {when}</span>}</span>;
}
export const PageTitle = ({ title, note }: { title: string; note: string }) => { const t = useT(); return <h1 className="title">{t(title)} <span>{t(note)}</span></h1>; };
export const Section = ({ title, note, right, children }: { title: string; note?: string; right?: ReactNode; children: ReactNode }) => {
  const t = useT();
  return <section className="section" aria-label={t(title)}><div className="head"><h2 className="sub">{t(title)}{note && <span> {t(note)}</span>}</h2>{right}</div>{children}</section>;
};
export const Source = ({ url, children }: { url: string; children: ReactNode }) => <button className="link small muted" onClick={() => void openExternal(url)}>{children}</button>;
export function Dialog({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}><div className="stack"><div className="head"><h2 className="title">{title}</h2><button className="btn sm" onClick={onClose}>Close</button></div>{children}</div></dialog>;
}
export function Confirm({ title, body, action, onYes, onNo }: { title: string; body: string; action: string; onYes(): void; onNo(): void }) {
  return <Dialog title={title} onClose={onNo}><p>{body}</p><div className="actions"><button className="btn" onClick={onNo}>Cancel</button><button className="btn dark" onClick={onYes}>{action}</button></div></Dialog>;
}
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="panel stack"><p className="sub">{title}</p>{children}</div>;

/** Type-ahead list. The search function decides where results come from (local fund table, exchange search...). */
export function Picker<T>({ id, value, search, label, onPick, onText, placeholder }: { id: string; value: string; search(q: string): Promise<T[]>; label(x: T): { key: string; main: string; note?: string }; onPick(x: T): void; onText?(s: string): void; placeholder?: string }) {
  const [q, setQ] = useState(value), [hits, setHits] = useState<T[] | null>(null), [err, setErr] = useState(''), [at, setAt] = useState(0), typed = useRef(false);
  useEffect(() => { if (!typed.current) setQ(value); }, [value]);
  useEffect(() => {
    if (!typed.current || q.trim().length < 2) { setHits(null); return; }
    let on = true;
    const h = setTimeout(() => search(q).then((r) => { if (on) { setHits(r); setAt(0); setErr(''); } }, () => { if (on) { setHits([]); setErr('Search needs an internet connection. You can type the code yourself.'); } }), 250);
    return () => { on = false; clearTimeout(h); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const pick = (x: T) => { typed.current = false; setHits(null); setQ(label(x).main); onPick(x); };
  return <div className="picker">
    <input id={id} role="combobox" aria-expanded={!!hits} aria-controls={id + '-list'} aria-autocomplete="list" autoComplete="off" value={q} placeholder={placeholder}
      onChange={(e) => { typed.current = true; setQ(e.target.value); onText?.(e.target.value); }} onBlur={() => setTimeout(() => setHits(null), 150)}
      onKeyDown={(e) => { if (!hits?.length) return; if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => Math.min(a + 1, hits.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(a - 1, 0)); } else if (e.key === 'Enter') { e.preventDefault(); pick(hits[at]); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setHits(null); } }} />
    {hits && <ul id={id + '-list'} role="listbox">{hits.map((x, i) => { const l = label(x); return <li key={l.key} role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); pick(x); }}>{l.main}{l.note && <div className="muted small">{l.note}</div>}</li>; })}{!hits.length && <li className="muted">{err || 'No match'}</li>}</ul>}
  </div>;
}
