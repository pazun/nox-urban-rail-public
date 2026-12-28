import { throughLine } from '@core/through.ts';
import { useMemo } from 'react';
import { Link } from 'wouter';
import { onCanvas } from '@core/palette.ts';
import type { Router, StartTime } from '@core/routing.ts';
import type { Line, NetworkDoc } from '@core/schema.ts';
import { pickName } from '@core/text.ts';
import { clock, summary } from '@core/timetable.ts';
import { byRef, date, distance, duration, lineName, lineRuns, MODE, osmLink, plural, secondName, termini } from '../lib/format.ts';
import { useDark, usePrefs, type Trip } from '../lib/prefs.ts';
import { MODES, type MapView } from '../lib/view.ts';
import { Icon, LineBadge, LineMark, ShareButton } from './bits.tsx';

const STATUS_TEXT = { validated: 'Stations and links agree with the operator’s own timetable feed.', checked: 'All automatic checks pass. No independent feed has confirmed the routes yet.', partial: 'Some checks are open, so parts of this network may be out of date.', missing: 'There is no usable data yet.' };
export function NetworkPanel({ net, lang, view, setView, hide, trips, onTrip, onLine, onStation }: { net: NetworkDoc; lang: string; view: MapView; setView(p: Record<string, string | null>): void; hide: ReadonlySet<string>; trips: Trip[]; onTrip(t: Trip): void; onLine(id: string): void; onStation(id: string): void }) {
  const nm = useMemo(() => new Map(net.stations.map((s) => [s.id, pickName(s.names, lang)])), [net, lang]);
  const groups = MODES.map((m) => ({ m, lines: net.lines.filter((l) => l.mode === m && l.status !== 'closed').sort(byRef) })).filter((g) => g.lines.length), later = net.stations.filter((s) => s.status === 'construction' || s.status === 'planned'), cov = net.coverage;
  const ends = (l: Line) => { const t = termini(net, l.id).map((x) => nm.get(x)!); return t.length ? t.slice(0, 4).join(', ') + (t.length > 4 ? ` and ${t.length - 4} more` : '') : 'Circular line'; };
  const clear = usePrefs((s) => s.clearTrips), toggle = (l: Line) => { const off = view.off.includes(l.id) ? view.off.filter((x) => x !== l.id) : [...view.off, l.id]; setView({ off: off.join('~') || null }); };
  const quiet = (l: Line) => (l.heritage && !view.heritage) || (l.night && !view.night), tag = (l: Line) => (l.status !== 'open' ? ' (not open yet)' : l.heritage ? ' (heritage)' : l.night ? ' (night)' : '');
  return (
    <>
      {trips.length > 0 && <section className="block"><h2>Recent journeys</h2><ul className="plain trips">{trips.slice(0, 4).map((t) => <li key={t.from + t.to}><button type="button" className="link" onClick={() => onTrip(t)}>{nm.get(t.from)} to {nm.get(t.to)}</button></li>)}</ul><button type="button" className="btn quiet" onClick={clear}>Clear history</button></section>}
      {groups.map((g) => <section key={g.m} className="block"><h2>{g.m === 'metro' && groups.length === 1 ? 'Lines' : MODE[g.m]}</h2>
        <ul className="lines">{g.lines.map((l) => <li key={l.id} className={hide.has(l.id) ? 'faint' : undefined}><button type="button" onClick={() => onLine(l.id)}><LineMark line={l} /><span className="line-text"><span>{lineName(l, lang)}{tag(l)}</span><small>{ends(l)}</small></span></button>{!quiet(l) && net.lines.length > 1 && <button type="button" className="eye" aria-pressed={!view.off.includes(l.id)} aria-label={`Show ${lineName(l, lang)} on the map`} title={view.off.includes(l.id) ? 'Show on the map' : 'Hide from the map'} onClick={() => toggle(l)}><Icon name={view.off.includes(l.id) ? 'eyeoff' : 'eye'} /></button>}</li>)}</ul></section>)}
      {later.length > 0 && <details className="block fold"><summary>Opening later<small>{plural(later.length, 'station')} under construction or planned</small></summary><p className="hint">Routes never use these stations.</p><ul className="plain">{later.slice(0, 80).map((s) => <li key={s.id}><button className="link" onClick={() => onStation(s.id)}>{pickName(s.names, lang)}</button> <small>{s.status === 'construction' ? 'under construction' : 'planned'}{s.opened ? `, ${date(s.opened)}` : ''}</small></li>)}</ul></details>}
      <section className="block"><h2>About this data</h2>
        <p>{STATUS_TEXT[cov.status]} <Link href={`/coverage?q=${encodeURIComponent(net.id)}`}>See the checks</Link></p>
        {net.operators.length > 0 && <p>Run by {net.operators.map((o, i) => <span key={o.id}>{i ? ', ' : ''}{o.url ? <a href={o.url} target="_blank" rel="noopener noreferrer">{o.name}</a> : o.name}</span>)}{net.opened ? `. Open since ${date(net.opened)}` : ''}.</p>}
        <details className="fold"><summary>Sources and licences</summary><ul className="plain">{net.sources.map((s) => <li key={s.id}>{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a> : s.title} <small>{[s.license, s.retrieved && `retrieved ${date(s.retrieved)}`].filter(Boolean).join(', ')}</small></li>)}</ul></details>
      </section>
    </>
  );
}
export function LinePanel({ net, line, onLine, lang, router, onStation, onBack }: { net: NetworkDoc; line: Line; onLine(id: string): void; lang: string; router: Router; onStation(id: string): void; onBack(): void }) {
  const through = throughLine(net, line);
  const dark = useDark(), runs = useMemo(() => lineRuns(net, line.id), [net, line.id]), nm = (id: string) => { const s = net.stations.find((x) => x.id === id); return s ? pickName(s.names, lang) : id; };
  const all = new Set(net.services.filter((s) => s.lineId === line.id).flatMap((s) => s.stations)), seg = useMemo(() => new Map(net.segments.filter((s) => s.lineId === line.id).flatMap((s) => [[`${s.from}|${s.to}`, s], [`${s.to}|${s.from}`, s]] as const)), [net, line.id]);
  const main = net.services.filter((s) => s.lineId === line.id).sort((a, b) => b.stations.length - a.stations.length)[0], time = main?.stations.slice(1).reduce((s, x, i) => s + (seg.get(`${main.stations[i]}|${x}`)?.seconds ?? 0), 0) ?? 0, pub = [...seg.values()].every((s) => s.basis === 'published'), len = main?.stations.slice(1).reduce((s, x, i) => s + (seg.get(`${main.stations[i]}|${x}`)?.meters ?? 0), 0) ?? 0;
  const op = net.operators.find((o) => o.id === line.operatorId), own = net.services.filter((s) => s.lineId === line.id && s.timetable), site = line.notes;
  const days = (['wk', 'sa', 'su'] as const).map((k) => { const a = own.map((s) => summary(s, k)).filter((x) => !!x); return a.length ? { k, first: Math.min(...a.map((x) => x.first)), last: Math.max(...a.map((x) => x.last)), trips: a.reduce((n, x) => n + x.trips, 0) } : null; }).filter((x) => !!x);
  return (
    <>
      <button type="button" className="back" onClick={onBack}><Icon name="back" />All lines</button>
      <h2 className="title"><LineMark line={line} />{lineName(line, lang)}</h2>
      <dl className="facts">
        <div><dt>{through ? 'Short service' : 'Stations'}</dt><dd>{through ? <>{plural(all.size, 'station')} · <button type="button" className="link" onClick={() => onLine(through.id)}>Show full route · {lineName(through, lang)}</button></> : all.size}</dd></div>
        {time > 0 && <div><dt>End to end</dt><dd>{pub ? '' : 'About '}{duration(time)}{len ? `, ${distance(len)}` : ''}</dd></div>}
        <div><dt>Trains</dt><dd>{line.headwaySec ? `Every ${duration(line.headwaySec)} on weekdays` : `Every ${duration(router.waitSec(line.id) * 2)}, assumed`}</dd></div>
        {days.length > 0 && <div><dt>Timetable</dt><dd>{days.map((d) => <div key={d.k}>{{ wk: 'Weekdays', sa: 'Saturdays', su: 'Sundays' }[d.k]}: {clock(d.first)} to {clock(d.last)}, {plural(d.trips, 'departure')}</div>)}<small>First and last departure from the ends of the line</small></dd></div>}
        {line.openingHours && <div><dt>Hours</dt><dd>{line.openingHours}</dd></div>}
        <div><dt>Mode</dt><dd>{MODE[line.mode]}{line.heritage ? ', heritage line' : line.night ? ', runs at night only' : ''}</dd></div>
        {site && <div><dt>Note</dt><dd>{site}</dd></div>}
        {op && <div><dt>Operator</dt><dd>{op.url ? <a href={op.url} target="_blank" rel="noopener noreferrer">{op.name}</a> : op.name}</dd></div>}
      </dl>
      {runs.map((r, i) => <section key={i} className="block">{runs.length > 1 && <h3>{i ? `Branch: ${nm(r[0])} to ${nm(r.at(-1)!)}` : `${nm(r[0])} to ${nm(r.at(-1)!)}`}</h3>}
        <ol className="stops" style={{ '--c': onCanvas(line.color, dark) } as React.CSSProperties}>{r.map((id, k) => { const others = router.linesAt(id).filter((x) => x !== line.id).map((x) => net.lines.find((l) => l.id === x)!); const st = net.stations.find((s) => s.id === id); return <li key={`${id}${k}`} className={st?.status !== 'open' ? 'shut' : undefined}><button type="button" onClick={() => onStation(id)}><span>{nm(id)}{st?.status !== 'open' && <small> not open</small>}</span><span className="mini">{others.slice(0, 6).map((l) => <LineBadge key={l.id} line={l} lang={lang} />)}</span></button></li>; })}</ol></section>)}
    </>
  );
}
const ACCESS = { yes: ['Step-free', 'You can reach the platforms without stairs.'], limited: ['Partly step-free', 'Some platforms or entrances have stairs, or need staff help.'], no: ['Not step-free', 'There are stairs on the way to the platforms.'], unknown: ['Step-free access not known', 'The source does not say. Ask the operator before you travel.'] } as const;
export function StationPanel({ net, id, lang, router, start, onLine, onStation, onBack, backText, actions }: { net: NetworkDoc; id: string; lang: string; router: Router; start: StartTime & { now: boolean }; onLine(id: string): void; onStation(id: string): void; onBack(): void; backText: string; actions: React.ReactNode }) {
  const s = net.stations.find((x) => x.id === id);
  if (!s) return <><button type="button" className="back" onClick={onBack}><Icon name="back" />{backText}</button><div className="problem"><h2>This station is no longer in the network</h2><p>The link may be old. Search for the station by name.</p></div></>;
  const name = pickName(s.names, lang), second = secondName(s.names, name), en = lang !== 'en' && s.names.en && s.names.en !== name ? s.names.en : null, a = ACCESS[s.wheelchair], nm = (x: string) => pickName(net.stations.find((q) => q.id === x)!.names, lang);
  const lines = router.linesAt(id).map((l) => net.lines.find((x) => x.id === l)!).sort(byRef), walks = net.transfers.filter((t) => t.from === id || t.to === id).map((t) => ({ t, o: t.from === id ? t.to : t.from }));
  const dirs = (l: Line) => [...new Set(net.services.filter((v) => !v.minor && v.lineId === l.id && v.stations.includes(id) && v.stations.at(-1) !== id && v.stations[0] !== v.stations.at(-1)).map((v) => nm(v.stations.at(-1)!)))];
  const free = s.entrances.filter((e) => e.wheelchair === 'yes').length, near = router.place(id).slice(1).filter((x) => !walks.some((w) => w.o === x)), board = router.board(id, start, 3).filter((b) => b.times[0] < start.sec + 6 * 3600).slice(0, 14), other = Object.entries(s.names).filter(([k, v]) => k !== 'local' && v && v !== name && v !== second && v !== en), more = [...new Set([...s.altNames, ...other.map((x) => x[1])])].filter((x) => x !== name).slice(0, 12);
  return (
    <>
      <button type="button" className="back" onClick={onBack}><Icon name="back" />{backText}</button>
      <h2 className="title big">{name}</h2>
      {(second || en) && <p className="alt" lang="und">{[second, en].filter(Boolean).join(', ')}{s.code ? ` (${s.code})` : ''}</p>}
      {s.status !== 'open' && <p className="flag">{s.status === 'construction' ? 'Under construction' : s.status === 'planned' ? 'Planned' : 'Closed'}{s.opened && s.status !== 'closed' ? `, expected ${date(s.opened)}` : ''}. Routes do not use this station.</p>}
      <div className="row">{actions}<ShareButton /></div>
      {lines.length > 0 && <section className="block"><h3>Lines</h3><ul className="lines">{lines.map((l) => <li key={l.id}><button type="button" onClick={() => onLine(l.id)}><LineMark line={l} /><span className="line-text"><span>{lineName(l, lang)}</span><small>{dirs(l).length ? `Towards ${dirs(l).slice(0, 4).join(', ')}` : 'Circular line'}</small></span></button></li>)}</ul></section>}
      {board.length > 0 && <section className="block"><h3>{start.now ? 'Next departures' : 'Departures at your chosen time'}</h3><ul className="board">{board.map((b) => { const l = net.lines.find((x) => x.id === b.lineId)!; return <li key={b.lineId + b.to}><LineBadge line={l} lang={lang} /><span className="board-to">{nm(b.to)}{b.platform && <small>Platform {b.platform}</small>}</span><span className="board-t">{b.times.map((t) => clock(Math.floor(t / 60))).join('  ')}</span></li>; })}</ul><p className="hint">From the published timetable, in local time. Delays and holiday changes are not included.</p></section>}
      {near.length > 0 && <section className="block"><h3>Also at this place</h3><ul className="plain">{near.map((o) => <li key={o}><button className="link" onClick={() => onStation(o)}>{nm(o)}</button> <span className="mini">{router.linesAt(o).slice(0, 6).map((l) => <LineBadge key={l} line={net.lines.find((x) => x.id === l)!} lang={lang} />)}</span></li>)}</ul></section>}
      {walks.length > 0 && <section className="block"><h3>Change on foot</h3><ul className="plain">{walks.map(({ t, o }) => <li key={o}><button className="link" onClick={() => onStation(o)}>{nm(o)}</button> <span className="mini">{router.linesAt(o).slice(0, 5).map((l) => <LineBadge key={l} line={net.lines.find((x) => x.id === l)!} lang={lang} />)}</span><small>{t.basis === 'estimated' ? 'about ' : ''}{duration(t.seconds)}{t.kind === 'street' ? ', at street level' : ''}{t.evidence === 'inferred' ? ', link suggested by Nox Urban Rail' : ''}</small></li>)}</ul></section>}
      <section className="block"><h3>{a[0]}</h3><p>{a[1]}{s.accessibilitySource === 'osm' ? ' Mapped by OpenStreetMap contributors.' : s.accessibilitySource ? ` Source: ${s.accessibilitySource}.` : ''}</p>
        {s.entrances.length > 0 && <details className="fold"><summary>{plural(s.entrances.length, 'entrance')}{free ? <small>{free} step-free</small> : null}</summary><ul className="plain">{s.entrances.map((e, i) => <li key={i}><a href={`https://www.openstreetmap.org/?mlat=${e.coord[1]}&mlon=${e.coord[0]}#map=19/${e.coord[1]}/${e.coord[0]}`} target="_blank" rel="noopener noreferrer">{[e.ref && `Entrance ${e.ref}`, e.name].filter(Boolean).join(', ') || `Entrance ${i + 1}`}</a>{e.wheelchair && <small>{e.wheelchair === 'yes' ? 'step-free' : e.wheelchair === 'limited' ? 'partly step-free' : 'stairs'}</small>}</li>)}</ul></details>}
      </section>
      <section className="block"><h3>Good to know</h3><dl className="facts">
        {s.openingHours && <div><dt>Hours</dt><dd>{s.openingHours}</dd></div>}
        {s.opened && s.status === 'open' && <div><dt>Opened</dt><dd>{date(s.opened)}</dd></div>}
        {more.length > 0 && <div><dt>Other names</dt><dd>{more.join(', ')}</dd></div>}
        {s.platforms.length > 1 && <div><dt>Platforms</dt><dd>{s.platforms.some((p) => p.ref) ? s.platforms.filter((p) => p.ref).map((p) => p.ref).sort((x, y) => x!.localeCompare(y!, 'en', { numeric: true })).join(', ') : `${s.platforms.length} stop positions`}</dd></div>}
        {s.address && <div><dt>Address</dt><dd>{s.address}</dd></div>}
        <div><dt>Location</dt><dd><a href={osmLink(s)} target="_blank" rel="noopener noreferrer">{s.coord[1].toFixed(5)}, {s.coord[0].toFixed(5)}</a></dd></div>
        {s.wikidata && <div><dt>Wikidata</dt><dd><a href={`https://www.wikidata.org/wiki/${s.wikidata}`} target="_blank" rel="noopener noreferrer">{s.wikidata}</a></dd></div>}
        {s.website && <div><dt>Website</dt><dd><a href={s.website} target="_blank" rel="noopener noreferrer">{s.website.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}</a></dd></div>}
      </dl></section>
    </>
  );
}
