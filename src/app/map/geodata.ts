import { orient, samples, stroke, type BundleEdge } from './corridors.ts';
import { decodePolyline, haversine } from '@core/geo.ts';
import { MODE_STYLE } from '@core/layout/render.ts';
import { onCanvas } from '@core/palette.ts';
import type { Journey } from '@core/routing.ts';
import { shapeOf, type GeometryDoc, type LonLat, type NetworkDoc } from '@core/schema.ts';
import { pickName } from '@core/text.ts';
import type { StopKind } from '../lib/view.ts';

export type FC = GeoJSON.FeatureCollection;
const fc = (features: GeoJSON.Feature[]): FC => ({ type: 'FeatureCollection', features });
/** Track of one hop, oriented a to b. Falls back to a straight line when the source has no geometry. */
export function hopShape(net: Map<string, LonLat>, geo: GeometryDoc, line: string, a: string, b: string): LonLat[] | null {
  const p = net.get(a), q = net.get(b); if (!p || !q) return null;
  const s = shapeOf(geo, line, a, b), pts = s ? decodePolyline(s) : [a < b ? p : q, a < b ? q : p];
  return a < b ? pts : [...pts].reverse();
}
export function lineFeatures(net: NetworkDoc, geo: GeometryDoc, dark: boolean, hide: ReadonlySet<string>): FC {
  const lines = new Map(net.lines.filter(l => !hide.has(l.id)).map(l => [l.id,l]));
  const coord = new Map(net.stations.map(s => [s.id,s.coord]));
  const pairs = new Map<string, Set<string>>();
  for (const s of net.services) if (lines.has(s.lineId)) for (let i=1;i<s.stations.length;i++) {
    const key = [s.stations[i-1],s.stations[i]].sort().join('|');
    const ids = pairs.get(key) ?? new Set<string>(); ids.add(s.lineId); pairs.set(key,ids);
  }
  const edges: BundleEdge[] = [];
  for (const [key,ids] of [...pairs].sort(([a],[b]) => a.localeCompare(b,'en'))) {
    const [a,b] = key.split('|');
    const groups: {edge: BundleEdge; sample: LonLat[]}[] = [];
    for (const id of [...ids].sort()) {
      const path = hopShape(coord,geo,id,a,b); if (!path || path.length < 2) continue;
      const sample = samples(path);
      const group = groups.find(g => g.sample.every((p,i) => haversine(p,sample[i]) < 38));
      if (group) group.edge.ids.push(id);
      else {
        const edge = {a,b,points:path,ids:[id],sign:0};
        edges.push(edge); groups.push({edge,sample});
      }
    }
  }
  // A complex may have separate street and underground platforms. Reconcile
  // small survey differences only at the same station, never at crossings.
  const platforms = new Map<string,LonLat[]>();
  const anchor = (id: string, point: LonLat) => {
    const list = platforms.get(id) ?? [];
    const near = list.find(p => haversine(p,point) < 38);
    if (near) return near;
    list.push(point); platforms.set(id,list);
    return point;
  };
  // Join consecutive shapes of the same line even when one ends at the
  // opposite end of a platform. Resolve the whole bundle before drawing.
  const roots = new Map<string,string>();
  const root = (key: string): string => {
    let r = key;
    while (roots.has(r)) r = roots.get(r)!;
    if (key !== r) roots.set(key,r);
    return r;
  };
  for (const e of edges) for (const stop of [e.a,e.b]) {
    const first = root(stop+'|'+e.ids[0]);
    for (const id of e.ids.slice(1)) {
      const other = root(stop+'|'+id);
      if (first !== other) roots.set(other,first);
    }
  }
  const anchors = new Map<string,LonLat>();
  function endpoint(stop: string, line: string, point: LonLat) {
    const key = root(stop+'|'+line);
    if (!anchors.has(key)) anchors.set(key,anchor(stop,point));
    return anchors.get(key)!;
  }
  for (const e of edges) e.points = stroke(e.points,endpoint(e.a,e.ids[0],e.points[0]),endpoint(e.b,e.ids[0],e.points.at(-1)!));
  orient(edges);
  const out: GeoJSON.Feature[] = [];
  for (const {a,b,points,ids,sign} of edges) {
    // A single painted lane can represent multiple train numbers. Retain
    // membership for filters, line highlighting and itinerary lookup.
    const lanes = new Map<string,string[]>();
    for (const id of ids) {
      const line = lines.get(id)!, key = line.mode + ':' + line.color.toLowerCase();
      const lane = lanes.get(key) ?? []; lane.push(id); lanes.set(key,lane);
    }
    [...lanes.values()].forEach((lane,i) => {
      const id = lane[0], l = lines.get(id)!;
      const off = sign * (i - (lanes.size - 1)/2);
      const ref = lane.map(k => lines.get(k)!.ref).join('/');
      out.push({type:'Feature',properties:{id, a,b, ref, missing: !shapeOf(geo,id,a,b), color:onCanvas(l.color,dark),lines:`|${lane.join('|')}|`,off,w:Math.min(1,MODE_STYLE[l.mode].w/7)}, geometry:{type:'LineString',coordinates:points}});
    });
  }
  return fc(out);
}
export function stationFeatures(net: NetworkDoc, lang: string, hide: ReadonlySet<string>, stops: StopKind): FC {
  const at = new Map<string, Set<string>>(), xfer = new Set(net.transfers.flatMap((t) => [t.from, t.to]));
  const ends = new Set(net.services.filter((s) => !s.minor && s.stations[0] !== s.stations.at(-1)).flatMap((s) => [s.stations[0], s.stations.at(-1)!]));
  for (const s of net.services) if (s.status === 'open' && !hide.has(s.lineId)) for (const x of s.stations) at.set(x, (at.get(x) ?? new Set()).add(s.lineId));
  // Names thin out as you zoom out: stations of heavier rail first, then busy tram stops, then all of them.
  const heavy = new Set(net.lines.filter((l) => l.mode !== 'tram').map((l) => l.id)), only = !net.lines.some((l) => heavy.has(l.id) && !hide.has(l.id));
  const big = (id: string) => [...(at.get(id) ?? [])].some((l) => heavy.has(l)), held = new Set(net.stations.filter((s) => s.group && big(s.id)).map((s) => s.group!));
  const rank = (s: NetworkDoc['stations'][0]) => { if (big(s.id)) return 0; const n = at.get(s.id)?.size ?? 0; return s.group && held.has(s.group) ? 2 : only ? (n > 2 ? 0 : n > 1 ? 1 : 2) : n > 2 ? 1 : 2; };
  const wanted = (s: NetworkDoc['stations'][0]) => stops === 'all' || (stops === 'stepfree' ? s.wheelchair === 'yes' : stops === 'ends' ? ends.has(s.id) : (at.get(s.id)?.size ?? 0) > 1 || xfer.has(s.id));
  const colors = new Map(net.lines.filter(l => l.status === 'open' && !hide.has(l.id)).map(l => [l.id,l.color]));
  const serving = new Map<string,Set<string>>();
  const complex = (s: NetworkDoc['stations'][0]) => s.group ? 'g:'+s.group : 's:'+s.id;
  for (const s of net.stations) if (s.status === 'open') {
    const key = complex(s), lines = serving.get(key) ?? new Set<string>();
    for (const id of at.get(s.id) ?? []) if (colors.has(id)) lines.add(id);
    serving.set(key,lines);
  }
  const labels = new Set<string>(), symbols = new Set<string>();
  const main = new Set(net.lines.filter(l => l.mode === 'commuter' || l.mode === 'metro').map(l => l.id));
  const weight = (id: string) => [...(at.get(id) ?? [])].reduce((n,l) => n + (main.has(l) ? 4 : 1),0);
  const visible = net.stations.slice().sort((a,b) => weight(b.id) - weight(a.id));
  return fc(visible.filter((s) => (at.has(s.id) || (s.status !== 'open' && !hide.size)) && wanted(s)).map((s) => {
    const name = pickName(s.names,lang), key = (s.group ?? s.id) + '|' + name;
    const label = !labels.has(key); labels.add(key);
    const members = [...(serving.get(complex(s)) ?? [])].sort();
    const palette = symbols.has(complex(s)) ? [] : [...new Set(members.map(id => colors.get(id)!))];
    if (s.status === 'open') symbols.add(complex(s));
    const groupId = complex(s);
    const priority = (at.get(s.id)?.size ?? 0) + Number(ends.has(s.id)) + Number(xfer.has(s.id));
    return { type: 'Feature', properties: { id: s.id, name, label, priority, palette, groupId, members: `|${members.join("|")}|`, lines: `|${[...(at.get(s.id) ?? [])].join('|')}|`, hub: (at.get(s.id)?.size ?? 0) > 1 || xfer.has(s.id) ? 1 : 0, open: s.status === 'open' ? 1 : 0, rank: Math.max(rank(s), priority >= 3 ? 0 : priority >= 2 ? 1 : 2) }, geometry: { type: 'Point', coordinates: s.coord } }; }));
}
/** Use the rendered endpoints for both the symbols and their pointer targets. */
export function platformFeatures(stations: FC, tracks: FC) {
  const ends = new Map<string,Map<string,LonLat>>();
  const axes = new Map<LonLat,number>();
  for (const f of tracks.features) {
    if (f.geometry.type !== 'LineString') continue;
    for (const side of ['a','b']) {
      const id = f.properties![side], point = f.geometry.coordinates.at(side === 'a' ? 0 : -1)! as LonLat;
      const neighbor = f.geometry.coordinates.at(side === 'a' ? 1 : -2)!;
      const dx = (neighbor[0]-point[0])*Math.cos(point[1]*Math.PI/180);
      const dy = neighbor[1]-point[1];
      // A capsule spans the lanes. Normalize equivalent angles to avoid
      // reversing the colour order when the stored hop direction changes.
      const angle = Math.atan2(dx,dy)*180/Math.PI;
      if (!axes.has(point)) axes.set(point,(angle+270)%180-90);
      const group = ends.get(id) ?? new Map<string,LonLat>();
      if (!group.has(point.join())) group.set(point.join(),point); ends.set(id,group);
    }
  }
  const dots: GeoJSON.Feature[] = [], links: GeoJSON.Feature[] = [];
  for (const f of stations.features) {
    const points = [...(ends.get(f.properties!.id)?.values() ?? [])];
    if (!points.length) { dots.push(f); continue; }
    points.forEach((p,i) => {
      dots.push({...f, properties:{...f.properties,angle:axes.get(p) ?? 0,label: !i && f.properties!.label, palette: i ? [] : f.properties!.palette}, geometry:{type:'Point',coordinates:p}});
      if (i && haversine(points[0],p) < 300) links.push({type:'Feature',properties:{id:f.properties!.id},geometry:{type:'LineString',coordinates:[points[0],p]}});
    });
  }
  return {dots:fc(dots), links:fc(links)};
}
export function journeyFeatures(net: NetworkDoc, geo: GeometryDoc, j: Journey | null, dark: boolean, tracks?: FC): FC {
  if (!j) return fc([]);
  const coord = new Map(net.stations.map((s) => [s.id, s.coord])), color = new Map(net.lines.map((l) => [l.id, l.color]));
  const paths = new Map<string,LonLat[]>();
  for (const f of tracks?.features ?? []) if (f.geometry.type === 'LineString') {
    const {lines,a,b} = f.properties!;
    for (const id of lines.split('|').filter(Boolean)) paths.set([id,a,b].join('|'),f.geometry.coordinates as LonLat[]);
  }
  return fc(j.legs.flatMap((l): GeoJSON.Feature[] => {
    if (l.kind === 'walk') return l.from === l.to ? [] : [{ type: 'Feature', properties: { walk: 1, color: dark ? '#b8b6ad' : '#62615b' }, geometry: { type: 'LineString', coordinates: [coord.get(l.from)!, coord.get(l.to)!] } }];
    const pts: LonLat[] = [];
    // Trains may pass closed stations, whose hops have no shape of their own; those become straight lines.
    for (let i = 1; i < l.stations.length; i++) {
      const a = l.stations[i-1], b = l.stations[i], path = paths.get([l.lineId,...[a,b].sort()].join('|'));
      pts.push(...(path ? a < b ? path : [...path].reverse() : hopShape(coord,geo,l.lineId,a,b) ?? []));
    }
    return [{ type: 'Feature', properties: { walk: 0, color: onCanvas(color.get(l.lineId)!, dark) }, geometry: { type: 'LineString', coordinates: pts } }];
  }));
}
