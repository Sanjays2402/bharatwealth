import { useState } from 'react';
import { formatDate, todayIST } from '../../domain/dates';
import { formatNumber } from '../../domain/money';
import { mapCategory, isDirectPlan } from '../../live/amfi';
import { newId, type SchemeRow } from '../../db/repo';
import { holdingInsert, txInsert } from '../../db/repo';
import { PasswordNeeded, readFile } from '../../import/read';
import type { ImportDraft, ParseResult } from '../../import/types';
import type { Holding, Tx } from '../../domain/types';
import { Money, PageTitle, Section, TX_LABEL, useT } from '../common';
import { useApp } from '../store';
import { saveFile } from '../files';
import { redactLines } from '../../import/redact';

type Row = { d: ImportDraft; on: boolean; scheme: SchemeRow | null; into: Holding | null; dupes: number };
const same = (a: { date: string; type: string; units: number | null; amount: number }, b: typeof a) => a.date === b.date && a.type === b.type && Math.abs((a.units ?? 0) - (b.units ?? 0)) < 0.001 && Math.abs(a.amount - b.amount) < 1;
export function Import() {
  const { repo, profiles, profileId, holdings, txs, reload, refresh, say, go } = useApp(), t = useT();
  const [file, setFile] = useState<File | null>(null), [pw, setPw] = useState(''), [ask, setAsk] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [date, setDate] = useState(todayIST()), [res, setRes] = useState<ParseResult | null>(null), [rows, setRows] = useState<Row[]>([]), [owner, setOwner] = useState(profileId === 'all' ? profiles[0].id : profileId);
  const [shape, setShape] = useState<string[] | null>(null);
  const match = async (r: ParseResult, who: string): Promise<Row[]> => {
    const schemes = await repo.schemesByIsin([...new Set(r.drafts.map((d) => d.isin).filter((x): x is string => !!x))]);
    return r.drafts.map((d) => {
      const scheme = d.kind === 'mf' ? schemes.find((s) => s.isin === d.isin || s.isin2 === d.isin) ?? null : null;
      const into = holdings.find((h) => h.profile_id === who && h.kind === d.kind && (d.kind === 'mf' ? h.symbol === scheme?.code && !!scheme && (h.folio ?? '') === (d.folio ?? '') : !!d.symbol && h.symbol === d.symbol)) ?? null;
      const old = into ? txs.filter((x) => x.holding_id === into.id) : [], dupes = d.txs.filter((x) => old.some((o) => same(o, x))).length;
      return { d, on: dupes < d.txs.length || !into, scheme, into, dupes };
    });
  };
  const open = async (f: File, password?: string, assumed = date) => {
    setBusy(true); setErr(''); setFile(f); setRes(null); setShape(null);
    try { const r = await readFile(f, { password, assumedDate: assumed, onLines: (l) => setShape(redactLines(l)) }); setRows(await match(r, owner)); setRes(r); setAsk(''); setPw(''); }
    catch (e) { if (e instanceof PasswordNeeded) setAsk(e.message); else { setAsk(''); setErr(e instanceof Error ? e.message : String(e)); } }
    setBusy(false);
  };
  const save = async () => {
    const hs: Holding[] = [], ts: Tx[] = [];
    for (const r of rows.filter((x) => x.on)) {
      const id = r.into?.id ?? newId(), old = r.into ? txs.filter((x) => x.holding_id === id) : [];
      if (!r.into) hs.push({ id, profile_id: owner, kind: r.d.kind, name: r.scheme?.name ?? r.d.name, symbol: r.scheme?.code ?? r.d.symbol, institution: r.scheme?.amc ?? r.d.institution, folio: r.d.folio, details: { ...r.d.details, ...(r.scheme ? { category: mapCategory(r.scheme.category ?? '', r.scheme.name), plan: isDirectPlan(r.scheme.name) ? 'direct' : 'regular' } : {}), ...(r.d.isin ? { isin: r.d.isin } : {}) }, notes: null, created_at: '' });
      // Two identical instalments on one day are possible, so each stored match cancels only one new row.
      const left = [...old];
      for (const x of r.d.txs) { const i = left.findIndex((o) => same(o, x)); if (i >= 0) { left.splice(i, 1); continue; } ts.push({ ...x, id: newId(), holding_id: id }); }
    }
    await repo.db.batch([...hs.map(holdingInsert), ...(ts.length ? [txInsert(ts)] : [])]);
    await reload(); say(`Added ${hs.length} investments and ${ts.length} transactions`); go('holdings'); void refresh(true, ['nav', 'exchange']);
  };
  const noNavs = rows.some((r) => r.d.kind === 'mf' && r.d.isin && !r.scheme), n = rows.filter((r) => r.on).length;
  return <><PageTitle title="Import" note="files are read on this computer and never uploaded" />
    <div className="cols"><Section title="Mutual funds"><p>Get a <b>detailed</b> consolidated account statement from CAMS or KFintech, covering the full period since your first investment. It arrives by email as a PDF with a password you choose.</p></Section><Section title="Stocks and ETFs"><p>Download your holdings or tradebook as CSV or Excel from Zerodha, Groww, Upstox, Angel One, Dhan, ICICI Direct or HDFC Securities. A tradebook is better, because it has purchase dates.</p></Section></div>
    <div className="panel stack" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void open(f); }}><div className="form"><label className="field"><span>PDF, XLSX or CSV file</span><input type="file" accept=".pdf,.xlsx,.csv" style={{ paddingTop: 6 }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); }} /></label>
      <label className="field"><span>Add to</span><select value={owner} onChange={(e) => { setOwner(e.target.value); if (res) void match(res, e.target.value).then(setRows); }}>{profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="field"><span>Purchase date, if the file has none</span><input type="date" max={todayIST()} value={date} onChange={(e) => { setDate(e.target.value); if (file && res && e.target.value) void open(file, undefined, e.target.value); }} /></label></div>
      {ask && <form style={{ display: 'flex', gap: 8, alignItems: 'end' }} onSubmit={(e) => { e.preventDefault(); void open(file!, pw); }}><label className="field"><span>{ask}</span><input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} /></label><button className="btn dark">Open</button></form>}{busy && <p className="muted">Reading…</p>}</div>
    {err && <div className="notice error" role="alert">{err}</div>}
    {shape && (err || (res && (res.unread.length > 0 || res.drafts.some((d) => d.warnings.length > 0)))) && <div className="notice plain"><span>Something not read correctly? Save the layout of this file with every name and number blanked out, and send that instead of your statement.</span><button className="btn sm" onClick={() => void saveFile('statement-layout.csv', shape.join('\n'))}>Save blank layout</button></div>}
    {res && <Section title="Check before saving" note={`${res.drafts.length} found in ${res.source.toLowerCase()}`} right={<button className="btn primary" disabled={!n} onClick={() => void save()}>Add {n} to my investments</button>}>
      {noNavs && <div className="notice"><span>Some funds could not be matched to AMFI, so their price will not update. Refresh prices, then choose the file again.</span></div>}
      <div className="table-wrap"><table><thead><tr><th><span className="sr">Include</span></th><th>{t('Name')}</th><th className="r">{t('Units')}</th><th className="r">Net invested</th><th>{t('Transactions')}</th></tr></thead><tbody>{rows.map((r, i) => { const out = ['sell', 'swp', 'switch_out'], net = r.d.txs.reduce((a, x) => a + (x.type === 'dividend' ? 0 : out.includes(x.type) ? -x.amount : x.amount), 0), u = r.d.closingUnits ?? r.d.txs.reduce((a, x) => a + (out.includes(x.type) ? -1 : 1) * (x.units ?? 0), 0); return <tr key={i}><td><input type="checkbox" aria-label={`Include ${r.d.name}`} checked={r.on} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} /></td>
        <td>{r.scheme?.name ?? r.d.name}<span className="small muted">{[r.d.folio && `Folio ${r.d.folio}`, r.d.isin, r.d.symbol].filter(Boolean).join(' · ')}</span>{r.d.warnings.map((w) => <div key={w} className="notice small" style={{ marginTop: 6 }}>{w}</div>)}{r.into && <span className="small">Adds to your existing holding{r.dupes > 0 && `; ${r.dupes} already recorded and will be skipped`}</span>}</td><td className="r num">{formatNumber(u, 3)}</td><td className="r"><Money v={net} /></td>
        <td><details><summary>{r.d.txs.length} transactions</summary><table><tbody>{r.d.txs.map((x, j) => <tr key={j}><td className="num">{formatDate(x.date)}</td><td>{TX_LABEL[x.type]}</td><td className="r num">{x.units != null ? formatNumber(x.units, 3) : ''}</td><td className="r"><Money v={x.amount} /></td></tr>)}</tbody></table></details></td></tr>; })}</tbody></table></div>
      {res.unread.length > 0 && <details open><summary>{res.unread.length} lines could not be read. Add these by hand if they matter.</summary><ul className="small muted">{res.unread.slice(0, 50).map((x, i) => <li key={i}>{x}</li>)}</ul></details>}</Section>}</>;
}
