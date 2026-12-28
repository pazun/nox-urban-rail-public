import { lazy, Suspense, useEffect, useMemo, useState, useRef, useLayoutEffect } from 'react';
import { Link, useLocation, useSearchParams } from 'wouter';
import type { Mode } from '@core/schema.ts';
import { useCatalog } from '../lib/api.ts';
import { useDark, useIsMobile } from '../lib/prefs.ts';
import { Brand, Problem, Settings } from '../ui/bits.tsx';
import { MODES } from '../lib/view.ts';
import { CityList } from '../ui/CityList.tsx';

const WorldMap = lazy(() => import('../map/WorldMap.tsx'));
export function HomePage() {
  const { data, error, retry } = useCatalog(), [, go] = useLocation(), dark = useDark(), mobile = useIsMobile(), [hover, setHover] = useState<string | null>(null), [world, setWorld] = useState(!!history.state?.atlas?.world);
  const pane = useRef<HTMLDivElement>(null);
  const snapshot = useRef({ ...history.state?.atlas });
  useLayoutEffect(() => {
    if (data && pane.current) pane.current.scrollTop = snapshot.current.scroll ?? 0;
  }, [data, mobile, world]);
  useEffect(() => { document.title = 'Nox Urban Rail: metro, tram and city rail maps of the world'; }, []);
  const [params, setParams] = useSearchParams(), pick = params.get('mode') as Mode, mode = MODES.includes(pick) ? pick : null, shown = useMemo(() => (mode ? data?.filter((e) => e.modes.includes(mode)) : data) ?? null, [data, mode]);
  const sum = useMemo(() => shown && { n: shown.length, c: new Set(shown.map((e) => e.country)).size, s: shown.reduce((a, e) => a + (mode ? e.byMode[mode]!.stations : e.counts.stations), 0) }, [shown, mode]);
  const showMap = !mobile || world;
  return (
    <div className={`app home${mobile ? ' mobile' : ''}`}>
      {(!mobile || !world) && <aside className="pane wide">
        <header className="bar"><Link href="/" className="logo word"><Brand /></Link><nav><Link href="/coverage">Coverage</Link><Link href="/coverage/updates">Updates</Link><Link href="/about">About</Link></nav><Settings /></header>
        <div className="pane-scroll" ref={pane} onScroll={e => { snapshot.current.scroll = e.currentTarget.scrollTop; }}>
          <div className="city-head"><h1>Where are you riding?</h1>{sum && <p>{sum.n} networks in {sum.c} countries, {sum.s.toLocaleString('en')} stations.</p>}</div>
          {mobile && <button type="button" className="btn" onClick={() => { snapshot.current.scroll = pane.current?.scrollTop; setWorld(true); }}>Choose on the world map</button>}
          {error && !data ? <Problem title="The city list did not load" text={error.message} action={<button className="btn primary" onClick={retry}>Try again</button>} /> : data ? <CityList memory={snapshot.current} entries={data} mode={mode} onMode={(m) => setParams(m ? { mode: m } : {}, { replace: true, state: history.state })} onHover={setHover} autoFocus={!mobile && !snapshot.current.scroll} /> : <div className="skeleton" aria-busy="true"><i /><i /><i /><i /></div>}
        </div>
      </aside>}
      {showMap && <main className="stage">{shown && <Suspense fallback={<div className="map-wait" />}><WorldMap entries={shown} dark={dark} hover={hover} onPick={(id, center, zoom) => {
        const atlas = { ...snapshot.current, center, zoom, world: true, selected: id };
        history.replaceState({ ...history.state, atlas }, '');
        go(`/${id}`, { state: { fromAtlas: id } });
      }} /></Suspense>}{mobile && <button type="button" className="btn primary map-back" onClick={() => setWorld(false)}>Back to the list</button>}</main>}
    </div>
  );
}
