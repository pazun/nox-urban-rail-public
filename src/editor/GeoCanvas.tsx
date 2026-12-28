import { useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import * as O from '@core/editor/ops.ts';
import type { Bundle, LonLat } from '@core/schema.ts';
import { useDark, usePrefs } from '../app/lib/prefs.ts';
import { basemap, FONTS, PALETTE } from '../app/map/basemap.ts';
import { lineFeatures, type FC } from '../app/map/geodata.ts';
import { hasWebGL, maplibregl } from '../app/map/maplibre.ts';
import { pickName } from '@core/text.ts';
import { useActions } from './actions.ts';
import { useEditor } from './store.ts';

const NONE: ReadonlySet<string> = new Set();
const points = (b: Bundle, lang: string, on: Set<string>, from: string | null): FC => ({ type: 'FeatureCollection', features: b.network.stations.map((s) => ({ type: 'Feature', properties: { id: s.id, name: pickName(s.names, lang), on: on.has(s.id) || s.id === from ? 1 : 0, guess: s.coordBasis ? 1 : 0 }, geometry: { type: 'Point', coordinates: s.coord } })) });
export default function GeoCanvas({ bundle }: { bundle: Bundle }) {
  const el = useRef<HTMLDivElement>(null), map = useRef<MLMap | null>(null), [ready, setReady] = useState(0), [gl] = useState(hasWebGL), dark = useDark(), lang = usePrefs((s) => s.lang), { sel, from, reveal, tool } = useEditor(), act = useActions(), cur = useRef(bundle); cur.current = bundle;
  const on = useMemo(() => new Set(sel?.type === 'nodes' ? sel.station ? [sel.station] : sel.ids.flatMap((i) => bundle.layout.nodes.find((n) => n.id === i)?.stations ?? []) : sel?.type === 'transfer' ? [sel.a, sel.z] : []), [sel, bundle.layout]);
  useEffect(() => {
    if (!el.current || !gl) return; const holder = el.current; let made: MLMap | null = null;
    const wait = setTimeout(() => {
      const b = cur.current, m = made = new maplibregl.Map({ container: holder, style: basemap(dark), center: b.network.center, zoom: 11, dragRotate: false, pitchWithRotate: false, doubleClickZoom: false, attributionControl: { compact: false } }); map.current = m; m.touchZoomRotate.disableRotation();
      const box = new maplibregl.LngLatBounds(); b.network.stations.forEach((s) => box.extend(s.coord)); if (b.network.stations.length > 1) m.fitBounds(box, { padding: 60, duration: 0 });
      m.on('style.load', () => {
        const c = dark ? PALETTE.dark : PALETTE.light, empty: FC = { type: 'FeatureCollection', features: [] }, ink = dark ? '#f6f5f2' : '#262523'; m.addSource('lines', { type: 'geojson', data: empty }); m.addSource('st', { type: 'geojson', data: empty });
        m.addLayer({ id: 'lines', type: 'line', source: 'lines', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2, 14, 5], 'line-offset': ['interpolate', ['linear'], ['zoom'], 9, ['*', ['get', 'off'], 2], 14, ['*', ['get', 'off'], 5]] } });
        m.addLayer({ id: 'st', type: 'circle', source: 'st', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['case', ['==', ['get', 'on'], 1], 6, 3], 14, ['case', ['==', ['get', 'on'], 1], 9, 6]], 'circle-color': ['case', ['==', ['get', 'on'], 1], '#3f9c14', ['==', ['get', 'guess'], 1], '#f0b45a', c.halo], 'circle-stroke-color': ink, 'circle-stroke-width': 1.8 } });
        m.addLayer({ id: 'names', type: 'symbol', source: 'st', minzoom: 11, layout: { 'text-field': ['get', 'name'], 'text-font': FONTS.bold, 'text-size': 12, 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.8, 'text-max-width': 8 }, paint: { 'text-color': ink, 'text-halo-color': c.halo, 'text-halo-width': 1.6 } });
        setReady((x) => x + 1);
      });
      const near = (p: maplibregl.Point): string | null => { let best: string | null = null, bd = 13; for (const s of cur.current.network.stations) { const q = m.project(s.coord), d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = s.id; } } return best; };
      let held: { id: string; moved: boolean; at: LonLat } | null = null;
      m.on('mousedown', (e) => { const id = near(e.point); if (!id || useEditor.getState().tool !== 'select' || e.originalEvent.button) return; e.preventDefault(); held = { id, moved: false, at: [e.lngLat.lng, e.lngLat.lat] }; });
      m.on('mousemove', (e) => { if (!held) { m.getCanvas().style.cursor = near(e.point) ? 'pointer' : useEditor.getState().tool === 'station' ? 'crosshair' : ''; return; } held.moved = true; held.at = [+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)]; const b2 = O.updateStation(cur.current, held.id, { coord: held.at }); (m.getSource('st') as any)?.setData(points(b2, usePrefs.getState().lang, new Set([held.id]), null)); (m.getSource('lines') as any)?.setData(lineFeatures(b2.network, b2.geometry, dark, NONE)); });
      m.on('mouseup', () => { const h = held; held = null; if (h?.moved) { const s = useEditor.getState(), n = O.nodeOf(cur.current.layout, h.id); s.commit('move a station on the ground', O.updateStation(cur.current, h.id, { coord: h.at }), { sel: n ? { type: 'nodes', ids: [n.id], station: h.id } : null }); } });
      m.on('click', (e) => { const s = useEditor.getState(), id = near(e.point); if (s.tool === 'station' && !id) { act.addStation({ coord: [+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)] }); return; } if (s.tool === 'connect') { if (id) act.connectTo([id]); else s.set({ from: null }); return; } const n = id && O.nodeOf(cur.current.layout, id); s.select(n ? { type: 'nodes', ids: [n.id], station: cur.current.layout.nodes.find((x) => x.id === n.id)!.stations.length > 1 ? id : undefined } : null); });
    });
    return () => { clearTimeout(wait); map.current = null; made?.remove(); };
  }, [gl, dark, act]);
  useEffect(() => { const m = map.current; if (!m || !ready) return; (m.getSource('lines') as any)?.setData(lineFeatures(bundle.network, bundle.geometry, dark, NONE)); (m.getSource('st') as any)?.setData(points(bundle, lang, on, tool === 'connect' ? from : null)); }, [bundle, dark, lang, on, from, tool, ready]);
  useEffect(() => { const s = reveal && cur.current.network.stations.find((x) => x.id === reveal.station); if (s && map.current) map.current.easeTo({ center: s.coord, zoom: Math.max(13, map.current.getZoom()), duration: 400 }); }, [reveal, ready]);
  if (!gl) return <div className="map-note solid" role="status">This browser cannot draw the street map because WebGL is off. Coordinates can still be typed in the station panel.</div>;
  return <div className="geo"><div ref={el} className="geo-canvas" data-testid="geographic" role="region" aria-label="Street map. Drag a station to correct its position." /></div>;
}
