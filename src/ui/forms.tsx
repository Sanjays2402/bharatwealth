import { useMemo, useState } from 'react';
import { addDays, todayIST } from '../domain/dates';
import { IN_TYPES, KINDS, OUT_TYPES, isUnitKind, txTypesFor, type Holding, type Kind, type Plan, type Tx, type TxType } from '../domain/types';
import { replay } from '../domain/gains';
import { checkTx } from '../domain/txcheck';
import { formatMoney, formatNumber } from '../domain/money';
import { newId, type SchemeRow } from '../db/repo';
import { httpGet } from '../live/http';
import { isDirectPlan, mapCategory } from '../live/amfi';
import { EXCHANGE_PROVIDERS, npsSchemes, type SymbolHit } from '../live/providers';
import { autoName, FIELDS, initialValues, toRecord, validate, type Field, type Values } from './fields';
import { Confirm, Dialog, KIND_LABEL, Picker, TX_LABEL, useT } from './common';
import { useApp } from './store';

const HINT: Partial<Record<Kind, string>> = { mf: 'SIP, lump sum, ELSS, index', stock: 'NSE and BSE shares', etf: 'Index, gold and bond ETFs', reit: 'Listed property trusts', invit: 'Infrastructure trusts', fd: 'Banks and NBFCs', rd: 'Bank or post office', td: '1 to 5 years', nsc: '5 years', kvp: 'Doubles in 115 months', mis: 'Monthly payout', scss: 'Age 60 and above', ssy: "For a daughter's future", ppf: '15 years, tax free', epf: 'With VPF', nps: 'Tier 1 and Tier 2', gold: 'Coins, jewellery, digital', silver: 'Coins and bars', sgb: 'RBI gold bonds', crypto: 'BTC, ETH and more', real_estate: 'Home, land, shop', bond: 'Corporate, G-Sec, NCD', savings: 'Bank, NRE and NRO accounts', ulip: 'True return after charges', chit: 'Instalments and prize', other: 'Anything else' };
let npsList: Promise<{ code: string; name: string }[]> | null = null;

