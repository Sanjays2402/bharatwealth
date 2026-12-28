import { useEffect, useState } from 'react';
import { CURRENCIES, CURRENCY } from '../domain/money';
import { formatDate, formatIST } from '../domain/dates';
import { marketState } from '../domain/market';
import { loadSample } from '../data/sample';
import { newId } from '../db/repo';
import { Confirm, useMoney, useT } from './common';
import { AddDialog, HoldingForm } from './forms';
import { Dates } from './screens/Dates';
import { Holdings } from './screens/Holdings';
import { Import } from './screens/Import';
import { Markets } from './screens/Markets';
import { Overview } from './screens/Overview';
import { Settings } from './screens/Settings';
import { Agents } from './screens/Agents';
import { Calculators, Goals } from './screens/Plan';
import { QuickFind } from './screens/Planning';
import { Reports } from './screens/Reports';
import { Rates, Tax } from './screens/TaxRates';
import { useApp, type Route } from './store';

const NAV: [Route, string][] = [['overview', 'Overview'], ['holdings', 'Holdings'], ['dates', 'Dates & income'], ['goals', 'Goals'], ['markets', 'Markets'], ['tax', 'Tax'], ['calculators', 'Calculators'], ['reports', 'Reports'], ['rates', 'Rates'], ['import', 'Import'], ['agents', 'AI agents'], ['settings', 'Settings']];
const SCREEN: Record<Route, () => React.JSX.Element> = { overview: Overview, holdings: Holdings, dates: Dates, goals: Goals, calculators: Calculators, reports: Reports, agents: Agents, markets: Markets, tax: Tax, rates: Rates, import: Import, settings: Settings };

