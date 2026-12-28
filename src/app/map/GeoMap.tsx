import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Map as MLMap, Marker, Popup } from 'maplibre-gl';
import type { GeometryDoc } from '@core/schema.ts';
import { pickName } from '@core/text.ts';
import { basemap, FONTS, PALETTE } from './basemap.ts';
import type { MapProps } from './DiagramMap.tsx';
import { interchangeIcons } from './interchange.ts';
import { journeyFeatures, lineFeatures, platformFeatures, stationFeatures } from './geodata.ts';
import { hasWebGL, maplibregl } from './maplibre.ts';

export default function GeoMap({ net, geometry, lang, dark, insets, journey, line, from, to, selected, hide, stops, onStation, onLine, popover }: MapProps & { geometry: GeometryDoc }) {
  const el = useRef<HTMLDivElement>(null), map = useRef<MLMap | null>(null), pick = useRef(onStation), popup = useRef<Popup | null>(null);
  const [ready, setReady] = useState(0), [offline, setOffline] = useState(false), [slot] = useState(() => document.createElement('div')), [gl] = useState(hasWebGL);
  const selectLine = useRef(onLine); selectLine.current = onLine;
  pick.current = onStation;
  const coord = useMemo(() => new Map(net.stations.map((s) => [s.id, s.coord])), [net]);
  const box = useMemo(() => { const x = net.stations.map((s) => s.coord[0]).sort((a, b) => a - b), y = net.stations.map((s) => s.coord[1]).sort((a, b) => a - b), q = (a: number[], t: number) => a[Math.floor((a.length - 1) * t)]; return x.length ? [[q(x, 0.03), q(y, 0.03)], [q(x, 0.97), q(y, 0.97)]] as [[number, number], [number, number]] : null; }, [net]);

  useEffect(() => {
    if (!el.current || !gl) return;
    const holder = el.current; let made: MLMap | null = null;
    // Wait a tick: a mount that React throws away at once should not start map workers.
    const wait = setTimeout(() => {
    const m = made = new maplibregl.Map({ container: holder, style: basemap(dark), center: net.center, zoom: 10, attributionControl: { compact: false }, dragRotate: false, pitchWithRotate: false, localIdeographFontFamily: "'PingFang SC','Hiragino Sans','Noto Sans CJK SC','Microsoft YaHei',sans-serif" });
    map.current = m; m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.ScaleControl({}), 'bottom-right');
    if (box) m.fitBounds(box, { padding: 60, duration: 0 });
    m.on('error', (e) => { if (/fetch|load|network|AJAX/i.test(e.error?.message ?? '')) setOffline(true); });
    m.on('style.load', () => {
      const c = dark ? PALETTE.dark : PALETTE.light, empty = { type: 'FeatureCollection' as const, features: [] };
      for (const s of ['lines', 'stations', 'journey', 'links']) m.addSource(s, { type: 'geojson', tolerance: .08, data: empty, ...(s === 'lines' && { attribution: '' }) });
      const scaled = (key: string, a: number,b: number,d: number): any => ['interpolate',['linear'],['zoom'],9,['*',['get',key],a],13,['*',['get',key],b],17,['*',['get',key],d]];
      const w = scaled('w',1.15,2.15,3.7), off = scaled('off',1.65,3.15,5.2);
      const rounded = { 'line-cap':'round','line-join':'round' } as const;
      m.addLayer({id:'track-case',type:'line',source:'lines',layout:rounded,paint:{'line-color':c.halo,'line-width':scaled('w',2,3.65,6),'line-offset':off}});
      m.addLayer({ id: 'lines', type: 'line', source: 'lines', filter:['!=',['get','missing'],true], layout: rounded, paint: { 'line-color': ['get', 'color'], 'line-width': w, 'line-offset': off } });
      m.addLayer({id:'unmapped',type:'line',source:'lines',filter:['==',['get','missing'],true],layout:rounded,paint:{'line-dasharray':[2,2],'line-width':w,'line-offset':off,'line-color':['get','color']}});
      m.addLayer({id:'route-refs',type:'symbol',source:'lines',minzoom:14,filter:['<=',['length',['get','ref']],5],layout:{'symbol-placement':'line','symbol-spacing':420,'text-field':['get','ref'],'text-font':FONTS.bold,'text-size':11,'text-offset':[0,-1.25],'text-padding':12,'text-max-angle':20},paint:{'text-color':dark?'#fafafa':'#242321','text-halo-color':c.halo,'text-halo-width':2}});
      m.addLayer({ id: 'journey-case', type: 'line', source: 'journey', filter: ['==', ['get', 'walk'], 0], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.halo, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 4, 16, 8] } });
      m.addLayer({ id: 'journey', type: 'line', source: 'journey', filter: ['==', ['get', 'walk'], 0], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2.3, 16, 4.8] } });
      m.addLayer({ id: 'journey-walk', type: 'line', source: 'journey', filter: ['==', ['get', 'walk'], 1], paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [1, 1.5] } });
      for (const [id,width,color] of [['link-case',4,dark?'#fafafa':'#262523'],['link-core',2,c.halo]] as const)
        m.addLayer({id,type:'line',source:'links',minzoom:12,layout:rounded,paint:{'line-color':color,'line-width':width}});
      const hub: any = ['==',['get','hub'],1];
      m.addLayer({id:'stations',type:'circle',source:'stations',minzoom:9,filter:['<=',['get','rank'],['step',['zoom'],0,10.5,1,12,2]],paint:{
        'circle-radius':['interpolate',['linear'],['zoom'],9,1,12,['case',hub,2.2,1.45],16,['case',hub,3.75,2.6]],
        'circle-color':c.halo,'circle-stroke-color':dark?'#f6f5f2':'#262523',
        'circle-stroke-width':['interpolate',['linear'],['zoom'],9,.55,13,['case',hub,1.25,.85],17,['case',hub,1.65,1.15]]
      }});
      m.addLayer({id:'interchanges',type:'symbol',source:'stations',minzoom:11,filter:['has','icon'],layout:{
        'icon-image':['get','icon'],'icon-rotate':['coalesce',['get','angle'],0],'icon-rotation-alignment':'map', 'icon-allow-overlap':true,'icon-ignore-placement':true,
        'icon-size':['interpolate',['linear'],['zoom'],11,.4,13,.6,16,.92,18,1]
      }});
      m.addLayer({ id: 'names', type: 'symbol', source: 'stations', minzoom: 11, filter: ['all',['get','label'],['<=', ['get', 'rank'], ['step', ['zoom'], 0, 12, 1, 13.5, 2]]], layout: { 'symbol-sort-key': ['-', 0, ['get','priority']], 'text-padding': 4, 'text-field': ['get', 'name'], 'text-font': FONTS.bold, 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 15, 13], 'text-variable-anchor': ['right', 'left', 'top-left', 'bottom-right', 'top', 'bottom'], 'text-radial-offset': ['case',['has','icon'],1.6,1.05], 'text-justify': 'auto', 'text-max-width': 8 }, paint: { 'text-color': ['case', ['==', ['get', 'open'], 1], dark ? '#f6f5f2' : '#262523', c.text], 'text-halo-color': c.halo, 'text-halo-width': 1.6 } });
      m.addLayer({ id: 'key-names', type: 'symbol', source: 'stations', maxzoom: 11, filter: ['==', ['get', 'id'], ''], layout: { 'text-field': ['get', 'name'], 'text-font': FONTS.bold, 'text-size': 12.5, 'text-variable-anchor': ['bottom', 'right', 'left', 'top'], 'text-radial-offset': 1, 'text-max-width': 9 }, paint: { 'text-color': dark ? '#f6f5f2' : '#262523', 'text-halo-color': c.halo, 'text-halo-width': 1.8 } });
      setReady((x) => x + 1);
    });
    const near = (p: maplibregl.Point) => { const f = m.getLayer('stations') ? m.queryRenderedFeatures([[p.x - 12, p.y - 12], [p.x + 12, p.y + 12]], { layers: ['stations', 'names'] }) : []; return f.length ? f.map((x) => ({ id: x.properties.id as string, d: Math.hypot(m.project((x.geometry as GeoJSON.Point).coordinates as [number,number]).x - p.x, m.project((x.geometry as GeoJSON.Point).coordinates as [number,number]).y - p.y) })).sort((a, b) => a.d - b.d)[0].id : null; };
    m.on('click', (e) => {
      const station = near(e.point);
      if (!station && m.getLayer('lines')) {
        const p = e.point;
        const hit = m.queryRenderedFeatures(p,{layers:['lines','unmapped','route-refs']})[0] ??
          m.queryRenderedFeatures([[p.x-5,p.y-5],[p.x+5,p.y+5]],{layers:['lines','unmapped']})[0];
        if (hit) return selectLine.current(hit.properties.id);
      }
      pick.current(station);
    });
    m.on('mousemove', (e) => { m.getCanvas().style.cursor = near(e.point) || (m.getLayer('lines') && m.queryRenderedFeatures(e.point,{layers:['lines','unmapped']}).length) ? 'pointer' : ''; });
    });
    return () => { clearTimeout(wait); map.current = null; popup.current = null; made?.remove(); };
  }, [dark, net, gl, box, coord]);

  const tracks = useMemo(() => lineFeatures(net,geometry,dark,hide),[net,geometry,dark,hide]);
  useEffect(() => {
    const m = map.current; if (!m || !ready) return;
    const {dots,links} = platformFeatures(stationFeatures(net,lang,hide,stops),tracks);
    interchangeIcons(m,dots,dark);
    (m.getSource('links') as any)?.setData(links);
    (m.getSource('lines') as any)?.setData(tracks); (m.getSource('stations') as any)?.setData(dots);
  }, [net, tracks, lang, ready, hide, stops,dark]);
  useEffect(() => {
    const m = map.current; if (!m || !ready) return;
    (m.getSource('journey') as any)?.setData(journeyFeatures(net, geometry, journey, dark, tracks));
    const on: any = line ? ['in', `|${line}|`, ['get', 'lines']] : null, used = journey ? new Set(journey.legs.flatMap((l) => (l.kind === 'ride' ? l.stations : [l.from, l.to]))) : null;
    const st: any = used ? ['in', ['get', 'id'], ['literal', [...used]]] : on;
    for (const id of ['link-case','link-core']) m.setPaintProperty(id,'line-opacity',used ? ['case',st,1,.12] : line ? .28 : 1);
    m.setPaintProperty('track-case','line-opacity', journey || line ? .22 : .86);
    m.setPaintProperty('route-refs','text-opacity',journey ? 0 : on ? ['case',on,1,0] : 1);
    const groups = used ? net.stations.filter(s => used.has(s.id)).map(s => s.group ? 'g:'+s.group : 's:'+s.id) : [];
    const focus: any = used ? ['in',['get','groupId'],['literal',groups]] : line ? ['in', `|${line}|`, ['get','members']] : null;
    m.setPaintProperty('interchanges','icon-opacity',focus ? ['case',focus,1,.18] : 1);
    for (const layer of ['lines','unmapped']) m.setPaintProperty(layer, 'line-opacity', journey ? 0.16 : on ? ['case', on, 1, 0.16] : 1);
    for (const [l, ps] of [['stations', ['circle-opacity', 'circle-stroke-opacity']], ['names', ['text-opacity']]] as const) for (const p of ps) m.setPaintProperty(l, p, st ? ['case', st, 1, 0.12] : 1);
    m.setFilter('key-names', ['in', ['get', 'id'], ['literal', journey ? [...new Set(journey.legs.flatMap((l) => [l.from, l.to]))] : []]]);
    const ids = used ? [...used] : line ? [...new Set(net.services.filter((s) => s.lineId === line).flatMap((s) => s.stations))] : [];
    if (ids.length > 1) { const b = new maplibregl.LngLatBounds(); ids.forEach((i) => { const c = coord.get(i); if (c) b.extend(c); }); m.fitBounds(b, { padding: { top: insets.top + 60, bottom: insets.bottom + 60, left: insets.left + 60, right: insets.right + 60 }, maxZoom: 15, duration: 600 }); }
  }, [journey, line, net, geometry, dark, ready, coord, insets, tracks]);
  useEffect(() => {
    const m = map.current; if (!m || !ready) return;
    const ms: Marker[] = [];
    for (const [s, l] of [[from, 'A'], [to, 'B']] as const) { const c = s && coord.get(s); if (!c) continue; const d = document.createElement('div'); d.className = 'pin'; d.textContent = l; ms.push(new maplibregl.Marker({ element: d }).setLngLat(c).addTo(m)); }
    return () => ms.forEach((x) => x.remove());
  }, [from, to, ready, coord]);
  const show = !!popover;
  useEffect(() => {
    const m = map.current; popup.current?.remove(); popup.current = null; const c = selected && coord.get(selected); if (!m || !ready || !c) return;
    if (!m.getBounds().contains(c) || m.getZoom() < 10) m.easeTo({ center: c, zoom: Math.max(12.5, m.getZoom()), offset: [0, -insets.bottom / 2], duration: 500 });
    if (show) popup.current = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: 'geo-pop', maxWidth: '320px' }).setLngLat(c).setDOMContent(slot).addTo(m);
  }, [selected, show, coord, slot, ready, insets.bottom]);

  if (!gl) return <div className="map-note solid" role="status"><p>This browser cannot draw the street map because WebGL is off. The diagram shows the same network.</p></div>;
  return (
    <div className="geo">
      <div ref={el} className="geo-canvas" aria-label={`Street map of the ${pickName(net.city, 'en')} network`} role="region" />
      {createPortal(popover, slot)}
      {offline && <div className="map-note" role="status">The street map background did not load. Lines and stations are still correct.</div>}
      <div className="map-tools" data-map-ui style={{ bottom: insets.bottom + 44 }}>
        <button onClick={() => map.current?.zoomIn()} aria-label="Zoom in" title="Zoom in"><svg viewBox="0 0 20 20"><path d="M10 4v12M4 10h12" /></svg></button>
        <button onClick={() => map.current?.zoomOut()} aria-label="Zoom out" title="Zoom out"><svg viewBox="0 0 20 20"><path d="M4 10h12" /></svg></button>
        <button onClick={() => box && map.current?.fitBounds(box, { padding: 60 })} aria-label="Show the whole network" title="Show the whole network"><svg viewBox="0 0 20 20"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" /></svg></button>
      </div>
    </div>
  );
}
