import { useState } from 'react';
import { formatDate, formatIST, fyEnd, fyLabel, fyOf, fyStart, todayIST } from '../../domain/dates';
import { totals, upcoming } from '../../domain/portfolio';
import { gainsCSV, holdingsCSV, toICS, transactionsCSV } from '../../domain/report';
import { loanOf } from '../../domain/valuation';
import type { Kind } from '../../domain/types';
import { CLASS_LABEL, Fresh, KIND_LABEL, Money, PageTitle, Section, useT, useView } from '../common';
import { saveFile } from '../files';
import { useApp } from '../store';
import { FamilyRecord } from './Planning';

export function Reports() {
  const { items, open, ctx, profiles } = useView(), { plans, reminders, say, now } = useApp(), t = useT(), cur = fyOf(ctx.today), years = [...new Set([cur, ...items.flatMap((i) => (i.v.replay?.realised ?? []).map((r) => fyOf(r.sellDate)))])].sort((a, b) => b - a), [fy, setFy] = useState(cur), s = totals(open, ctx);
  const save = async (name: string, text: string) => { if (await saveFile(name, text)) say('Saved'); }, day = todayIST();
  const [doc, setDoc] = useState<'worth' | 'family'>('worth');
  return <><PageTitle title="Reports" note="for your records, your accountant or a loan application" />
    <Section title="Download"><table><tbody>
      <tr><td>Investments today<span className="small muted">Units, prices with their dates, cost, value and return</span></td><td className="r"><button className="btn sm" onClick={() => void save(`holdings-${day}.csv`, holdingsCSV(open, profiles, (k) => KIND_LABEL[k as Kind]))}>CSV</button></td></tr>
      <tr><td>All transactions</td><td className="r"><button className="btn sm" onClick={() => void save(`transactions-${day}.csv`, transactionsCSV(items, profiles))}>CSV</button></td></tr>
      <tr><td>Capital gains <select aria-label="Financial year" style={{ width: 140, height: 32, marginLeft: 8 }} value={fy} onChange={(e) => setFy(Number(e.target.value))}>{years.map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}</select><span className="small muted">Every sale matched to its purchase, April to March</span></td><td className="r"><button className="btn sm" onClick={() => void save(`capital-gains-${fyLabel(fy).replace(' ', '-')}.csv`, gainsCSV(items, profiles, fyStart(fy), fyEnd(fy)))}>CSV</button></td></tr>
      <tr><td>Maturities, SIPs and reminders<span className="small muted">Opens in Google Calendar, Outlook or Apple Calendar. Amounts are left out.</span></td><td className="r"><button className="btn sm" onClick={() => void save('bharatwealth.ics', toICS(upcoming(open, plans, ctx.today, 3660), reminders, new Date(now).toISOString().replace(/[-:]|\.\d+/g, '')))}>Calendar</button></td></tr></tbody></table></Section>
    <div className="tabs" role="group" aria-label="Document"><button aria-pressed={doc === 'worth'} onClick={() => setDoc('worth')}>{t('Net worth statement')}</button><button aria-pressed={doc === 'family'} onClick={() => setDoc('family')}>{t('Family record')}</button></div>
    {doc === 'family' ? <FamilyRecord /> : <Section title="Net worth statement" note={`as of ${formatDate(ctx.today)}`} right={<button className="btn dark" onClick={() => window.print()}>Print or save as PDF</button>}>
      {profiles.map((p) => { const x = open.filter((i) => i.h.profile_id === p.id), v = totals(x, ctx); return x.length > 0 && <div key={p.id} className="table-wrap"><table><thead><tr><th>{p.name}</th><th>Price status</th><th className="r">{t('Invested')}</th><th className="r">{t('Value')}</th></tr></thead><tbody>{x.map((i) => <tr key={i.h.id}><td>{i.h.name}<span className="small muted">{t(KIND_LABEL[i.h.kind])}, {t(CLASS_LABEL[i.cls])}</span></td><td><Fresh f={i.v.freshness} at={i.v.asOf} /></td><td className="r"><Money v={i.v.invested} /></td><td className="r"><Money v={i.v.value} /></td></tr>)}{x.filter((i) => loanOf(i.h, ctx) > 0).map((i) => <tr key={i.h.id + 'l'}><td>Less: owed on {i.h.name}</td><td /><td /><td className="r"><Money v={-loanOf(i.h, ctx)} /></td></tr>)}<tr className="group"><td>{t('Net worth')}</td><td /><td className="r"><Money v={v.invested} /></td><td className="r"><Money v={v.netWorth} /></td></tr></tbody></table></div>; })}
      {profiles.length > 1 && <p className="sub">Family net worth <Money v={s.netWorth} /></p>}<p className="small muted">Prepared from your own records by BharatWealth on {formatIST(now)}. Not a certified valuation.</p></Section>}</>;
}
