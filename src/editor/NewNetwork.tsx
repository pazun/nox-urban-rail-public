import { useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import * as O from '@core/editor/ops.ts';
import { slug, type ImportIssue, type ImportResult } from '@core/import/build.ts';
import { FIELDS, guessMapping, importTable, readTable, type Field, type Mapping } from '@core/import/table.ts';
import type { GtfsFeed } from '@core/import/gtfs.ts';
import { osmQuery } from '@core/import/osm.ts';
import { sceneToSvg } from '@core/layout/export.ts';
import { countryName } from '@core/places.ts';
import { migrate, type Bundle } from '@core/schema.ts';
import { parseBundle, type Report } from '@core/validate.ts';
import { api } from '../app/lib/api.ts';
import { MODE, plural } from '../app/lib/format.ts';
import { useDark } from '../app/lib/prefs.ts';
import { work } from './work.ts';

type How = 'blank' | 'table' | 'gtfs' | 'osm' | 'json';
const HOW: [How, string, string][] = [['blank', 'Start empty', 'Draw lines and stations yourself.'], ['table', 'Spreadsheet', 'A CSV file with one row per stop.'], ['gtfs', 'GTFS timetable', 'The zip file that many operators publish.'], ['osm', 'OpenStreetMap', 'Rail routes exported from Overpass.'], ['json', 'Nox Urban Rail file', 'A network exported from this editor.']];
type Feed = Pick<GtfsFeed, 'publisher' | 'version' | 'routes' | 'skipped'>;
export function NewNetwork() {
  const [how, setHow] = useState<How>('blank'), [f, setF] = useState({ local: '', en: '', country: '', id: '', lat: '', lon: '', source: '', url: '', license: '' }), [touched, setTouched] = useState(false), [, go] = useLocation(), dark = useDark();
  const [table, setTable] = useState<ReturnType<typeof readTable> | null>(null), [map, setMap] = useState<Mapping>({}), [feed, setFeed] = useState<Feed | null>(null), [pick, setPick] = useState<Set<string>>(new Set()), [json, setJson] = useState<Bundle | null>(null), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const [made, setMade] = useState<{ bundle: Bundle; issues: ImportIssue[]; report: Report; stats: ImportResult['stats'] | null } | null>(null);
  const id = touched ? f.id : slug(f.en || f.local), put = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => { setF({ ...f, [k]: e.target.value }); if (k === 'id') setTouched(true); setMade(null); };
  const reset = () => { setTable(null); setFeed(null); setJson(null); setMade(null); setErr(''); };
  const opts = () => ({ id, city: { local: f.local || f.en, ...(f.en && { en: f.en }) }, country: f.country.toUpperCase() });
  const file = async (x?: File) => {
    reset(); if (!x) return; setBusy('Reading the file…');
    try {
      if (how === 'table') { const t = readTable(await x.text()); if (!t.rows.length) throw new Error('This file has no rows.'); setTable(t); setMap(guessMapping(t.columns)); }
      else if (how === 'gtfs') { if (x.size > 900e6) throw new Error('This feed is larger than 900 MB. Ask the operator for a rail-only feed.'); const r = await work('gtfsRead', new Uint8Array(await x.arrayBuffer())); setFeed(r); setPick(new Set(r.routes.filter((y) => y.suggested).map((y) => y.id))); }
      else if (how === 'osm') { const r = await work('osmRead', await x.text()); setFeed({ publisher: 'OpenStreetMap', version: '', skipped: r.skipped, routes: r.lines.map((l) => ({ id: l.id, short: l.ref, long: l.name, type: 0, color: l.color ?? '', agency: l.operator ?? '', trips: l.trips, suggested: l.mode !== 'commuter', mode: l.mode })) }); setPick(new Set(r.lines.filter((l) => l.mode !== 'commuter').map((l) => l.id))); }
      else { const { bundle, issues } = parseBundle(migrate(JSON.parse(await x.text()))); if (!bundle) throw new Error(`This file does not fit the Nox Urban Rail format. ${issues[0].message}`); setJson(bundle); const n = bundle.network; setF({ ...f, local: n.city.local, en: n.city.en ?? '', country: n.country, id: n.id }); setTouched(true); }
    } catch (e) { setErr(e instanceof SyntaxError ? 'This is not a JSON file.' : (e as Error).message); }
    setBusy('');
  };
  const missing = !(f.local || f.en) ? 'Enter the name of the city.' : !/^[a-z]{2}$/i.test(f.country) ? 'Enter a two-letter country code, for example DE.' : !id || !/^[a-z0-9][a-z0-9-]*$/.test(id) ? 'The address needs lowercase letters, digits or dashes.' : how === 'blank' && !(f.lat && f.lon && Math.abs(+f.lat) <= 90 && Math.abs(+f.lon) <= 180) ? 'Enter where the city is, as latitude and longitude.' : how === 'table' && !table ? 'Choose a CSV file.' : how === 'gtfs' && !feed ? 'Choose a GTFS zip file.' : how === 'osm' && !feed ? 'Choose the file you exported from Overpass.' : (how === 'gtfs' || how === 'osm') && !pick.size ? 'Choose at least one route.' : how === 'json' && !json ? 'Choose a JSON file.' : '';
  const build = async () => {
    setErr(''); setMade(null); setBusy('Building the network…');
    try {
      let r: { bundle: Bundle; issues: ImportIssue[]; stats: ImportResult['stats'] | null };
      if (how === 'table') r = importTable(table!.rows, map, { ...opts(), source: f.source, sourceUrl: f.url });
      else if (how === 'gtfs') r = await work('gtfsBuild', { chosen: [...pick], opts: { ...opts(), license: f.license, url: f.url } });
      else if (how === 'osm') r = await work('osmBuild', { chosen: [...pick], opts: opts() });
      else if (how === 'json') { const b = structuredClone(json!), o = opts(); b.network = { ...b.network, ...o, city: { ...b.network.city, ...o.city } }; b.geometry.networkId = b.layout.networkId = id; r = { bundle: b, issues: [], stats: null }; }
      else r = { bundle: O.emptyBundle({ ...opts(), center: [+f.lon, +f.lat] }), issues: [], stats: null };
      if (how === 'table' && f.license) r.bundle.network.sources[0].license = f.license;
      if (r.bundle.network.services.length && !r.bundle.layout.nodes.length) { setBusy('Drawing the diagram…'); r.bundle.layout = await work('layout', r.bundle); r.bundle = O.sync(r.bundle, r.bundle); r.bundle.layout.origin = 'generated'; }
      const report = await work('validate', r.bundle); if (how === 'blank') { await create(r.bundle); return; } setMade({ ...r, report });
    } catch (e) { setErr((e as Error).message); }
    setBusy('');
  };
  const create = async (b: Bundle) => { setBusy('Creating…'); try { const r = await api<{ id: string }>('/admin/networks', { method: 'POST', body: b }); go(`/admin/edit/${r.id}`); } catch (e) { setErr((e as Error).message); setBusy(''); } };
  const pic = useMemo(() => (made?.bundle.layout.nodes.length ? sceneToSvg(made.bundle.network, made.bundle.layout, { lang: 'en', dark }) : ''), [made, dark]), fatal = made?.issues.some((i) => i.severity === 'error' && !i.row) || (made && !made.report.ok);
  return <div className="new"><h1>New network</h1>
    <fieldset className="how"><legend>How do you want to start?</legend>{HOW.map(([k, t, d]) => <label key={k}><input type="radio" name="how" checked={how === k} onChange={() => { setHow(k); reset(); }} /><span><strong>{t}</strong><small>{d}</small></span></label>)}</fieldset>
    <div className="new-grid"><label className="f"><span>City, in the local language</span><input type="text" value={f.local} onChange={put('local')} placeholder="München" /></label><label className="f"><span>City, in English</span><input type="text" value={f.en} onChange={put('en')} placeholder="Munich" /></label>
      <label className="f"><span>Country code</span><input type="text" value={f.country} maxLength={2} onChange={put('country')} placeholder="DE" />{/^[a-z]{2}$/i.test(f.country) && <small>{countryName(f.country.toUpperCase())}</small>}</label><label className="f"><span>Address</span><input type="text" value={id} onChange={put('id')} /><small>The page will be at /{id || 'munich'}</small></label>
      {how === 'blank' && <><label className="f"><span>Latitude</span><input type="text" inputMode="decimal" value={f.lat} onChange={put('lat')} placeholder="48.14" /></label><label className="f"><span>Longitude</span><input type="text" inputMode="decimal" value={f.lon} onChange={put('lon')} placeholder="11.57" /></label></>}</div>
    {how !== 'blank' && <label className="file big">{how === 'table' ? 'CSV file' : how === 'gtfs' ? 'GTFS zip file' : how === 'osm' ? 'Overpass answer, JSON' : 'JSON file'}<input type="file" key={how} accept={how === 'table' ? '.csv,.tsv,.txt,text/csv' : how === 'gtfs' ? '.zip' : '.json'} onChange={(e) => void file(e.target.files?.[0])} /></label>}
    {how === 'osm' && <section><h2>Get the data</h2><p className="soft">Enter a point in the city, run this query at <a href="https://overpass-turbo.eu/" target="_blank" rel="noreferrer">overpass-turbo.eu</a>, then choose Export, raw data as JSON.</p><div className="new-grid"><label className="f"><span>Latitude</span><input type="text" inputMode="decimal" value={f.lat} onChange={put('lat')} placeholder="48.14" /></label><label className="f"><span>Longitude</span><input type="text" inputMode="decimal" value={f.lon} onChange={put('lon')} placeholder="11.57" /></label></div>{f.lat && f.lon && Math.abs(+f.lat) <= 90 && Math.abs(+f.lon) <= 180 && <label className="f"><span>Overpass query</span><textarea readOnly rows={5} value={osmQuery([+f.lon, +f.lat])} onFocus={(e) => e.target.select()} /></label>}</section>}
    {table && <section><h2>Match the columns</h2><p className="soft">{plural(table.rows.length, 'row')} found. Check that each field points to the right column.</p><div className="new-grid three">{(Object.keys(FIELDS) as Field[]).map((k) => <label key={k} className="f"><span>{FIELDS[k].label}{FIELDS[k].need ? '' : ' (optional)'}</span><select value={map[k] ?? ''} onChange={(e) => { setMap({ ...map, [k]: e.target.value || undefined }); setMade(null); }}><option value="">Not in the file</option>{table.columns.map((c) => <option key={c} value={c}>{c}</option>)}</select>{map[k] && <small>For example: {table.rows.map((r) => r[map[k]!]).find(Boolean) ?? 'empty'}</small>}</label>)}</div></section>}
    {feed && <section><h2>Choose the routes</h2><p className="soft">{feed.publisher}{feed.version ? `, version ${feed.version}` : ''}. {plural(feed.routes.length, how === 'osm' ? 'line' : 'rail route')} found, {plural(feed.skipped, how === 'osm' ? 'route without named stops' : 'other route', how === 'osm' ? 'routes without named stops' : undefined)} left out.</p>{!feed.routes.length && <p className="warn">This feed has no rail routes.</p>}<ul className="routes">{feed.routes.map((r) => <li key={r.id}><label className="tick"><input type="checkbox" checked={pick.has(r.id)} onChange={(e) => { const n = new Set(pick); if (e.target.checked) n.add(r.id); else n.delete(r.id); setPick(n); setMade(null); }} /><i style={{ background: r.color || 'var(--rule)' }} /><strong>{r.short || r.long || r.id}</strong><span>{r.short ? r.long : ''}</span><small>{MODE[r.mode]}, {plural(r.trips, how === 'osm' ? 'route' : 'trip')}</small></label></li>)}</ul></section>}
    {(how === 'table' || how === 'gtfs') && <section><h2>Where the data comes from</h2><div className="new-grid">{how === 'table' && <label className="f"><span>Source</span><input type="text" value={f.source} onChange={put('source')} placeholder="Operator timetable, May 2026" /><small>Without a source, times are marked as entered by hand.</small></label>}<label className="f"><span>Link</span><input type="url" value={f.url} onChange={put('url')} /></label><label className="f"><span>Licence</span><input type="text" value={f.license} onChange={put('license')} placeholder="CC BY 4.0" /></label></div></section>}
    {made && <section className="made"><h2>Preview</h2><p>{plural(made.bundle.network.lines.length, 'line')}, {plural(made.bundle.network.stations.length, 'station')}{made.stats ? `, ${plural(made.stats.publishedTimes, 'running time')} from the file` : ''}.</p>{pic && <img alt={`Generated diagram of ${f.en || f.local}`} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(pic)}`} />}
      {[...made.issues.map((i) => ({ s: i.severity, t: i.message })), ...made.report.issues.filter((i) => i.severity !== 'info').map((i) => ({ s: i.severity, t: i.message }))].slice(0, 40).map((i, k) => <p key={k} className={`note ${i.s}`}>{i.t}</p>)}</section>}
    {err && <p className="warn" role="alert">{err}</p>}
    <div className="row">{made ? <button type="button" className="btn primary" disabled={!!busy || !!fatal} onClick={() => void create(made.bundle)}>Create as a draft</button> : <button type="button" className="btn primary" disabled={!!busy || !!missing} onClick={() => void build()}>{how === 'blank' ? 'Create and open the editor' : 'Check and preview'}</button>}<span className="soft" role="status">{busy || missing}</span></div></div>;
}
