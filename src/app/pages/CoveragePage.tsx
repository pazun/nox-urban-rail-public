import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'wouter';
import { countryName } from '@core/places.ts';
import type { CatalogEntry, Mode } from '@core/schema.ts';
import { fold } from '@core/text.ts';
import references from '../../../data/catalog/reference-summary.json';
import { useCatalog } from '../lib/api.ts';
import { cityName, date, MODE, plural } from '../lib/format.ts';
import { MODES } from '../lib/view.ts';
import { Problem, Strip } from '../ui/bits.tsx';
import { ModeSample } from '../ui/MapFilter.tsx';
import { PageBar } from './PageBar.tsx';

const STATUS = { validated: 'Validated', checked: 'Checked', partial: 'Partial', missing: 'Missing' }, RANK = { validated: 0, checked: 1, partial: 2, missing: 3 };
interface Gap { country: string; city: string; name: string; network?: string; result: string; reason?: string }
const LISTS = references as { id: string; title: string; url: string; license: string; retrieved: string; total: number; found: number; gaps: Gap[] }[];
const SORT: Record<string, (a: CatalogEntry, b: CatalogEntry) => number> = {
  City: (a, b) => cityName(a).localeCompare(cityName(b)), Country: (a, b) => countryName(a.country).localeCompare(countryName(b.country)) || cityName(a).localeCompare(cityName(b)),
  Lines: (a, b) => b.counts.lines - a.counts.lines, Stations: (a, b) => b.counts.stations - a.counts.stations, Interchanges: (a, b) => b.counts.interchanges - a.counts.interchanges,
  'Timetabled': (a, b) => b.publishedTimes - a.publishedTimes, Status: (a, b) => RANK[a.coverage.status] - RANK[b.coverage.status] || cityName(a).localeCompare(cityName(b)),
};
const n = (x: number) => x.toLocaleString('en');
export function CoveragePage() {
  const { data, error, retry } = useCatalog(), [params, setParams] = useSearchParams(), [sort, setSort] = useState('Stations'), [flip, setFlip] = useState(false), [open, setOpen] = useState<string | null>(params.get('q'));
  const q = params.get('q') ?? '', show = params.get('show') ?? 'all', mode = params.get('mode') ?? 'all', put = (k: string, v: string) => setParams((p) => { const x = new URLSearchParams(p); if (v && v !== 'all') x.set(k, v); else x.delete(k); return x; }, { replace: true });
  useEffect(() => { document.title = 'Coverage | Nox Urban Rail'; }, []);
  const sum = useMemo(() => {
    if (!data) return null; const by = (s: string) => data.filter((e) => e.coverage.status === s).length, add = (f: (e: CatalogEntry) => number) => data.reduce((s, e) => s + f(e), 0), dates = data.map((e) => e.updated).filter(Boolean).sort();
    const modes = MODES.map((m) => ({ m, networks: data.filter((e) => e.byMode[m]).length, lines: add((e) => e.byMode[m]?.lines ?? 0), stations: add((e) => e.byMode[m]?.stations ?? 0), validated: data.filter((e) => e.byMode[m] && e.coverage.status === 'validated').length, timed: data.filter((e) => e.byMode[m] && e.timetable).length })).filter((x) => x.networks);
    const cc = new Map<string, CatalogEntry[]>(); for (const e of data) cc.set(e.country, [...(cc.get(e.country) ?? []), e]);
    const countries = [...cc].map(([c, l]) => ({ c, name: countryName(c), networks: l.length, lines: l.reduce((s, e) => s + e.counts.lines, 0), stations: l.reduce((s, e) => s + e.counts.stations, 0), validated: l.filter((e) => e.coverage.status === 'validated').length, timed: l.filter((e) => e.timetable).length })).sort((a, b) => b.stations - a.stations);
    return { networks: data.length, lines: add((e) => e.counts.lines), stations: add((e) => e.counts.stations), inter: add((e) => e.counts.interchanges), validated: by('validated'), checked: by('checked'), partial: by('partial'), timed: data.filter((e) => e.timetable).length, modes, countries, oldest: dates[0], newest: dates.at(-1) };
  }, [data]);
  const rows = useMemo(() => {
    const f = fold(q), r = (data ?? []).filter((e) => (show === 'all' || (show === 'timed' ? e.timetable : e.coverage.status === show)) && (mode === 'all' || e.modes.includes(mode as Mode)) && (!f || fold(`${e.id} ${cityName(e)} ${e.city.local} ${countryName(e.country)} ${e.names.en ?? ''}`).includes(f))).sort(SORT[sort]);
    return flip ? r.reverse() : r;
  }, [data, q, show, mode, sort, flip]);
  if (error && !data) return <main className="center"><Problem title="The coverage list did not load" text={error.message} action={<button className="btn primary" onClick={retry}>Try again</button>} /></main>;
  return (
    <div className="page"><PageBar />
      <main className="wrap">
        <h1>Coverage</h1>
        <p className="flag">Public source preview: only bundled open-provenance networks. See the <a href="https://rail.noxtransit.com/coverage">live atlas coverage</a> for the complete site.</p>
        <p className="hint">Recent corrections, audit dates and remaining gaps: <Link href="/coverage/updates">Coverage &amp; updates</Link>.</p>
        {sum && <>
          <p className="lede">The atlas holds {n(sum.networks)} city networks in {sum.countries.length} countries and territories: {n(sum.lines)} lines, {n(sum.stations)} stations and {n(sum.inter)} interchanges. Data was read {sum.oldest === sum.newest ? `on ${date(sum.newest)}` : `between ${date(sum.oldest)} and ${date(sum.newest)}`}.</p>
          <div className="meter" role="img" aria-label={`${sum.validated} validated, ${sum.checked} checked, ${sum.partial} partial`}><i style={{ flex: sum.validated }} className="ok" /><i style={{ flex: sum.checked }} className="so" /><i style={{ flex: sum.partial }} className="mid" /></div>
          <dl className="legend">
            <div><dt><i className="ok" />Validated: {sum.validated}</dt><dd>Stations and links agree with the operator’s own timetable feed, which does not come from OpenStreetMap.</dd></div>
            <div><dt><i className="so" />Checked: {sum.checked}</dt><dd>Every automatic check passes, but no independent source has confirmed the routes.</dd></div>
            <div><dt><i className="mid" />Partial: {sum.partial}</dt><dd>Usable, with at least one failed check. Open a row to see which.</dd></div>
            <div><dt>With departures: {sum.timed}</dt><dd>Published departure times from the operator’s feed. Everywhere else, times are estimates and say so.</dd></div>
          </dl>
          <h2 id="modes">By mode</h2>
          <div className="table-box plain-table"><table><thead><tr><th>Mode</th><th className="num">Cities</th><th className="num">Lines</th><th className="num">Stations</th><th className="num">Cities validated</th><th className="num">Cities with departures</th></tr></thead>
            <tbody>{sum.modes.map((x) => <tr key={x.m}><td><span className="mode-cell"><ModeSample mode={x.m} />{MODE[x.m]}</span></td><td className="num">{n(x.networks)}</td><td className="num">{n(x.lines)}</td><td className="num">{n(x.stations)}</td><td className="num">{x.validated}</td><td className="num">{x.timed}</td></tr>)}</tbody></table></div>
          <p className="hint">A station that several modes share counts once for each. Night and heritage lines are not in these figures.</p>
        </>}
        <h2 id="complete">Is anything missing?</h2>
        <p>Independent reference lists are not redistributed with the preview.</p>
        <div className="lists">{LISTS.map((l) => <details key={l.id} className="fold"><summary><span>{l.title.replace(/^List of /, '').replace(/^./, (c) => c.toUpperCase())}</span><b>{l.found} of {l.total}</b><span className="bar-line"><i style={{ width: `${(100 * l.found) / l.total}%` }} /></span></summary>
          <p className="hint"><a href={l.url} target="_blank" rel="noopener noreferrer">{l.title}</a>, {l.license}, read {date(l.retrieved)}. {l.gaps.length ? 'Not in the atlas:' : 'Every system on the list is in the atlas.'}</p>
          <ul className="later">{l.gaps.map((g) => <li key={g.city + g.name}><strong>{g.name}</strong>, {g.city}<small>{countryName(g.country)}{g.reason ? `. ${g.reason}` : g.network ? '. The city is here, this mode is not' : ''}</small></li>)}</ul></details>)}</div>
        {sum && <details className="fold by-country"><summary>By country<small>{sum.countries.length} countries and territories</small></summary><div className="table-box plain-table"><table><thead><tr><th>Country</th><th className="num">Networks</th><th className="num">Lines</th><th className="num">Stations</th><th className="num">Validated</th><th className="num">With departures</th></tr></thead><tbody>{sum.countries.map((c) => <tr key={c.c}><td>{c.name}</td><td className="num">{c.networks}</td><td className="num">{n(c.lines)}</td><td className="num">{n(c.stations)}</td><td className="num">{c.validated}</td><td className="num">{c.timed}</td></tr>)}</tbody></table></div></details>}
        <h2 id="networks">All networks</h2>
        <div className="filters"><input type="search" aria-label="Filter networks" placeholder="Filter by city or country" value={q} onChange={(e) => put('q', e.target.value)} />
          <select aria-label="Mode" value={mode} onChange={(e) => put('mode', e.target.value)}><option value="all">All modes</option>{MODES.map((m) => <option key={m} value={m}>{MODE[m]}</option>)}</select>
          <select aria-label="Show" value={show} onChange={(e) => put('show', e.target.value)}><option value="all">Any status</option><option value="validated">Validated</option><option value="checked">Checked</option><option value="partial">Partial</option><option value="timed">With departures</option></select><span>{plural(rows.length, 'network')}</span></div>
        <div className="table-box"><table>
          <thead><tr>{Object.keys(SORT).map((k) => <th key={k} aria-sort={sort === k ? (flip ? 'descending' : 'ascending') : undefined} className={/Lines|Stations|Interchanges|Timetabled/.test(k) ? 'num' : ''}><button onClick={() => (sort === k ? setFlip(!flip) : (setSort(k), setFlip(false)))}>{k}</button></th>)}<th><span className="sr">Details</span></th></tr></thead>
          <tbody>{rows.map((e) => { const on = open === e.id; return [
            <tr key={e.id} className={on ? 'on' : ''}><td><Link href={`/${e.id}`}>{cityName(e)}</Link><Strip colors={e.colors.slice(0, 12)} /></td><td>{countryName(e.country)}</td><td className="num">{e.counts.lines}</td><td className="num">{e.counts.stations}</td><td className="num">{e.counts.interchanges}</td><td className="num">{e.publishedTimes ? `${Math.round(e.publishedTimes * 100)}%` : 'none'}</td><td><span className={`status ${e.coverage.status}`}>{STATUS[e.coverage.status]}</span></td><td><button className="link" aria-expanded={on} onClick={() => setOpen(on ? null : e.id)}>{on ? 'Hide' : 'Details'}</button></td></tr>,
            on && <tr key={`${e.id}+`} className="more-row"><td colSpan={8}><div className="detail"><div><h3>Checks</h3><ul>{e.coverage.checks.map((c) => <li key={c.id} className={c.ok ? 'pass' : 'fail'}>{c.ok ? 'Passed: ' : 'Open: '}{c.text}</li>)}</ul></div><div><h3>Known gaps</h3>{e.coverage.gaps.length ? <ul>{e.coverage.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul> : <p>None recorded.</p>}<p>{e.modes.map((m) => `${MODE[m]}: ${plural(e.byMode[m]!.lines, 'line')}`).join(', ')}. Data from {date(e.updated)}. <Link href={`/admin/edit/${e.id}`}>Fill a gap in the editor</Link></p></div></div></td></tr>]; })}</tbody>
        </table></div>
      </main>
    </div>
  );
}
