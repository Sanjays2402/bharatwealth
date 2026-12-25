import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { formatDate, type ISODate } from '../../domain/dates';
import { toUTC } from '../../domain/dates';

function useWidth() {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(640);
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(Math.max(240, e.contentRect.width))); o.observe(ref.current!); return () => o.disconnect(); }, []);
  return [ref, w] as const;
}
/** Axis labels drop needless zeros: ₹20.00 L reads ₹20 L. */
const short = (f: (v: number) => string) => (v: number) => f(v).replace(/(\.\d*?)0+(?=\D|$)/, '$1').replace(/\.(?=\D|$)/, '');
/** Round tick values covering [lo, hi]. In rupees these land on whole lakhs and crores. */
export function ticks(lo: number, hi: number, n = 4): number[] {
  if (hi <= lo) hi = lo + Math.max(1, Math.abs(lo) * 0.1);
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => x >= raw)!;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.999; v += step) out.push(v);
  return out;
}
export interface Series { name: string; color: string; points: { date: ISODate; value: number }[] }
/** Lines over time with a crosshair that lists every series. Arrow keys move it too. */
export function LineChart({ series, format, axis: axisRaw, label, height = 220 }: { series: Series[]; format(v: number): string; axis(v: number): string; label: string; height?: number }) {
  const axis = short(axisRaw), [ref, w] = useWidth(), [at, setAt] = useState<number | null>(null);
  const dates = [...new Set(series.flatMap((s) => s.points.map((p) => p.date)))].sort();
  const all = series.flatMap((s) => s.points.map((p) => p.value)), ys = ticks(Math.min(...all), Math.max(...all));
  const L = 64, R = 12, T = 8, B = 24, x0 = toUTC(dates[0]), x1 = Math.max(toUTC(dates[dates.length - 1]), x0 + 1);
  const x = (d: ISODate) => L + ((toUTC(d) - x0) / (x1 - x0)) * (w - L - R), y = (v: number) => T + (1 - (v - ys[0]) / (ys[ys.length - 1] - ys[0])) * (height - T - B);
  const move = (e: PointerEvent) => { const px = e.clientX - ref.current!.getBoundingClientRect().left; let b = 0; dates.forEach((d, i) => { if (Math.abs(x(d) - px) < Math.abs(x(dates[b]) - px)) b = i; }); setAt(b); };
  const d = at == null ? null : dates[at], n = Math.max(2, Math.min(6, Math.floor((w - L) / 130))), idx = [...new Set(Array.from({ length: n }, (_, i) => Math.round((i * (dates.length - 1)) / (n - 1))))];
  return <div className="section" style={{ gap: 8 }}>
    {series.length > 1 && <div className="legend">{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>}
    <div className="chart" ref={ref} tabIndex={0} role="img" aria-label={label} onPointerMove={move} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
      onKeyDown={(e) => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); setAt((a) => Math.max(0, Math.min(dates.length - 1, (a ?? dates.length - 1) + (e.key === 'ArrowLeft' ? -1 : 1)))); }}>
      <svg height={height} viewBox={`0 0 ${w} ${height}`} aria-hidden="true">
        {ys.map((v) => <g key={v}><line x1={L} x2={w - R} y1={y(v)} y2={y(v)} stroke="var(--hairline)" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{axis(v)}</text></g>)}
        {idx.map((i) => <text key={i} x={x(dates[i])} y={height - 6} textAnchor={i === 0 ? 'start' : i === dates.length - 1 ? 'end' : 'middle'}>{formatDate(dates[i]).replace(/ (\d{4})$/, (_, yy) => (x1 - x0 > 200 * 864e5 ? ` ${yy}` : ''))}</text>)}
        {series.map((s) => <path key={s.name} d={s.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join('')} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}
        {d && <line x1={x(d)} x2={x(d)} y1={T} y2={height - B} stroke="var(--border)" />}
        {series.map((s) => { const p = d ? s.points.find((q) => q.date === d) : s.points[s.points.length - 1]; return p && <circle key={s.name} cx={x(p.date)} cy={y(p.value)} r="5" fill={s.color} stroke="var(--canvas)" strokeWidth="2" />; })}
      </svg>
      {d && <div className="tip" style={{ top: 0, ...(x(d) > w / 2 ? { right: w - x(d) + 10 } : { left: x(d) + 10 }) }}><div className="muted">{formatDate(d)}</div>{series.map((s) => { const p = s.points.find((q) => q.date === d); return p && <div key={s.name}><span className="legend" style={{ display: 'inline' }}><i style={{ background: s.color }} /></span><span className="num">{format(p.value)}</span> <span className="muted">{s.name}</span></div>; })}</div>}
    </div>
  </div>;
}
export interface Part { key: string; name: string; value: number; color: string }
/** One whole split into parts. Always shown next to a table with the same numbers. */
export function SegmentedBar({ parts, format, label }: { parts: Part[]; format(v: number): string; label: string }) {
  const total = parts.reduce((s, p) => s + p.value, 0), [on, setOn] = useState<number | null>(null);
  let left = 0;
  const mids = parts.map((p) => { const m = left + p.value / 2; left += p.value; return m / total; });
  return <div className="chart"><div className="seg" role="group" aria-label={label}>{parts.map((p, i) => <button key={p.key} style={{ flex: `${p.value} 1 0`, background: p.color }} aria-label={`${p.name} ${format(p.value)}, ${((p.value / total) * 100).toFixed(1)}%`} onPointerEnter={() => setOn(i)} onPointerLeave={() => setOn(null)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} />)}</div>
    {on != null && parts[on] && <div className="tip" style={{ top: 34, ...(mids[on] > 0.5 ? { right: `${(1 - mids[on]) * 100}%` } : { left: `${mids[on] * 100}%` }) }}><span className="num">{format(parts[on].value)}</span> <span className="muted">{parts[on].name}, {((parts[on].value / total) * 100).toFixed(1)}%</span></div>}</div>;
}
export interface Bar { label: string; value: number; detail: string; faded?: boolean }
/** Columns from a zero baseline. Values sit on the caps when there is room, and in the tooltip always. */
export function Columns({ bars, format, axis: axisRaw, label, height = 200 }: { bars: Bar[]; format(v: number): string; axis(v: number): string; label: string; height?: number }) {
  const axis = short(axisRaw), [ref, w] = useWidth(), [on, setOn] = useState<number | null>(null);
  const ys = ticks(0, Math.max(1, ...bars.map((b) => b.value))), L = 64, B = 24, T = 18, top = ys[ys.length - 1], band = (w - L) / bars.length, bw = Math.min(24, Math.max(3, band - 2));
  const y = (v: number) => T + (1 - v / top) * (height - T - B), every = Math.ceil(56 / band), caps = band >= 64;
  return <div className="chart" ref={ref}><svg height={height} viewBox={`0 0 ${w} ${height}`} role="group" aria-label={label}>
    {ys.map((v) => <g key={v}><line x1={L} x2={w} y1={y(v)} y2={y(v)} stroke="var(--hairline)" /><text x={L - 8} y={y(v) + 4} textAnchor="end">{axis(v)}</text></g>)}
    {bars.map((b, i) => { const x = L + band * i + (band - bw) / 2, h = height - B - y(b.value), r = Math.min(4, h, bw / 2); return <g key={i} tabIndex={b.value ? 0 : -1} role="img" aria-label={`${b.label}: ${format(b.value)}. ${b.detail}`} onPointerEnter={() => setOn(i)} onPointerLeave={() => setOn(null)} onFocus={() => setOn(i)} onBlur={() => setOn(null)}>
      <rect x={L + band * i} y={T} width={band} height={height - T - B} fill="transparent" />
      {b.value > 0 && <path d={`M${x},${height - B}v${-(h - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${h - r}z`} fill={b.faded ? 'var(--border)' : 'var(--ink)'} opacity={on === i ? 0.75 : 1} />}
      {caps && b.value > 0 && <text x={x + bw / 2} y={y(b.value) - 6} textAnchor="middle">{axis(b.value)}</text>}
      {i % every === 0 && <text x={x + bw / 2} y={height - 6} textAnchor="middle">{b.label}</text>}</g>; })}
  </svg>{on != null && bars[on]?.value > 0 && <div className="tip" style={{ top: 0, ...(on > bars.length / 2 ? { right: w - (L + band * on) + 8 } : { left: L + band * (on + 1) + 8 }) }}><span className="num">{format(bars[on].value)}</span><div className="muted">{bars[on].label}. {bars[on].detail}</div></div>}</div>;
}
export const Range = ({ lo, hi, at }: { lo: number; hi: number; at: number }) => <div className="range" role="img" aria-label={`Between 52-week low ${lo} and high ${hi}`}><i style={{ left: `${Math.max(0, Math.min(1, (at - lo) / (hi - lo))) * 100}%` }} /></div>;