function Input({ f, v, err, onChange, onPick }: { f: Field; v: string | boolean; err?: string; onChange(x: string | boolean): void; onPick(name: string, extra?: Values): void }) {
  const { repo, live, settings, quotes } = useApp(), id = 'f-' + f.key;
  if (f.type === 'check') return <label className="check field wide" style={{ display: 'flex' }}><input type="checkbox" checked={!!v} onChange={(e) => onChange(e.target.checked)} /><span style={{ color: 'inherit' }}>{f.label}{f.help && <small> {f.help}</small>}</span></label>;
  const s = String(v ?? '');
  const provider = EXCHANGE_PROVIDERS.find((p) => p.id === settings.provider) ?? EXCHANGE_PROVIDERS[0];
  let input;
  switch (f.type) {
    case 'select': input = <select id={id} value={s} onChange={(e) => onChange(e.target.value)}>{f.options!.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>; break;
    case 'scheme': input = <Picker<SchemeRow> id={id} value={s} placeholder="parag flexi direct" onText={onChange} search={(q) => repo.searchSchemes(q, addDays(todayIST(), -45))} label={(x) => ({ key: x.code, main: x.name, note: `${x.amc ?? ''} · NAV ₹${x.nav}` })}
      onPick={(x) => { onChange(x.code); onPick(x.name, { category: mapCategory(x.category ?? '', x.name), plan: isDirectPlan(x.name) ? 'direct' : 'regular', institution: x.amc ?? '' }); }} />; break;
    case 'symbol': input = <Picker<SymbolHit> id={id} value={s} placeholder="Reliance" onText={onChange} search={(q) => provider.search?.(q, httpGet) ?? Promise.resolve([])} label={(x) => ({ key: x.symbol, main: x.name, note: `${x.exchange} · ${x.symbol}` })} onPick={(x) => { onChange(x.symbol); onPick(x.name); }} />; break;
    case 'coin': input = <Picker id={id} value={s} placeholder="Bitcoin" onText={onChange} search={async (q) => live.coins.filter((c) => `${c.symbol} ${c.name}`.toLowerCase().includes(q.toLowerCase()))} label={(x) => ({ key: x.id, main: x.name, note: x.symbol })} onPick={(x) => { onChange(x.id); onPick(x.name); }} />; break;
    case 'bond': input = <Picker id={id} value={s} placeholder="SGBAUG28V" onText={onChange} search={async (q) => [...quotes.values()].filter((x) => /^ex:SGB/.test(x.key) && x.key.toLowerCase().includes(q.toLowerCase())).slice(0, 45)} label={(x) => ({ key: x.key, main: x.key.slice(3), note: `Last close ${formatMoney(x.price, 'INR', { decimals: 2 })}` })} onPick={(x) => onChange(x.key.slice(3))} />; break;
    case 'nps': input = <Picker id={id} value={s} placeholder="HDFC tier I" onText={onChange} search={async (q) => { npsList ??= npsSchemes(httpGet); try { const w = q.toLowerCase().split(/\s+/); return (await npsList).filter((x) => w.every((y) => `${x.code} ${x.name}`.toLowerCase().includes(y))).slice(0, 30); } catch (e) { npsList = null; throw e; } }} label={(x) => ({ key: x.code, main: x.name, note: x.code })} onPick={(x) => onChange(x.code)} />; break;
    default: input = <input id={id} value={s} type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'number' || f.type === 'pct' ? 'decimal' : undefined} list={f.list && id + '-dl'} aria-invalid={!!err} aria-describedby={err ? id + '-e' : undefined} onChange={(e) => onChange(f.type === 'number' || f.type === 'pct' ? e.target.value.replace(/[₹,\s]/g, '') : e.target.value)} />;
  }
  const n = f.type === 'number' ? Number(s) : 0;
  return <div className={`field ${f.wide ? 'wide' : ''}`}><label htmlFor={id} className="muted" style={{ fontSize: 14 }}>{f.label}</label>{input}{f.list && <datalist id={id + '-dl'}>{f.list.map((x) => <option key={x} value={x} />)}</datalist>}
    {err ? <small className="err" id={id + '-e'}>{err}</small> : n >= 1000 && f.label.includes('₹') ? <small className="num">{formatMoney(n)}</small> : f.help && <small>{f.help}</small>}</div>;
}

