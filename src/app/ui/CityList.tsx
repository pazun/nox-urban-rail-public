import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { onCanvas } from '@core/palette.ts';
import { CONTINENTS, continentOf, countryName } from '@core/places.ts';
import type { CatalogEntry, Mode } from '@core/schema.ts';
import { fold, matchScore, pickName, searchKeys } from '@core/text.ts';
import { useApi, type StationHit } from '../lib/api.ts';
import { cityName, MODE, plural } from '../lib/format.ts';
import { useDark, usePrefs } from '../lib/prefs.ts';
import { MODES } from '../lib/view.ts';
import { Icon, Strip } from './bits.tsx';
import { ModeSample } from './MapFilter.tsx';

function City({ e, onHover }: { e: CatalogEntry; onHover?(id: string | null): void }) {
  const fav = usePrefs((s) => s.favourites.includes(e.id)), toggle = usePrefs((s) => s.toggleFavourite), lang = usePrefs((s) => s.lang), name = cityName(e, lang);
  return (
    <li className="city" onPointerEnter={() => onHover?.(e.id)} onPointerLeave={() => onHover?.(null)}>
      <Link href={`/${e.id}`}><span className="city-name">{name}{e.city.local !== name && <small lang="und">{e.city.local}</small>}</span><Strip colors={e.colors} /><span className="city-meta">{e.modes.map((m) => <span key={m} title={MODE[m]}><ModeSample mode={m} /><span className="sr">{MODE[m]}</span></span>)}{plural(e.counts.stations, 'station')}</span></Link>
      <button type="button" className={`star${fav ? ' on' : ''}`} aria-pressed={fav} aria-label={fav ? `Remove ${name} from favourites` : `Add ${name} to favourites`} onClick={() => toggle(e.id)}><Icon name="star" /></button>
    </li>
  );
}
export function CityList({ memory, entries: every, mode = null, onMode, onHover, autoFocus }: { memory?: { text?: string; cont?: string }; entries: CatalogEntry[]; mode?: Mode | null; onMode?(m: Mode | null): void; onHover?(id: string | null): void; autoFocus?: boolean }) {
  const [text, setText] = useState(memory?.text ?? ''), [cont, setCont] = useState(memory?.cont ?? 'All'), { favourites, recents, lang } = usePrefs(), dark = useDark();
  const entries = useMemo(() => (mode ? every.filter((e) => e.modes.includes(mode)) : every), [every, mode]);
  const by = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const keys = useMemo(() => entries.map((e) => ({ e, k: searchKeys(e.city, [...Object.values(e.names), ...e.aliases, countryName(e.country), e.country === 'GB' ? 'uk' : e.country === 'US' ? 'usa' : '']) })), [entries]);
  const q = fold(text), cities = useMemo(() => (q ? keys.map((x) => ({ e: x.e, s: matchScore(x.k, q) })).filter((x) => x.s >= (q.length < 3 ? 40 : 15)).sort((a, b) => b.s - a.s || b.e.counts.stations - a.e.counts.stations).map((x) => x.e) : []), [q, keys]);
  const found = useApi<{ stations: StationHit[] }>(q.length > 2 ? `/search?q=${encodeURIComponent(q)}&limit=8` : null);
  const groups = useMemo(() => {
    const g = new Map<string, CatalogEntry[]>();
    for (const e of entries) if (cont === 'All' || continentOf(e.country) === cont) g.set(e.country, [...(g.get(e.country) ?? []), e]);
    return [...g].map(([c, l]) => ({ c, name: countryName(c), l: l.sort((a, b) => cityName(a).localeCompare(cityName(b))) })).sort((a, b) => a.name.localeCompare(b.name));
  }, [entries, cont]);
  const pick = (ids: string[]) => ids.map((i) => by.get(i)).filter((x): x is CatalogEntry => !!x);
  const fav = pick(favourites), rec = pick(recents).filter((e) => !favourites.includes(e.id));
  return (
    <div className="city-list">
      <div className="search"><Icon name="search" /><input type="search" value={text} onChange={(e) => { setText(e.target.value); if (memory) memory.text = e.target.value; }} placeholder="City, country or station" aria-label="Search cities, countries and stations" autoFocus={autoFocus} autoComplete="off" spellCheck={false} /></div>
      {onMode && <div className="mode-pick" role="radiogroup" aria-label="Kind of rail"><button type="button" role="radio" aria-checked={!mode} onClick={() => onMode(null)}>All rail</button>{MODES.map((m) => <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => onMode(mode === m ? null : m)}><ModeSample mode={m} />{MODE[m]}</button>)}</div>}
      {q ? <div className="results" aria-live="polite">
        {cities.length > 0 && <ul>{cities.slice(0, 30).map((e) => <City key={e.id} e={e} onHover={onHover} />)}</ul>}
        {!!found.data?.stations.length && <><h2>Stations</h2><ul>{found.data.stations.map((h) => <li key={h.network + h.station} className="city st"><Link href={`/${h.network}?station=${encodeURIComponent(h.station)}`}><span className="dots">{h.colors.slice(0, 5).map((c) => <i key={c} style={{ background: onCanvas(c, dark) }} />)}</span><span className="city-name">{pickName(h.names, lang)}</span><span className="city-meta">{by.has(h.network) ? cityName(by.get(h.network)!, lang) : h.network}</span></Link></li>)}</ul></>}
        {!cities.length && !found.data?.stations.length && <p className="empty">Nothing matches “{text}”. Try the local spelling or a nearby large city. The <Link href="/coverage">coverage page</Link> lists everything in the atlas.</p>}
      </div> : <>
        {fav.length > 0 && <><h2>Favourites</h2><ul>{fav.map((e) => <City key={e.id} e={e} onHover={onHover} />)}</ul></>}
        {rec.length > 0 && <><h2>Recent</h2><ul>{rec.map((e) => <City key={e.id} e={e} onHover={onHover} />)}</ul></>}
        <div className="chips" role="radiogroup" aria-label="Continent">{['All', ...Object.keys(CONTINENTS)].map((c) => <button key={c} type="button" role="radio" aria-checked={cont === c} onClick={() => { setCont(c); if (memory) memory.cont = c; }}>{c}</button>)}</div>
        {groups.map((g) => <section key={g.c}><h2>{g.name}</h2><ul>{g.l.map((e) => <City key={e.id} e={e} onHover={onHover} />)}</ul></section>)}
      </>}
    </div>
  );
}
