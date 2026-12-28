import { useState } from 'react';
import type { Mode, NetworkDoc } from '@core/schema.ts';
import { MODE, plural } from '../lib/format.ts';
import { MODES, type MapView, type StopKind } from '../lib/view.ts';
import { Icon, useDismiss } from './bits.tsx';

/** A short sample of the stroke that the diagram uses for this mode. */
export function ModeSample({ mode }: { mode: Mode }) {
  const w = { metro: 7.6, light_rail: 6, tram: 4.4, commuter: 7, monorail: 6.4, people_mover: 5.6 }[mode], core = { commuter: [2.6, ''], monorail: [2.2, '5 4'], people_mover: [2.4, '0.1 5'] }[mode as string] as [number, string] | undefined;
  return <svg className="sample" viewBox="0 0 26 12" aria-hidden="true"><path d="M5 6h16" stroke="currentColor" strokeWidth={w} strokeLinecap="round" />{core && <path className="sample-core" d="M5 6h16" strokeWidth={core[0]} strokeDasharray={core[1] || undefined} strokeLinecap="round" />}</svg>;
}
type Patch = Record<string, string | null>;
/** Mode buttons over the map, with the finer filters behind one more button. */
export function MapFilter({ net, view, set }: { net: NetworkDoc; view: MapView; set(p: Patch): void }) {
  const [open, setOpen] = useState(false), ref = useDismiss(open, () => setOpen(false));
  const live = net.lines.filter((l) => l.status !== 'closed'), modes = MODES.filter((m) => live.some((l) => l.mode === m)), night = live.filter((l) => l.night).length, old = live.filter((l) => l.heritage).length;
  const ops = net.operators.filter((o) => live.some((l) => l.operatorId === o.id)), on = (m: Mode) => !view.modes || view.modes.includes(m);
  // One press on "Tram" from the full map shows trams alone. Further presses add and remove modes.
  const press = (m: Mode) => { const next = !view.modes ? [m] : on(m) ? view.modes.filter((x) => x !== m) : [...view.modes, m]; set({ show: next.length && next.length < modes.length ? next.join('.') : null }); };
  const extra = Number(view.night) + Number(view.heritage) + Number(!!view.operator) + Number(view.stops !== 'all') + view.off.length;
  const free = net.stations.filter((s) => s.wheelchair === 'yes').length;
  const more = ops.length > 1 || night > 0 || old > 0 || net.stations.length > 8;
  return (
    <div className="map-filter" data-map-ui ref={ref}>
      <div className="mode-bar" role="group" aria-label="Modes on the map">
        {modes.length > 1 && <><button type="button" aria-pressed={!view.modes} onClick={() => set({ show: null })}>All rail</button>
          {modes.map((m) => <button key={m} type="button" aria-pressed={!!view.modes && on(m)} onClick={() => press(m)}><ModeSample mode={m} /><span>{MODE[m]}</span></button>)}</>}
        {more && <button type="button" className="more-btn" aria-expanded={open} aria-label={extra ? `More filters, ${extra} active` : 'More filters'} onClick={() => setOpen(!open)}><Icon name="filter" />{extra > 0 && <b>{extra}</b>}</button>}
      </div>
      {open && <div className="filter-pop" role="dialog" aria-label="Map filters">
        <fieldset className="field"><legend>Stations</legend>
          {([['all', 'All stations'], ['hubs', 'Interchanges only'], ['ends', 'Ends of lines only'], ['stepfree', `Step-free (${plural(free, 'station')} on record)`]] as [StopKind, string][]).map(([k, t]) => <label key={k} className="tick"><input type="radio" name="stops" checked={view.stops === k} onChange={() => set({ stops: k === 'all' ? null : k })} />{t}</label>)}</fieldset>
        {(night > 0 || old > 0) && <fieldset className="field"><legend>Also show</legend>
          {night > 0 && <label className="tick"><input type="checkbox" checked={view.night} onChange={(e) => set({ night: e.target.checked ? '1' : null })} />{plural(night, 'night line')}</label>}
          {old > 0 && <label className="tick"><input type="checkbox" checked={view.heritage} onChange={(e) => set({ heritage: e.target.checked ? '1' : null })} />{plural(old, 'heritage line')}</label>}</fieldset>}
        {ops.length > 1 && <label className="field"><span>Operator</span><select value={view.operator ?? ''} onChange={(e) => set({ operator: e.target.value || null })}><option value="">All operators</option>{ops.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
        {view.off.length > 0 && <p className="hint">{plural(view.off.length, 'line')} hidden. Bring lines back from the list of lines.</p>}
        {extra > 0 && <button type="button" className="btn" onClick={() => { set({ stops: null, night: null, heritage: null, operator: null, off: null, show: null }); setOpen(false); }}>Clear all filters</button>}
      </div>}
    </div>
  );
}
export function Legend({ net }: { net: NetworkDoc }) {
  const modes = MODES.filter((m) => net.lines.some((l) => l.mode === m && l.status !== 'closed'));
  return (
    <details className="block fold"><summary>How to read the map</summary><ul className="legend-list">
      {modes.map((m) => <li key={m}><ModeSample mode={m} />{MODE[m]}</li>)}
      <li><svg className="sample" viewBox="0 0 26 12" aria-hidden="true"><circle className="sample-stop" cx="13" cy="6" r="3.600" /></svg>Stop on one line</li>
      <li><svg className="sample" viewBox="0 0 26 12" aria-hidden="true"><rect className="sample-stop" x="4" y="2" width="18" height="8" rx="4" /></svg>Interchange, or several lines side by side</li>
      <li><svg className="sample" viewBox="0 0 26 12" aria-hidden="true"><path d="M3 6h20" stroke="currentColor" strokeWidth="2.500" strokeDasharray="0.1 5" strokeLinecap="round" /></svg>Short walk between two stations</li>
      <li><svg className="sample" viewBox="0 0 26 12" aria-hidden="true"><path d="M3 6h20" stroke="currentColor" strokeWidth="4" strokeDasharray="6 4" /></svg>Line that is not open yet</li>
    </ul><p className="hint">Small numbers beside the track name the lines on it, so colours are never the only clue.</p></details>
  );
}