export function AddDialog({ onClose }: { onClose(): void }) {
  const [kind, setKind] = useState<Kind | null>(null), t = useT();
  if (kind) return <HoldingForm kind={kind} onClose={onClose} onBack={() => setKind(null)} />;
  return <Dialog title={t('What do you want to add?')} onClose={onClose}><div className="kinds">{KINDS.map((k) => <button key={k} onClick={() => setKind(k)}>{t(KIND_LABEL[k])}<small>{HINT[k]}</small></button>)}</div></Dialog>;
}
export function HoldingForm({ kind, holding, onClose, onBack }: { kind: Kind; holding?: Holding; onClose(): void; onBack?(): void }) {
  const { repo, profiles, profileId, reload, refresh, say, go } = useApp(), t = useT(), unit = isUnitKind(kind);
  const [v, setV] = useState<Values>(() => holding ? { ...initialValues(kind), ...Object.fromEntries(FIELDS[kind].map((f) => { const x = f.in === 'root' ? holding[f.key as 'symbol'] : holding.details[f.key]; return [f.key, typeof x === 'boolean' ? x : x == null ? '' : String(x)]; })) } : initialValues(kind));
  const [name, setName] = useState<string | null>(holding?.name ?? null), [owner, setOwner] = useState(holding?.profile_id ?? (profileId === 'all' ? profiles[0].id : profileId)), [notes, setNotes] = useState(holding?.notes ?? '');
  const [first, setFirst] = useState<TxDraft>(emptyTx('buy')), [err, setErr] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const save = async () => {
    const e = validate(kind, v), tx = !holding && unit ? checkDraft(first, kind) : null;
    if (tx && 'errors' in tx) for (const [k, m] of Object.entries(tx.errors)) e['tx-' + k] = m;
    setErr(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    const { root, details } = toRecord(kind, v), id = holding?.id ?? newId();
    if (['stock', 'etf', 'reit', 'invit', 'sgb'].includes(kind) && root.symbol) { const s = root.symbol!.toUpperCase(); root.symbol = /\.(NS|BO)$/.test(s) ? s : s + '.NS'; }
    // Fields this form does not show (added by an import, say) are kept.
    const h: Holding = { id, profile_id: owner, kind, name: autoName(kind, v, unit || kind === 'mf' ? name : null), symbol: root.symbol ?? null, institution: root.institution ?? null, folio: root.folio ?? null, details: { ...Object.fromEntries(Object.entries(holding?.details ?? {}).filter(([k]) => !FIELDS[kind].some((f) => f.key === k))), ...details }, notes: notes.trim() || null, created_at: '' };
    if (FIELDS[kind].some((f) => f.key === 'name')) h.name = String(v.name).trim();
    try { await repo.saveHolding(h, tx && 'tx' in tx ? [{ ...tx.tx, id: newId(), holding_id: id }] : []); await reload(); go('holdings', id); say('Saved'); onClose(); void refresh(true, ['exchange', 'crypto', 'nps', 'nav']); }
    catch (x) { say(`Could not save: ${x}`); setBusy(false); }
  };
  const basic = FIELDS[kind].filter((f) => !/^[ecga]_(code|units)$/.test(f.key)), more = FIELDS[kind].filter((f) => !basic.includes(f));
  const field = (f: Field) => <Input key={f.key} f={f} v={v[f.key]} err={err[f.key]} onChange={(x) => { setV((o) => ({ ...o, [f.key]: x })); if (err[f.key]) setErr(({ [f.key]: _fixed, ...rest }) => rest); if (['scheme', 'symbol', 'coin'].includes(f.type ?? '')) setName(null); }} onPick={(n, extra) => { setName(n); if (extra) setV((o) => ({ ...o, ...extra })); }} />;
  return <Dialog title={holding ? holding.name : t(KIND_LABEL[kind])} onClose={onClose}><form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
    {name && name !== holding?.name && <p className="muted">{name}</p>}
    <div className="form">{basic.map(field)}
      {profiles.length > 1 && <label className="field"><span>Owner</span><select value={owner} onChange={(e) => setOwner(e.target.value)}>{profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      <label className="field wide"><span>Notes</span><textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={kind === 'stock' ? 'Corporate actions, reasons for buying, anything to remember' : ''} /></label></div>
    {more.length > 0 && <details open={more.some((f) => v[f.key])}><summary>Track with daily NPS NAVs</summary><div className="form">{more.map(field)}</div></details>}
    {!holding && unit && <><h3 className="sub">First purchase <span>add the rest afterwards</span></h3><TxFields d={first} set={setFirst} kind={kind} err={Object.fromEntries(Object.entries(err).filter(([k]) => k.startsWith('tx-')).map(([k, m]) => [k.slice(3), m]))} types={kind === 'mf' ? ['buy', 'sip'] : ['buy']} /></>}
    {(kind === 'ppf' || kind === 'ssy') && !holding && <p className="small muted">Save this first, then record each deposit with its date. Deposits made by the 5th earn interest for that month.</p>}
    <div className="actions">{onBack && <button type="button" className="btn" onClick={onBack}>{t('Back')}</button>}<button className="btn primary" disabled={busy}>{t('Save')}</button></div>
  </form></Dialog>;
}

interface TxDraft { type: TxType; date: string; units: string; price: string; amount: string; fees: string; note: string }
const emptyTx = (type: TxType): TxDraft => ({ type, date: todayIST(), units: '', price: '', amount: '', fees: '', note: '' });
const num = (s: string) => (s.trim() ? Number(s.replace(/[₹,\s]/g, '')) : null);
const checkDraft = (d: TxDraft, kind: Kind) => checkTx({ type: d.type, date: d.date, units: num(d.units), price: num(d.price), amount: num(d.amount), fees: num(d.fees), note: d.note }, kind);
function TxFields({ d, set, kind, err, types }: { d: TxDraft; set(d: TxDraft): void; kind: Kind; err: Record<string, string>; types: TxType[] }) {
  const trade = isUnitKind(kind) && [...IN_TYPES, ...OUT_TYPES].includes(d.type), grams = ['gold', 'silver', 'sgb'].includes(kind);
  const f = (k: keyof TxDraft, label: string, x: { type?: string; help?: string } = {}) => <div className="field"><label htmlFor={'t-' + k} className="muted" style={{ fontSize: 14 }}>{label}</label><input id={'t-' + k} type={x.type ?? 'text'} inputMode={x.type ? undefined : 'decimal'} value={d[k]} aria-invalid={!!err[k]} onChange={(e) => set({ ...d, [k]: e.target.value })} />{err[k] ? <small className="err">{err[k]}</small> : x.help && <small>{x.help}</small>}</div>;
  return <div className="form">{types.length > 1 && <label className="field"><span>Type</span><select value={d.type} onChange={(e) => set({ ...d, type: e.target.value as TxType })}>{types.map((k) => <option key={k} value={k}>{TX_LABEL[k]}</option>)}</select></label>}
    {f('date', 'Date', { type: 'date' })}
    {trade && f('units', grams ? 'Grams' : kind === 'mf' ? 'Units' : 'Quantity')}{trade && f('price', kind === 'mf' ? 'NAV (₹)' : grams ? 'Price a gram (₹)' : 'Price (₹)')}
    {d.type === 'bonus' && f('units', 'Free units received')}{d.type === 'split' && f('units', 'New shares for each old one', { help: 'Enter 5 if one share became five' })}
    {d.type !== 'bonus' && d.type !== 'split' && f('amount', 'Amount (₹)', { help: trade ? 'Worked out if you leave it empty' : undefined })}
    {trade && f('fees', 'Charges (₹)', { help: kind === 'gold' ? 'Making charges and GST' : 'Brokerage, STT, stamp duty' })}{f('note', 'Note', { type: 'text' })}</div>;
}
export function TxDialog({ h, tx, txs, onClose }: { h: Holding; tx?: Tx; txs: Tx[]; onClose(): void }) {
  const { repo, reload, say } = useApp(), types = txTypesFor(h.kind), t = useT();
  const [d, setD] = useState<TxDraft>(tx ? { type: tx.type, date: tx.date, units: tx.units == null ? '' : String(tx.units), price: tx.price == null ? '' : String(tx.price), amount: String(tx.amount), fees: tx.fees ? String(tx.fees) : '', note: tx.note ?? '' } : emptyTx(types[0]));
  const [err, setErr] = useState<Record<string, string>>({}), [asking, setAsking] = useState(false);
  const save = async () => {
    const r = checkDraft(d, h.kind);
    if ('errors' in r) { setErr(r.errors); return; }
    const next: Tx = { ...r.tx, id: tx?.id ?? newId(), holding_id: h.id };
    const over = isUnitKind(h.kind) ? replay(h, [...txs.filter((x) => x.id !== next.id), next]).oversold : 0;
    if (over > 1e-6) { setErr({ units: `This sells ${formatNumber(over, 3)} more units than you held on that date` }); return; }
    await repo.saveTxs([next]); await reload(); say('Saved'); onClose();
  };
  if (asking) return <Confirm title="Delete this transaction?" body="Your balance and returns will be worked out again without it." action="Delete" onNo={() => setAsking(false)} onYes={async () => { await repo.remove('transactions', tx!.id); await reload(); onClose(); }} />;
  return <Dialog title={tx ? 'Edit transaction' : t('Record transaction')} onClose={onClose}><form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}><p className="muted">{h.name}</p><TxFields d={d} set={setD} kind={h.kind} err={err} types={types} /><div className="actions">{tx && <button type="button" className="btn danger" onClick={() => setAsking(true)}>{t('Delete')}</button>}<button className="btn primary">{t('Save')}</button></div></form></Dialog>;
}
export function PlanDialog({ h, plan, onClose }: { h: Holding; plan?: Plan; onClose(): void }) {
  const { repo, reload, holdings } = useApp(), funds = useMemo(() => holdings.filter((x) => x.kind === 'mf' && x.id !== h.id), [holdings, h.id]);
  const [p, setP] = useState({ type: plan?.type ?? 'sip', amount: plan ? String(plan.amount) : '', day: String(plan?.day ?? 5), start: plan?.start_date ?? todayIST(), end: plan?.end_date ?? '', target: plan?.target_holding_id ?? '' }), [err, setErr] = useState('');
  const save = async () => {
    const amount = Number(p.amount.replace(/[₹,\s]/g, '')), day = Number(p.day);
    if (!(amount > 0)) return setErr('Enter an amount'); if (!(day >= 1 && day <= 28)) return setErr('Choose a day from 1 to 28'); if (p.end && p.end <= p.start) return setErr('The end date must be after the start'); if (p.type === 'stp' && !p.target) return setErr('Choose the fund it moves to');
    await repo.savePlan({ id: plan?.id ?? newId(), holding_id: h.id, type: p.type as Plan['type'], amount, day, start_date: p.start, end_date: p.end || null, target_holding_id: p.type === 'stp' ? p.target : null, active: 1 }); await reload(); onClose();
  };
  const set = (k: keyof typeof p) => (e: { target: { value: string } }) => setP({ ...p, [k]: e.target.value });
  return <Dialog title="Regular plan" onClose={onClose}><form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}><div className="form">
    <label className="field"><span>Type</span><select value={p.type} onChange={set('type')}><option value="sip">SIP: invest every month</option><option value="swp">SWP: withdraw every month</option><option value="stp">STP: move to another fund</option></select></label>
    <label className="field"><span>Monthly amount (₹)</span><input inputMode="decimal" value={p.amount} onChange={set('amount')} /></label><label className="field"><span>Day of month</span><input inputMode="numeric" value={p.day} onChange={set('day')} /></label>
    <label className="field"><span>Starts</span><input type="date" value={p.start} onChange={set('start')} /></label><label className="field"><span>Ends (optional)</span><input type="date" value={p.end} onChange={set('end')} /></label>
    {p.type === 'stp' && <label className="field"><span>Moves to</span><select value={p.target} onChange={set('target')}><option value="">Choose a fund</option>{funds.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}</div>
    {err && <p className="loss">{err}</p>}<p className="small muted">The plan reminds you of dates. Record each instalment once your units arrive, because the NAV is only known then.</p>
    <div className="actions">{plan && <button type="button" className="btn danger" onClick={async () => { await repo.remove('plans', plan.id); await reload(); onClose(); }}>Stop plan</button>}<button className="btn primary">Save</button></div></form></Dialog>;
}
export function PriceDialog({ title, k, unit, current, onClose }: { title: string; k: string; unit: string; current: number | null; onClose(): void }) {
  const { repo, reload, quotes } = useApp(), manual = quotes.get(k), [p, setP] = useState(manual ? String(manual.price) : current ? current.toFixed(2) : ''), [d, setD] = useState(todayIST()), [err, setErr] = useState('');
  const save = async () => { const n = Number(p.replace(/[₹,\s]/g, '')); if (!(n > 0)) return setErr('Enter a price above zero'); if (!d || d > todayIST()) return setErr('Choose a date up to today'); const at = Date.parse(d + 'T00:00:00+05:30'); await repo.saveQuotes([{ key: k, price: n, currency: 'INR', prev_close: null, high52: null, low52: null, as_of: at, fetched_at: Date.now(), source: 'Manual', name: null, manual: 1 }]); await reload(); onClose(); };
  return <Dialog title={title} onClose={onClose}><form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}><div className="form"><label className="field"><span>{unit}</span><input inputMode="decimal" value={p} onChange={(e) => setP(e.target.value)} /></label><label className="field"><span>As of</span><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></label></div>{err && <p className="loss">{err}</p>}<p className="small muted">Your number is used instead of the downloaded one until you remove it.</p>
    <div className="actions">{manual && <button type="button" className="btn" onClick={async () => { await repo.removeQuote(k); await reload(); onClose(); }}>Use downloaded price</button>}<button className="btn primary">Save</button></div></form></Dialog>;
}
