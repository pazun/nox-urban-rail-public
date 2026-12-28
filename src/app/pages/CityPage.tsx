import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'wouter';
import { Router } from '@core/routing.ts';
import type { Bundle, Mode } from '@core/schema.ts';
import { pickName } from '@core/text.ts';
import { ApiError, useCatalog, useNetwork } from '../lib/api.ts';
import { labelLanguages, MODE, secondName } from '../lib/format.ts';
import { useDark, useIsMobile, usePrefs } from '../lib/prefs.ts';
import { readView, startTime, useHidden } from '../lib/view.ts';
import { DiagramMap, type MapProps } from '../map/DiagramMap.tsx';
import { BottomSheet, sheetInset, type Snap } from '../ui/BottomSheet.tsx';
import { Icon, IconButton, LineBadge, Mark, Problem, Segmented, Settings, ShareButton, Strip, useDismiss } from '../ui/bits.tsx';
import { CityList } from '../ui/CityList.tsx';
import { Itinerary, JourneyOptions, PlanProblem } from '../ui/Itinerary.tsx';
import { Legend, MapFilter } from '../ui/MapFilter.tsx';
import { LinePanel, NetworkPanel, StationPanel } from '../ui/panels.tsx';
import { StationField, useStationRows } from '../ui/StationField.tsx';
import { WhenField } from '../ui/WhenField.tsx';

const GeoMap = lazy(() => import('../map/GeoMap.tsx'));

