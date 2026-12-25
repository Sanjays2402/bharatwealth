import { useMemo } from 'react';
import { formatDate, todayIST } from '../../domain/dates';
import { formatMoney } from '../../domain/money';
import { benchmark, totals, upcoming, type Item } from '../../domain/portfolio';
import { fxRate, makeCtx } from '../../domain/valuation';
import { INDICES } from '../../live/providers';
import { freshness } from '../../domain/freshness';
import { LineChart, SegmentedBar } from '../charts/charts';
import { CLASS_LABEL, Fresh, Money, Pct, Section, useMoney, useT, useView } from '../common';
import { useApp } from '../store';
import { formatNumber } from '../../domain/money';

export function Overview() {
  const { open, items, ctx, profiles } = useView(), { snapshots, plans, go, nifty, quotes } = useApp(), m = useMoney(), t = useT();
  const s = useMemo(() => totals(open, ctx), [open, ctx]), all = useMemo(() => totals(items, ctx), [items, ctx]);
  // For NRIs: always show the other currency under the headline.
  const home = profiles.find((p) => p.home_currency !== 'INR')?.home_currency, second = m.code === 'INR' ? home : 'INR', fx = second && second !== 'INR' ? fxRate(second, ctx) : null;
  const ids = new Set(profiles.map((p) => p.id)), days = new Map<string, { v: number; i: number; n: number }>();
  for (const x of snapshots) if (ids.has(x.profile_id)) { const d = days.get(x.date) ?? { v: 0, i: 0, n: 0 }; days.set(x.date, { v: d.v + x.value, i: d.i + x.invested, n: d.n + 1 }); }
  const need = new Set(open.map((i) => i.h.profile_id)).size, hist = [...days].filter(([, d]) => d.n >= need).sort(([a], [b]) => (a < b ? -1 : 1));
  const rate = m.fx?.rate ?? 1, soon = upcoming(open, plans, ctx.today), movers = open.filter((i) => i.v.dayChange != null && Math.abs(i.v.dayChange) > 0.5).sort((a, b) => Math.abs(b.v.dayChange!) - Math.abs(a.v.dayChange!)).slice(0, 5);
  const eq = items.filter((i) => i.cls === 'equity' && i.v.flows?.length), bench = useMemo(() => benchmark(eq.flatMap((i) => i.v.flows!), nifty, ctx.today), [eq, nifty, ctx.today]), eqT = totals(eq, ctx);
  return <>
    <header className="section">
      <h1><span className="hero num"><Money v={s.netWorth} /></span> <span className="sub muted">{t('net worth')}{second && (second === 'INR' || fx) && <>, {formatMoney(second === 'INR' ? s.netWorth : s.netWorth / fx!.rate, second, { decimals: 0 })}</>}</span></h1>
      <dl className="figures">
        <div><dt>{t('Invested')}</dt><dd><Money v={s.invested} /></dd></div>
        <div><dt>{t('Gain')}</dt><dd><Money v={s.gain} tone /></dd><small><Pct v={s.invested ? s.gain / s.invested : null} /></small></div>
        <div><dt>{t('Day change')}</dt><dd><Money v={s.dayChange} tone /></dd><small><Pct v={s.dayBase ? s.dayChange / s.dayBase : null} /> {t('latest session')}</small></div>
        <div><dt>{t('Yearly return (XIRR)')}</dt><dd><Pct v={all.xirr} /></dd>{all.xirr != null && all.xirrCoverage < 0.995 && <small>Covers {Math.round(all.xirrCoverage * 100)}% of value; the rest has no dates</small>}</div>
        {s.loans > 0 && <div><dt>{t('Loans')}</dt><dd><Money v={-s.loans} /></dd><small>{t('Already taken off net worth')}</small></div>}
      </dl>
    </header>
    <Alerts stale={s.stale} unpriced={s.unpriced} />
    <Section title="Where it is" note="by type of asset"><SegmentedBar label="Share of value by type of asset" format={(v) => m(v)} parts={s.allocation.map((a) => ({ key: a.cls, name: t(CLASS_LABEL[a.cls]), value: a.value, color: `var(--c-${a.cls})` }))} />
      <div className="table-wrap"><table><thead><tr><th>{t('Asset')}</th><th className="r">{t('Invested')}</th><th className="r">{t('Value')}</th><th className="r">{t('Gain')}</th><th className="r">{t('Share')}</th></tr></thead><tbody>
        {s.allocation.map((a) => { const x = open.filter((i) => i.cls === a.cls), inv = x.reduce((n, i) => n + i.v.invested, 0); return <tr key={a.cls}><td><i className="swatch" style={{ background: `var(--c-${a.cls})` }} />{t(CLASS_LABEL[a.cls])}</td><td className="r"><Money v={inv} /></td><td className="r"><Money v={a.value} /></td><td className="r"><Money v={a.value - inv} tone /></td><td className="r num">{((a.value / s.value) * 100).toFixed(1)}%</td></tr>; })}</tbody></table></div></Section>
    <Section title="Over time" note="value each day you opened the app">{hist.length > 1 ? <><LineChart label={`Net worth from ${formatDate(hist[0][0])} to ${formatDate(hist[hist.length - 1][0])}`} format={(v) => m(v * rate)} axis={(v) => m(v * rate, { compact: true })} series={[{ name: t('Net worth'), color: 'var(--ink)', points: hist.map(([date, d]) => ({ date, value: d.v / rate })) }, { name: t('Invested'), color: 'var(--c-equity)', points: hist.map(([date, d]) => ({ date, value: d.i / rate })) }]} />{m.code !== 'INR' && <p className="small muted">Past values use today's exchange rate.</p>}
      <details><summary>Show as a table</summary><table><thead><tr><th>Date</th><th className="r">Net worth</th><th className="r">Invested</th></tr></thead><tbody>{hist.slice(-60).reverse().map(([d, x]) => <tr key={d}><td>{formatDate(d)}</td><td className="r"><Money v={x.v} /></td><td className="r"><Money v={x.i} /></td></tr>)}</tbody></table></details></> : <p className="muted">Your history starts today. The line appears once there are two days to join.</p>}</Section>
    <div className="cols">
      <Section title="Coming up" note="next 12 months" right={<button className="link small" onClick={() => go('dates')}>{t('All dates')}</button>}>{soon.length ? <table><tbody>{soon.slice(0, 6).map((u, i) => <tr key={i} className="click" onClick={() => go('holdings', u.h.id)}><td className="num muted">{formatDate(u.date)}</td><td>{u.h.name}<span className="small muted">{u.type === 'maturity' ? t('Maturity') : u.type.toUpperCase()}</span></td><td className="r"><Money v={u.amount} /></td></tr>)}</tbody></table> : <p className="muted">No maturities or SIPs in the next year.</p>}</Section>
      <Section title="Biggest moves" note="latest session">{movers.length ? <table><tbody>{movers.map((i) => <tr key={i.h.id} className="click" onClick={() => go('holdings', i.h.id)}><td>{i.h.name}<Fresh f={i.v.freshness} at={i.v.asOf} source={i.v.source} time={false} /></td><td className="r"><Money v={i.v.dayChange} tone /><span className="small"><Pct v={i.v.dayChange! / (i.v.value - i.v.dayChange!)} /></span></td></tr>)}</tbody></table> : <p className="muted">Nothing moved, or prices have not been downloaded yet.</p>}</Section>
    </div>
    <Section title="Markets" right={<button className="link small" onClick={() => go('markets')}>{t('All markets')}</button>}><IndexStrip /></Section>
    {bench && eqT.xirr != null && <Section title="Against the NIFTY 50" note="the same money on the same days"><dl className="figures"><div><dt>{t('Your equity')}</dt><dd><Pct v={eqT.xirr} /></dd><small>a year, on <Money v={eqT.value} /></small></div><div><dt>NIFTY 50</dt><dd><Pct v={bench.xirr} /></dd><small>a year, would be <Money v={bench.value} /></small></div><div><dt>{t('Difference')}</dt><dd><Money v={eqT.value - bench.value} tone /></dd><small>Index prices only: leaves out index dividends, roughly 1% a year</small></div></dl></Section>}
    {!quotes.size && <p className="muted small">Prices download automatically when you are online.</p>}
  </>;
}
export function Alerts({ stale, unpriced }: { stale: Item[]; unpriced: Item[] }) {
  const { go } = useApp(), names = (x: Item[]) => x.slice(0, 3).map((i) => i.h.name).join(', ') + (x.length > 3 ? ` and ${x.length - 3} more` : '');
  return <>{stale.length > 0 && <div className="notice" role="status"><span>Prices are out of date for {names(stale)}. Totals use the last known price.</span><button className="btn sm" onClick={() => go('holdings')}>See which</button></div>}{unpriced.length > 0 && <div className="notice" role="status"><span>No price yet for {names(unpriced)}. Shown at cost.</span></div>}</>;
}
export function IndexStrip() {
  const { quotes, now } = useApp(), ctx = makeCtx(quotes, now);
  return <div className="strip">{INDICES.map((i) => { const q = ctx.quotes.get(`idx:${i.symbol}`), f = freshness(q, 'exchange', now), c = q?.prev_close ? q.price - q.prev_close : null; return <div key={i.symbol}><div className="muted small">{i.name}</div>{q ? <><div className="v num">{formatNumber(q.price, 2)}</div><div className="small">{f !== 'stale' && c != null && <><Pct v={c / q.prev_close!} /> </>}<Fresh f={f} at={q.as_of} source={q.source} time={false} /> {f !== 'delayed' && <span className="muted">{formatDate(todayIST(q.as_of))}</span>}</div></> : <div className="muted">No price yet</div>}</div>; })}</div>;
}
