import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import type { NetworkDoc } from '@core/schema.ts';
import { fold, matchScore, searchKeys } from '@core/text.ts';
import type { Names } from '@core/schema.ts';
import { languageName } from '../app/lib/format.ts';

export const Row = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <label className="f"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
/** Text that is committed on Enter or when the field loses focus, so one edit is one undo step. */
export function Text({ label, value, onCommit, hint, type = 'text', placeholder, check, area }: { label: string; value: string; onCommit(v: string): void; hint?: string; type?: string; placeholder?: string; check?(v: string): string | null; area?: boolean }) {
  const [v, set] = useState(value), id = useId(); useEffect(() => set(value), [value]);
  const bad = v !== value && check ? check(v.trim()) : null, done = () => { const t = v.trim(); if (t === value) return; if (check?.(t)) return; onCommit(t); };
  const p = { id, value: v, placeholder, 'aria-invalid': !!bad, 'aria-describedby': bad || hint ? `${id}-h` : undefined, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(e.target.value), onBlur: done };
  return <div className="f"><label htmlFor={id}>{label}</label>{area ? <textarea rows={3} {...p} /> : <input type={type} spellCheck={false} {...p} onKeyDown={(e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') set(value); }} />}{(bad || hint) && <small id={`${id}-h`} className={bad ? 'bad' : ''}>{bad ?? hint}</small>}</div>;
}
export const number = (min: number, max: number) => (s: string) => (s === '' || (Number.isFinite(+s) && +s >= min && +s <= max) ? null : `Enter a number from ${min} to ${max}.`);
export const Select = ({ label, value, options, onChange, hint }: { label: string; value: string; options: [string, string][]; onChange(v: string): void; hint?: string }) => <Row label={label} hint={hint}><select value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Row>;
export const Check = ({ label, value, onChange }: { label: string; value: boolean; onChange(v: boolean): void }) => <label className="tick"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
export const STATUS: [string, string][] = [['open', 'Open'], ['construction', 'Under construction'], ['planned', 'Planned'], ['closed', 'Closed']];
export const ACCESS: [string, string][] = [['unknown', 'Not known'], ['yes', 'Step-free'], ['limited', 'Partly step-free'], ['no', 'Has stairs']];
export const BASIS: [string, string][] = [['estimated', 'Estimate'], ['published', 'Published by the operator'], ['manual', 'Entered by hand']];
export const isDate = (s: string) => (!s || /^\d{4}(-\d{2}(-\d{2})?)?$/.test(s) ? null : 'Use a year, or a date like 2026-05-31.');
const LANGS = ['en', 'latin', 'ar', 'de', 'el', 'es', 'fa', 'fr', 'he', 'hi', 'it', 'ja', 'ko', 'pt', 'ru', 'tr', 'uk', 'zh', 'zh-Latn', 'ja-Latn', 'ko-Latn'];
const LN: Record<string, string> = { latin: 'Latin letters', 'zh-Latn': 'Pinyin', 'ja-Latn': 'Romaji', 'ko-Latn': 'Korean in Latin letters' }, langName = (k: string) => LN[k] ?? languageName(k);
export function NamesField({ names, onChange, local = 'Name on the signs' }: { names: Names; onChange(n: Names): void; local?: string }) {
  const have = Object.keys(names).filter((k) => k !== 'local'), rest = LANGS.filter((l) => !have.includes(l)), put = (k: string, v: string) => { const n = { ...names, [k]: v }; if (!v && k !== 'local') delete n[k]; onChange(n); }, [extra, setExtra] = useState<string[]>([]);
  const all = [...new Set(['en', ...have, ...extra])];
  return <div className="group"><Text label={local} value={names.local} check={(v) => (v ? null : 'A name is needed.')} onCommit={(v) => put('local', v)} />
    {all.map((k) => <Text key={k} label={langName(k)} value={names[k] ?? ''} onCommit={(v) => put(k, v)} />)}
    <select aria-label="Add a language" className="add" value="" onChange={(e) => setExtra([...extra, e.target.value])}><option value="">Add a language</option>{rest.filter((l) => !all.includes(l)).map((l) => <option key={l} value={l}>{langName(l)}</option>)}</select></div>;
}
/** Find a station by any of its names and pick it with mouse or keyboard. */
export function StationPick({ net, label, onPick, exclude = [], keep }: { net: NetworkDoc; label: string; onPick(id: string): void; exclude?: string[]; keep?: string | null }) {
  const id = useId(), [q, set] = useState(''), [i, setI] = useState(0), [open, setOpen] = useState(false), keys = useMemo(() => net.stations.map((s) => ({ s, k: searchKeys(s.names, [...s.altNames, s.id, ...(s.code ? [s.code] : [])]) })), [net.stations]), at = useMemo(() => { const m = new Map<string, Set<string>>(), ref = new Map(net.lines.map((l) => [l.id, l.ref])); for (const v of net.services) for (const x of v.stations) m.set(x, (m.get(x) ?? new Set()).add(ref.get(v.lineId) ?? '')); return m; }, [net.services, net.lines]);
  const cur = keep ? net.stations.find((s) => s.id === keep) : null, f = fold(q), hits = open && f ? keys.map((x) => ({ s: x.s, m: matchScore(x.k, f) })).filter((x) => x.m && !exclude.includes(x.s.id)).sort((a, b) => b.m - a.m).slice(0, 7).map((x) => x.s) : [];
  const go = (s: string) => { onPick(s); set(''); setOpen(false); };
  return <div className="f pick" onBlur={() => setOpen(false)}><label htmlFor={id}>{label}</label><input id={id} type="text" role="combobox" aria-expanded={!!hits.length} aria-controls={`${id}-l`} autoComplete="off" placeholder={cur ? cur.names.en ?? cur.names.local : 'Type a station name'} value={q} onFocus={() => setOpen(true)} onChange={(e) => { set(e.target.value); setOpen(true); setI(0); }} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(i + 1, hits.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(0, i - 1)); } else if (e.key === 'Enter' && hits[i]) { e.preventDefault(); go(hits[i].id); } else if (e.key === 'Escape') setOpen(false); }} />
    {!!hits.length && <ul id={`${id}-l`} role="listbox" className="pick-list">{hits.map((s, k) => <li key={s.id} role="option" aria-selected={k === i} onPointerMove={(e) => { if (e.movementX || e.movementY) setI(k); }} onPointerDown={(e) => { e.preventDefault(); go(s.id); }}><span>{s.names.en ?? s.names.local}</span><small>{[...(at.get(s.id) ?? [])].slice(0, 4).join(', ') || 'No line'}</small></li>)}</ul>}</div>;
}
export const Section = ({ title, children, open = true, count }: { title: string; children: ReactNode; open?: boolean; count?: number }) => <details className="sec" open={open}><summary>{title}{count !== undefined && <small>{count}</small>}</summary><div>{children}</div></details>;
