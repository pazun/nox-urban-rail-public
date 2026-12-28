import { useEffect, useRef, useState, type ReactNode } from 'react';
import { inkOn, onCanvas } from '@core/palette.ts';
import type { Line } from '@core/schema.ts';
import { languageName, lineName } from '../lib/format.ts';
import { useDark, usePrefs, type Theme } from '../lib/prefs.ts';

export function LineBadge({ line, lang = 'en', full }: { line: Line; lang?: string; full?: boolean }) {
  return <span className="badge" style={{ background: line.color, color: inkOn(line.color) }} title={lineName(line, lang)}>{full ? lineName(line, lang) : line.ref}</span>;
}
/** Beside a written line name: the short code, or a plain swatch when the operator uses names instead of codes. */
export function LineMark({ line }: { line: Line }) {
  const dark = useDark();
  return line.ref.length > 4 ? <span className="swatch" style={{ background: onCanvas(line.color, dark) }} aria-hidden="true" /> : <LineBadge line={line} />;
}
/** The city's own line colours, in one strip. */
export function Strip({ colors }: { colors: string[] }) {
  const dark = useDark();
  return <span className="strip" aria-hidden="true">{colors.map((c, i) => <i key={i} style={{ background: onCanvas(c, dark) }} />)}</span>;
}
const P: Record<string, string> = {
  back: 'M12 4 6 10l6 6', close: 'M5 5l10 10M15 5 5 15', swap: 'M7 4v12M4 13l3 3 3-3M13 16V4M10 7l3-3 3 3', star: 'M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.800 8.100l5-.7z', share: 'M10 12V3M6.500 6 10 2.800 13.500 6M5 9.500H4V17h12V9.500h-1', gear: 'M3 6h8M15 6h2M3 14h2M9 14h8M11 4v4M7 12v4', search: 'M9 3.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11M13 13l4 4', down: 'M5 8l5 5 5-5', walk: 'M10.500 3.500a1 1 0 1 0 .1 0M10 7l-1.500 4 2.500 2 1 4M8.500 11 7 17M10 7l3 2.500 2 .3M10 7 7 9v2', access: 'M9 3.200a1 1 0 1 0 .1 0M9 6.500v5h4l2 4.500M9 8.500h3.500M7 9.500a4 4 0 1 0 5 5.500', check: 'M4 10.500 8 14.500 16 5.500', pin: 'M10 17s5-5 5-8.700A5 5 0 0 0 5 8.300C5 12 10 17 10 17M10 7a1.600 1.600 0 1 0 .1 0', trash: 'M4 6h12M8 6V4h4v2M6 6l.7 10h6.600L14 6',
  up: 'M5 12l5-5 5 5', clock: 'M10 3a7 7 0 1 0 .1 0M10 6v4.300l3 1.800', eye: 'M2.500 10S5 5 10 5s7.500 5 7.500 5-2.500 5-7.500 5-7.500-5-7.500-5M10 8a2 2 0 1 0 .1 0', eyeoff: 'M4 13.500C3 12 2.500 10 2.500 10S5 5 10 5c1 0 2 .2 2.800.5M16 7.500c1 1.300 1.500 2.500 1.500 2.500S15 15 10 15c-.9 0-1.700-.1-2.400-.4M16 4 5 16.500', filter: 'M3 5h14M6 10h8M8.500 15h3',
  undo: 'M7 5 3.500 8.500 7 12M4 8.500h7a4.500 4.500 0 0 1 0 9H9', redo: 'M13 5l3.500 3.500L13 12M16 8.500H9a4.500 4.500 0 0 0 0 9h2', plus: 'M10 4v12M4 10h12',
};
export const Icon = ({ name }: { name: string }) => <svg className="ico" viewBox="0 0 20 20" aria-hidden="true"><path d={P[name]} /></svg>;
export function IconButton({ icon, label, onClick, pressed, disabled }: { icon: string; label: string; onClick?(): void; pressed?: boolean; disabled?: boolean }) {
  return <button type="button" className={`icon-btn${pressed ? ' on' : ''}`} aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon name={icon} /></button>;
}
/** The original Nox Transit mark: geometry and colours measured from the master artwork in docs/brand. It is made for a charcoal ground. */
export const Mark = () => <svg className="mark" viewBox="124 302 752 395" aria-hidden="true"><g fill="none" strokeWidth="27" strokeLinecap="round"><path stroke="#70da34" d="M137.6 672.5 494.5 315.5" /><path stroke="#fff" d="M494.5 315.5 862.5 683.5" /></g></svg>;
export const Brand = () => <><Mark /><span><b>Nox</b> Urban Rail</span></>;

export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null), fn = useRef(close); fn.current = close;
  useEffect(() => {
    if (!open) return;
    const d = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) fn.current(); }, k = (e: KeyboardEvent) => { if (e.key === 'Escape') fn.current(); };
    document.addEventListener('pointerdown', d); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('pointerdown', d); document.removeEventListener('keydown', k); };
  }, [open]);
  return ref;
}
export function Settings({ langs = [] }: { langs?: string[] }) {
  const [open, set] = useState(false), p = usePrefs(), ref = useDismiss(open, () => set(false));
  return (
    <div className="menu" ref={ref}>
      <IconButton icon="gear" label="Display settings" pressed={open} onClick={() => set(!open)} />
      {open && <div className="menu-pop" role="dialog" aria-label="Display settings">
        <label className="field"><span>Station names</span>
          <select value={p.lang} onChange={(e) => p.setLang(e.target.value)}><option value="en">English</option><option value="local">Local, as on the signs</option>{[...new Set([...langs, ...(p.lang !== 'en' && p.lang !== 'local' ? [p.lang] : [])])].map((l) => <option key={l} value={l}>{languageName(l)}</option>)}</select>
        </label>
        <fieldset className="field"><legend>Colours</legend><Segmented value={p.theme} onChange={(t) => p.setTheme(t as Theme)} options={[['auto', 'System'], ['light', 'Light'], ['dark', 'Dark']]} label="Colours" /></fieldset>
      </div>}
    </div>
  );
}
export function Segmented({ value, onChange, options, label }: { value: string; onChange(v: string): void; options: [string, string][]; label: string }) {
  return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([v, t]) => <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}>{t}</button>)}</div>;
}
export function Problem({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return <div className="problem" role="alert"><h2>{title}</h2>{text && <p>{text}</p>}{action}</div>;
}
export function ShareButton({ label = 'Share' }: { label?: string }) {
  const [done, set] = useState(false);
  const go = async () => {
    const url = location.href;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { try { await navigator.share({ url, title: document.title }); } catch { /* closed */ } return; }
    try { await navigator.clipboard.writeText(url); set(true); setTimeout(() => set(false), 1800); } catch { prompt('Copy this link', url); }
  };
  return <button type="button" className="btn quiet" onClick={go}><Icon name={done ? 'check' : 'share'} />{done ? 'Link copied' : label}</button>;
}