export function CityPage({ id }: { id: string }) {
  const { data, error, retry } = useNetwork(id);
  return <CityView id={id} data={data} error={error} retry={retry} />;
}
/** The passenger view of any bundle. The editor passes an unpublished draft and sets `preview`. */
export function CityView({ id, data, error = null, retry, preview }: { id: string; data: Bundle | null; error?: Error | null; retry?(): void; preview?: boolean }) {
  const catalog = useCatalog(), [params, setParams] = useSearchParams(), prefs = usePrefs(), { lang, stepFree } = prefs, dark = useDark(), mobile = useIsMobile();
  const [switcher, setSwitcher] = useState(false), [snap, setSnap] = useState<Snap>('peek'), [searching, setSearching] = useState(false), swRef = useDismiss(switcher, () => setSwitcher(false));
  const from = params.get('from'), to = params.get('to'), station = params.get('station'), lineId = params.get('line'), shown = params.get('view'), both = shown === 'both' && !mobile, geo = shown === 'map' || (shown === 'both' && mobile), at = params.get('at'), pickIdx = Number(params.get('route') ?? 0), no = params.get('without');
  const set = useCallback((patch: Record<string, string | null>, push = false) => setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(patch)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: !push, state: history.state }), [setParams]);
  const net = data?.network ?? null, { visit, travelled } = prefs, view = useMemo(() => readView(params), [params]), setView = useCallback((p: Record<string, string | null>) => set(p), [set]);
  useEffect(() => { if (net && !preview) visit(net.id); }, [net, visit, preview]);
  const city = net ? pickName(net.city, lang) : '';
  const router = useMemo(() => (net ? new Router(net) : null), [net]), rows = useStationRows(net, lang);
  const without = useMemo(() => (no ? (no.split(',') as Mode[]) : []), [no]);
  // "Now" moves on while the page is open.
  const [tick, setTick] = useState(0); useEffect(() => { if (at) return; const t = setInterval(() => setTick((x) => x + 1), 60_000); return () => clearInterval(t); }, [at]);
  const start = useMemo(() => { void tick; return net ? startTime(net, at) : null; }, [net, at, tick]);
  const plan = useMemo(() => (router && from && to && start ? router.plan(from, to, { stepFree, excludeModes: without, at: start, heritage: view.heritage }) : null), [router, from, to, stepFree, without, start, view.heritage]);
  const idx = plan ? Math.min(pickIdx, Math.max(0, plan.journeys.length - 1)) : 0, journey = plan?.journeys[idx] ?? null;
  const known = useCallback((s: string | null) => (s && net?.stations.some((x) => x.id === s) ? s : null), [net]), line = net?.lines.find((l) => l.id === lineId) ?? null;
  const keep = useMemo(() => [...(journey?.legs.flatMap((l) => (l.kind === 'ride' ? [l.lineId] : [])) ?? []), ...(line ? [line.id] : [])], [journey, line]), hide = useHidden(net, view, keep);
  useEffect(() => { if (journey && from && to && !preview) travelled({ net: id, from, to }); }, [journey, from, to, id, preview, travelled]);
  const nameOf = useCallback((s: string) => { const x = net?.stations.find((q) => q.id === s); return x ? pickName(x.names, lang) : ''; }, [net, lang]);
  useEffect(() => { if (preview) return; document.title = !city ? 'Nox Urban Rail' : from && to && nameOf(from) && nameOf(to) ? `${nameOf(from)} to ${nameOf(to)}, ${city} | Nox Urban Rail` : station && nameOf(station) ? `${nameOf(station)}, ${city} | Nox Urban Rail` : `${city} rail map | Nox Urban Rail`; }, [city, from, to, station, nameOf, preview]);
  // The sheet opens far enough to show what the last action produced.
  useEffect(() => { if (journey || plan?.error || lineId) setSnap((s) => (s === 'peek' ? 'half' : s)); }, [journey, plan?.error, lineId]);

  const onStation = useCallback((s: string | null) => set({ station: s }), [set]), onLine = useCallback((l: string) => set({ line: l, station: null, from: null, to: null, route: null }), [set]), usable = (s: string) => !!rows.find((r) => r.members.includes(s))?.open;
  const setEnd = (which: 'from' | 'to', s: string | null) => { set({ [which]: s, station: null, route: null, line: s ? null : lineId, ...(s && s === (which === 'from' ? to : from) && { [which === 'from' ? 'to' : 'from']: which === 'from' ? from : to }) }, !!s); };
  const insets = useMemo(() => ({ top: mobile ? 158 : 60, right: 0, left: 0, bottom: mobile ? sheetInset(snap) : 0 }), [mobile, snap]);

  if (error && !data) return <main className="center">{error instanceof ApiError && error.status === 404 ? <Problem title="This city is not in the atlas" text="The address may be misspelled, or the network has been taken off the site." action={<Link className="btn primary" href="/">Choose a city</Link>} /> : <Problem title="The map did not load" text={error.message} action={<button className="btn primary" onClick={retry}>Try again</button>} />}</main>;

  const popover = net && station && known(station) ? <div className="pop">
    <strong>{nameOf(station)}</strong><span className="mini">{router!.linesAt(station).slice(0, 8).map((l) => <LineBadge key={l} line={net.lines.find((x) => x.id === l)!} lang={lang} />)}</span>
    {usable(station) ? <span className="pop-go"><button type="button" className="btn primary" onClick={() => setEnd('from', station)}>From here</button><button type="button" className="btn primary" onClick={() => setEnd('to', station)}>To here</button></span> : <small>Not in service, so routes skip it.</small>}
  </div> : null;
  const map: MapProps | null = net && { net, lang, dark, insets, journey, line: journey ? null : line?.id ?? null, from: known(from), to: known(to), selected: known(station), hide, stops: view.stops, onStation, onLine, popover };
  const modes = net ? (Object.keys(MODE) as Mode[]).filter((m) => net.lines.some((l) => l.status === 'open' && l.mode === m)) : [];
  const entry = catalog.data?.find((e) => e.id === id);

  const header = preview ? null : (
    <header className="bar">
      <Link href="/" className="logo" aria-label="Nox Urban Rail, all cities"><Mark /></Link>
      <button type="button" className="city-btn" aria-expanded={switcher} onClick={() => setSwitcher(!switcher)}><span>{city || entry?.city.en || 'Loading'}</span><Icon name="down" /></button>
      {!preview && <Link className="atlas-return" href="/" aria-label="Back to map"
        state={{ atlas: { world: true, center: net?.center ?? entry?.center, zoom: 6, selected: id } }}
        onClick={e => {
          if (history.state?.fromAtlas === id && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            history.back();
          }
        }}><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2zM9 3v15m6-12v15" /></svg>Map</Link>}
      {net && <IconButton icon="star" label={prefs.favourites.includes(id) ? 'Remove from favourites' : 'Add to favourites'} pressed={prefs.favourites.includes(id)} onClick={() => prefs.toggleFavourite(id)} />}
      <Settings langs={net ? labelLanguages(net) : []} />
    </header>
  );
  const planner = net && (
    <div className="planner">
      <div className="ends">
        <StationField rows={rows} value={known(from)} onChange={(s) => setEnd('from', s)} label="From" letter="A" onSearch={setSearching} />
        <StationField rows={rows} value={known(to)} onChange={(s) => setEnd('to', s)} label="To" letter="B" onSearch={setSearching} />
        <IconButton icon="swap" label="Swap start and destination" disabled={!from && !to} onClick={() => set({ from: to, to: from, route: null })} />
      </div>
      {(from || to) && <WhenField start={start!} timezone={net.timezone} onChange={(v) => set({ at: v, route: null })} />}
      {(from || to) && <div className="opts">
        <label className="tick"><input type="checkbox" checked={stepFree} onChange={(e) => prefs.setStepFree(e.target.checked)} />Avoid stations with stairs</label>
        {modes.length > 1 && modes.map((m) => <label key={m} className="tick"><input type="checkbox" checked={!without.includes(m)} disabled={!without.includes(m) && without.length === modes.length - 1} onChange={(e) => set({ without: (e.target.checked ? without.filter((x) => x !== m) : [...without, m]).join(',') || null, route: null })} />{MODE[m]}</label>)}
      </div>}
    </div>
  );
  const body = !net || !router ? <div className="skeleton" aria-busy="true"><i /><i /><i /><i /></div>
    : station ? <StationPanel net={net} id={station} lang={lang} router={router} start={start!} onLine={onLine} onStation={(s) => onStation(s)} onBack={() => onStation(null)} backText={journey ? 'Back to route' : line ? 'Back to line' : 'All lines'} actions={usable(station) && mobile ? null : usable(station) && <><button type="button" className="btn" onClick={() => setEnd('from', station)}>From here</button><button type="button" className="btn" onClick={() => setEnd('to', station)}>To here</button></>} />
    : plan ? (plan.error ? <PlanProblem net={net} plan={plan} lang={lang} stepFree={stepFree} onRelax={() => prefs.setStepFree(false)} /> : <>
      <JourneyOptions net={net} journeys={plan.journeys} index={idx} onPick={(i) => set({ route: i ? String(i) : null })} />
      <Itinerary key={idx + (from ?? '') + (to ?? '')} net={net} journey={journey!} lang={lang} onStation={onStation} /><div className="row"><ShareButton label="Share this route" /></div></>)
    : line ? <LinePanel onLine={onLine} net={net} line={line} lang={lang} router={router} onStation={onStation} onBack={() => set({ line: null })} />
    : <>{(from || to) ? <p className="hint">{from ? 'Now choose where you are going, by name or on the map.' : 'Now choose where you start, by name or on the map.'}</p> : null}<NetworkPanel net={net} lang={lang} view={view} setView={setView} hide={hide} trips={preview ? [] : prefs.trips.filter((t) => t.net === id && known(t.from) && known(t.to))} onTrip={(t) => set({ from: t.from, to: t.to, route: null }, true)} onLine={(l) => set({ line: l })} onStation={onStation} /><Legend net={net} /></>;
  const heading = net && !mobile && !station && !line && !plan && <div className="city-head"><h1>{city}</h1><p>{[secondName(net.city, city), net.names.en ?? net.names.local].filter((x, i, a) => x && x !== city && a.indexOf(x) === i).join(', ')}</p><Strip colors={entry?.colors ?? []} /></div>;
  const sw = switcher && <div className="switcher" ref={swRef} role="dialog" aria-label="Choose a city" onClick={(e) => { if ((e.target as Element).closest('a')) setSwitcher(false); }}><CityList entries={catalog.data ?? []} autoFocus={!mobile} /></div>;

  return (
    <div className={`app${mobile ? ' mobile' : ''}${preview ? ' preview' : ''}`}>
      {!mobile && <aside className="pane">{header}{sw}<div className="pane-scroll">{!heading && <h1 className="sr">{city} rail map</h1>}{heading}{planner}{body}</div></aside>}
      <main className="stage">
        {mobile && !preview && <div className="float-bar">{header}{sw}</div>}
        {map && data && <div className={both ? 'twin' : 'solo'}>
          {!geo && <div className="map-side">{data.layout.nodes.length ? <DiagramMap key={id} {...map} layout={data.layout} /> : <div className="map-note solid">This network has no diagram yet. Switch to the street map.</div>}</div>}
          {(geo || both) && <div className="map-side"><Suspense fallback={<div className="map-note">Loading the street map…</div>}><GeoMap {...map} popover={both ? null : popover} geometry={data.geometry} /></Suspense></div>}
        </div>}
        {net && <MapFilter net={net} view={view} set={setView} />}
        {!net && <div className="map-wait" aria-hidden="true" />}
        {net && <div className="view-switch" data-map-ui><Segmented label="Map type" value={both ? 'both' : geo ? 'map' : 'diagram'} onChange={(v) => set({ view: v === 'diagram' ? null : v })} options={[['diagram', 'Diagram'], ['map', 'Street map'], ...(mobile ? [] : [['both', 'Both'] as [string, string]])]} /></div>}
      </main>
      {/* Fully open while searching, so that the suggestions stay above the on-screen keyboard. */}
      {mobile && <BottomSheet snap={searching ? 'full' : snap} onSnap={(s) => { setSnap(s); if (searching) (document.activeElement as HTMLElement | null)?.blur(); }} head={planner}>{body}</BottomSheet>}
    </div>
  );
}
