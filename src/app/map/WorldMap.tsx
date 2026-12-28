import { useEffect, useRef, useState } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import type { CatalogEntry } from '@core/schema.ts';
import { cityName } from '../lib/format.ts';
import { basemap, FONTS, PALETTE } from './basemap.ts';
import { hasWebGL, maplibregl } from './maplibre.ts';

export default function WorldMap({ entries, dark, hover, onPick }: { entries: CatalogEntry[]; dark: boolean; hover: string | null; onPick(id: string, center: [number, number], zoom: number): void }) {
  const el = useRef<HTMLDivElement>(null), map = useRef<MLMap | null>(null), pick = useRef(onPick), [gl] = useState(hasWebGL);
  pick.current = onPick;
  useEffect(() => {
    if (!el.current || !gl || !entries.length) return;
    const holder = el.current; let made: MLMap | null = null;
    const wait = setTimeout(() => {
    const saved = history.state?.atlas;
    const m = made = new maplibregl.Map({ container: holder, style: basemap(dark, true), center: saved?.center ?? [35, 28], zoom: saved?.zoom ?? 1.35, minZoom: 0.6, maxZoom: 9, attributionControl: { compact: false }, dragRotate: false, renderWorldCopies: true });
    map.current = m; m.touchZoomRotate.disableRotation();
    const c = dark ? PALETTE.dark : PALETTE.light;
    m.on('style.load', () => {
      m.addSource('cities', { type: 'geojson', promoteId: 'id', data: { type: 'FeatureCollection', features: entries.map((e) => ({ type: 'Feature', properties: { id: e.id, name: cityName(e), n: e.counts.stations, color: e.colors[0] ?? '#262523' }, geometry: { type: 'Point', coordinates: e.center } })) } });
      const r = (k: number): any => ['*', k, ['interpolate', ['linear'], ['sqrt', ['get', 'n']], 1, 2.6, 30, 9.5]];
      m.addLayer({ id: 'cities', type: 'circle', source: 'cities', layout: { 'circle-sort-key': ['-', ['get', 'n']] }, paint: { 'circle-color': dark ? '#70da34' : '#262523', 'circle-stroke-color': c.halo, 'circle-stroke-width': 1.6, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, r(1), 7, r(1.9)] } });
      m.addLayer({ id: 'on', type: 'circle', source: 'cities', filter: ['==', ['get', 'id'], ''], paint: { 'circle-color': '#e8590c', 'circle-stroke-color': c.halo, 'circle-stroke-width': 2, 'circle-radius': 10 } });
      const label: any = { 'text-field': ['get', 'name'], 'text-font': FONTS.bold, 'text-size': 12.5, 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.9, 'text-max-width': 9, 'symbol-sort-key': ['-', ['get', 'n']] }, paint: any = { 'text-color': dark ? '#f6f5f2' : '#262523', 'text-halo-color': c.halo, 'text-halo-width': 1.6 };
      m.addLayer({ id: 'names', type: 'symbol', source: 'cities', layout: label, paint });
      m.addLayer({ id: 'on-name', type: 'symbol', source: 'cities', filter: ['==', ['get', 'id'], ''], layout: { ...label, 'text-allow-overlap': true, 'text-size': 14 }, paint });
      if (saved?.selected) mark(m, saved.selected);
    });
    const at = (p: maplibregl.Point) => (m.getLayer('cities') ? (m.queryRenderedFeatures([[p.x - 7, p.y - 7], [p.x + 7, p.y + 7]], { layers: ['cities', 'names'] })[0]?.properties.id as string | undefined) : undefined);
    m.on('click', (e) => { const id = at(e.point); if (id) pick.current(id, m.getCenter().toArray(), m.getZoom()); });
    m.on('mousemove', (e) => { const id = at(e.point); m.getCanvas().style.cursor = id ? 'pointer' : ''; mark(m, id ?? ''); });
    });
    return () => { clearTimeout(wait); map.current = null; made?.remove(); };
  }, [entries, dark, gl]);
  useEffect(() => { if (map.current) mark(map.current, hover ?? ''); }, [hover]);
  return gl ? <div ref={el} className="geo-canvas" role="region" aria-label="World map of rail networks. The list next to it holds the same cities." /> : <div className="map-note solid"><p>The world map needs WebGL, which is off in this browser. Pick a city from the list.</p></div>;
}
function mark(m: MLMap, id: string) { if (m.getLayer('on')) for (const l of ['on', 'on-name']) m.setFilter(l, ['==', ['get', 'id'], id]); }