export function App() {
  const { phase, error, init, settings, profiles, route, dialog, set, holdings, toast } = useApp(), t = useT(), [ask, setAsk] = useState(false), [find, setFind] = useState(false);
  useEffect(() => { const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k' && useApp.getState().profiles.length && !document.querySelector('dialog[open]')) { e.preventDefault(); setFind(true); } }; addEventListener('keydown', key); return () => removeEventListener('keydown', key); }, []);
  useEffect(() => { void init(); }, [init]);
  useEffect(() => {
    const dark = matchMedia('(prefers-color-scheme: dark)'), apply = () => { document.documentElement.dataset.theme = settings.theme === 'system' ? (dark.matches ? 'dark' : 'light') : settings.theme; };
    apply(); dark.addEventListener('change', apply); return () => dark.removeEventListener('change', apply);
  }, [settings.theme]);
  useEffect(() => { document.documentElement.lang = settings.lang; }, [settings.lang]);
  if (phase === 'failed') return <div className="page"><div className="notice error" role="alert"><div>BharatWealth could not open your data. {error}<br />Nothing has been deleted.</div></div></div>;
  if (phase === 'loading') return <div className="page muted">Opening…</div>;
  if (!profiles.length) return <Welcome />;
  const Screen = SCREEN[route], editing = dialog?.kind === 'edit' ? holdings.find((h) => h.id === dialog.id) : null, close = () => set({ dialog: null });
  return <div className="app"><Side /><div className="main"><Top onFind={() => setFind(true)} /><main className="page">{profiles.some((p) => p.is_sample) && route !== 'settings' && <div className="notice plain small"><span>{t('This includes an invented sample family. Prices are real; people, amounts and history are not.')}</span><button className="btn sm" onClick={() => setAsk(true)}>{t('Remove sample data')}</button></div>}<Screen /></main></div>
    {dialog?.kind === 'add' && <AddDialog onClose={close} />}{editing && <HoldingForm kind={editing.kind} holding={editing} onClose={close} />}{find && <QuickFind screens={NAV} onClose={() => setFind(false)} />}{ask && <Confirm title="Remove the sample family?" body="This deletes the sample people and everything listed under them, including anything you added to them yourself." action="Remove" onNo={() => setAsk(false)} onYes={() => { setAsk(false); void removeSample(); }} />}{toast && <div className="toast" role="status">{toast}</div>}</div>;
}
async function removeSample() { const { repo, profiles, reload } = useApp.getState(); for (const p of profiles.filter((x) => x.is_sample)) await repo.remove('profiles', p.id); await reload(); }
function Side() {
  const { route, go, now, pending } = useApp(), t = useT(), m = marketState(now);
  return <aside className="side"><div className="brand">Bharat<span>Wealth</span></div><nav className="nav" aria-label="Main">{NAV.map(([r, l]) => <button key={r} aria-current={route === r ? 'page' : undefined} onClick={() => go(r)}>{t(l)}{r === 'agents' && pending > 0 && <span className="count">{pending}<span className="sr"> waiting for approval</span></span>}</button>)}</nav>
    <div className="side-foot small"><div><i className={`dot ${m.open ? 'on' : ''}`} />{t(m.open ? 'Market open' : 'Market closed')}</div><div className="muted">{m.reason === 'holiday' ? m.holiday : m.reason === 'weekend' ? 'Weekend' : m.reason === 'pre' ? 'Opens at 9:15 am' : m.reason === 'after' ? 'Closed at 3:30 pm' : 'Until 3:30 pm'}</div><div className="muted num">{formatIST(now).replace(/^.*?, /, '')}</div>{!m.calendarKnown && <div className="muted">Holiday list needs an update</div>}</div></aside>;
}
function Top({ onFind }: { onFind(): void }) {
  const { profiles, profileId, set, settings, setSetting, refresh, live, liveTick } = useApp(), t = useT(), m = useMoney(), [online, setOnline] = useState(navigator.onLine);
  useEffect(() => { const f = () => setOnline(navigator.onLine); addEventListener('online', f); addEventListener('offline', f); return () => { removeEventListener('online', f); removeEventListener('offline', f); }; }, []);
  void liveTick;
  const busy = live.running.size > 0, last = Math.max(0, ...[...live.status.values()].map((s) => s.last_success ?? 0)), failed = [...live.status.values()].filter((s) => s.failures > 0).length;
  const main = ['INR', 'USD', 'AED', 'SGD', 'GBP', ...profiles.map((p) => p.home_currency), settings.currency];
  return <div className="top">{profiles.length > 1 && <select aria-label="Whose investments" value={profileId} onChange={(e) => set({ profileId: e.target.value, holdingId: null })}><option value="all">{t('Everyone')}</option>{profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
    <select aria-label={t('Show values in')} value={settings.currency} onChange={(e) => void setSetting('currency', e.target.value)}>{CURRENCIES.filter((c) => main.includes(c.code)).map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}</select>
    {m.missing ? <span className="small muted">No {settings.currency} rate yet, showing ₹</span> : m.fx && m.code !== 'INR' && <span className="small muted num" title={CURRENCY.get(m.code)?.name}>₹{m.fx.rate.toFixed(2)} on {formatDate(new Date(m.fx.asOf + 198e5).toISOString())}{m.fx.manual && ', set by you'}</span>}
    <button className="btn sm" lang={settings.lang === 'en' ? 'hi' : 'en'} onClick={() => void setSetting('lang', settings.lang === 'en' ? 'hi' : 'en')}>{settings.lang === 'en' ? 'हिन्दी' : 'English'}</button><button className="btn sm" title="Ctrl+K" onClick={onFind}>{t('Find')}</button><span className="grow" />
    <span className="small muted">{!online ? `${t('Offline')}. ` : ''}{last ? `${t('Prices checked')} ${formatIST(last)}` : t('Never updated')}{failed > 0 && online && <>, <button className="link" onClick={() => set({ route: 'settings' })}>{failed} failed</button></>}</span>
    <button className="btn sm" disabled={busy} onClick={() => void refresh(true)}>{busy ? t('Refreshing…') : t('Refresh')}</button><button className="btn sm primary" onClick={() => set({ dialog: { kind: 'add' } })}>{t('Add investment')}</button></div>;
}
function Welcome() {
  const { repo, reload, refresh, settings, setSetting, set } = useApp(), t = useT(), [name, setName] = useState(''), [nri, setNri] = useState(false), [cur, setCur] = useState('USD'), [busy, setBusy] = useState(false);
  const start = async (sample: boolean) => { setBusy(true); if (sample) await loadSample(repo); else await repo.saveProfile({ id: newId(), name: name.trim() || 'Me', relation: 'Self', pan: null, residency: nri ? 'nri' : 'resident', is_senior: 0, home_currency: nri ? cur : 'INR', is_sample: 0 }); await reload(); if (!sample) set({ dialog: { kind: 'add' } }); void refresh(); };
  return <main className="page" style={{ maxWidth: 720, paddingTop: '12vh' }}><div className="head"><div className="brand" style={{ padding: 0 }}>Bharat<span>Wealth</span></div><button className="btn sm" lang={settings.lang === 'en' ? 'hi' : 'en'} onClick={() => void setSetting('lang', settings.lang === 'en' ? 'hi' : 'en')}>{settings.lang === 'en' ? 'हिन्दी' : 'English'}</button></div>
    <h1 className="hero" style={{ fontSize: 44, lineHeight: '50px' }}>{t('Track everything you own in India')} <span className="muted">{t('on this computer, with no account')}</span></h1>
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void start(false); }}><div className="form"><label className="field"><span>{t('Your name')}</span><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>{nri && <label className="field"><span>Home currency</span><select value={cur} onChange={(e) => setCur(e.target.value)}>{CURRENCIES.slice(1).map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}</select></label>}<label className="check wide"><input type="checkbox" checked={nri} onChange={(e) => setNri(e.target.checked)} />I live outside India (NRI)</label></div>
      <div className="actions" style={{ justifyContent: 'flex-start' }}><button className="btn primary" disabled={busy}>{t('Start with my own')}</button><button type="button" className="btn dark" disabled={busy} onClick={() => void start(true)}>{t('Try a sample family')}</button></div><p className="small muted">The sample family is invented. Delete it from Settings when you add your own.</p></form></main>;
}
