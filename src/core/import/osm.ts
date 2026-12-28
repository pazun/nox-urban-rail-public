/**
 * OpenStreetMap public-transport relations. extract() boils an Overpass answer down to one compact record per route: tags,
 * ordered calls with their platforms, and the stitched track. The worldwide pipeline and the editor's import share it.
 * buildOsm() is the editor's direct way from those records to one network.
 */
import { emptyBundle } from '../editor/ops.ts';
import { encodePolyline, haversine, projector, simplify } from '../geo.ts';
import { segKey, type LonLat, type Line, type Mode, type Names, type NetworkDoc, type Service, type Station, type XY } from '../schema.ts';
import { decodePolyline } from '../geo.ts';
import { fold } from '../text.ts';
import { assignedColor, centerOf, cutAtStops, fillTimes, inferTransfers, slug, uniqueId, type ImportIssue, type ImportResult } from './build.ts';
import { altsOf, hexOf, interval, isoDate, lineName, namesOf, splitCalls, wheelchair } from './osm-tags.ts';

export interface OsmElement { type: 'node' | 'way' | 'relation'; id: number; lat?: number; lon?: number; tags?: Record<string, string>; members?: { type: string; ref: number; role: string }[] }
export interface Call { k: string; name: string; c: LonLat; tags?: Record<string, string>; plat?: string; area?: number; on?: false; off?: false }
export interface RawRoute { id: number; tags: Record<string, string>; master?: { id: number; tags: Record<string, string> }; calls: Call[]; track: string[]; ways: number; note?: string; /** The stops were read off the track, because the route lists none. */ fromTrack?: true }

const KEEP = /^(name(:.+)?|int_name|alt_name|official_name|short_name|wheelchair|local_ref|ref|railway:ref|wikidata|start_date|network|operator|website|opening_hours|uic_name|railway|station|tram|light_rail|subway|train)$/;
const slim = (t?: Record<string, string>) => (t ? Object.fromEntries(Object.entries(t).filter(([k, v]) => KEEP.test(k) && v.length < 160)) : undefined);
export type El = OsmElement & { geometry?: { lat: number; lon: number }[] };

export function extract(els: El[]): { routes: RawRoute[]; areas: { id: number; name?: string; m: string[] }[] } {
  const by = new Map(els.map((e) => [e.type[0] + e.id, e])), areaOf = new Map<string, El>(), masterOf = new Map<number, El>(), areas: { id: number; name?: string; m: string[] }[] = [];
  for (const e of els) if (e.type === 'relation' && e.members) {
    if (e.tags?.public_transport === 'stop_area') { areas.push({ id: e.id, name: e.tags.name, m: e.members.filter((m) => m.type !== 'way' || /platform/.test(m.role)).map((m) => m.type[0] + m.ref) }); for (const m of e.members) areaOf.set(m.type[0] + m.ref, e); }
    if (e.tags?.type === 'route_master') for (const m of e.members) if (m.type === 'relation') masterOf.set(m.ref, e);
  }
  const at = (e?: El): LonLat | null => (!e ? null : e.lon !== undefined ? [e.lon, e.lat!] : e.geometry?.length ? [e.geometry.reduce((s, p) => s + p.lon, 0) / e.geometry.length, e.geometry.reduce((s, p) => s + p.lat, 0) / e.geometry.length] : null);
  const routes: RawRoute[] = [];
  for (const r of els) {
    if (r.type !== 'relation' || r.tags?.type !== 'route' || !r.members) continue;
    const stops: { e: El; c: LonLat; role: string }[] = [], plats: typeof stops = [];
    for (const m of r.members) {
      const e = by.get(m.type[0] + m.ref), c = at(e);
      if (!e || !c || /inactive/.test(m.role)) continue;
      const rw = e.tags?.railway;
      if (/^platform/.test(m.role) || (!m.role && m.type !== 'relation' && (rw === 'platform' || e.tags?.public_transport === 'platform'))) plats.push({ e, c, role: m.role });
      else if (m.type === 'node' && (/^(stop|forward:stop|backward:stop|station|halt)/.test(m.role) || (!m.role && /^(tram_stop|station|halt|stop)$/.test(rw ?? '')))) stops.push({ e, c, role: m.role });
    }
    const main = stops.length >= 2 && stops.length * 1.4 >= plats.length ? stops : plats.length >= 2 ? plats : stops, other = main === stops ? plats : stops;
    const calls: Call[] = [];
    for (const s of main) {
      const k = s.e.type[0] + s.e.id;
      const mate = other.map((p) => ({ p, d: haversine(p.c, s.c) })).filter((x) => x.d < 90).sort((a, b) => a.d - b.d)[0]?.p;
      const area = areaOf.get(k) ?? (mate && areaOf.get(mate.e.type[0] + mate.e.id));
      const name = s.e.tags?.name ?? mate?.e.tags?.name ?? area?.tags?.name ?? s.e.tags?.ref_name ?? s.e.tags?.description ?? '';
      const p = main === plats ? s.e : mate?.e, plat = p?.tags?.local_ref ?? p?.tags?.ref ?? s.e.tags?.local_ref;
      const tags = { ...slim(area?.tags), ...slim(mate?.e.tags), ...slim(s.e.tags) } as Record<string, string>;
      if (calls.at(-1)?.k === k) continue;
      calls.push({ k, name: name.trim(), c: [+s.c[0].toFixed(6), +s.c[1].toFixed(6)], tags, ...(plat && plat.length < 8 && { plat }), ...(area && { area: area.id }), ...(/exit_only/.test(s.role) && { on: false as const }), ...(/entry_only/.test(s.role) && { off: false as const }) });
    }
    // Track: member ways in order, joined end to end wherever they touch.
    const ways = r.members.filter((m) => m.type === 'way' && !/platform|stop/.test(m.role)).map((m) => by.get('w' + m.ref)).filter((w): w is El => !!w?.geometry && w.geometry.length > 1 && !/platform/.test(`${w.tags?.railway} ${w.tags?.public_transport}`));
    const parts: LonLat[][] = []; let cur: LonLat[] = [];
    const same = (a: LonLat, b: LonLat) => Math.abs(a[0] - b[0]) < 2e-6 && Math.abs(a[1] - b[1]) < 2e-6;
    ways.forEach((w) => {
      const g = w.geometry!.map((p) => [p.lon, p.lat] as LonLat);
      if (!cur.length) { cur = g; return; }
      const e = cur.at(-1)!, s = cur[0];
      if (same(e, g[0])) cur.push(...g.slice(1)); else if (same(e, g.at(-1)!)) cur.push(...g.reverse().slice(1));
      else if (cur.length === g.length || parts.length === 0) {
        // The very first way may be drawn against the direction of travel.
        if (same(s, g[0])) { cur.reverse(); cur.push(...g.slice(1)); } else if (same(s, g.at(-1)!)) { cur.reverse(); cur.push(...g.reverse().slice(1)); } else { parts.push(cur); cur = g; }
      } else { parts.push(cur); cur = g; }
    });
    if (cur.length) parts.push(cur);
    const track = parts.map((p) => { const P = projector(p[0]); return encodePolyline(simplify(p.map(P.to) as XY[], 3).map(P.from)); });
    const m = masterOf.get(r.id);
    routes.push({ id: r.id, tags: r.tags, ...(m && { master: { id: m.id, tags: m.tags ?? {} } }), calls, track, ways: ways.length });
  }
  return { routes, areas };
}

export interface OsmRoute { id: string; ref: string; name: string; mode: Mode; color?: string; operator?: string; calls: number; routes: RawRoute[] }
const MODE: Record<string, Mode> = { subway: 'metro', light_rail: 'light_rail', tram: 'tram', monorail: 'monorail', train: 'commuter' };
const QUERY = (box: string) => `[out:json][timeout:90];rel(${box})[type=route][route~"^(subway|light_rail|tram|monorail|train)$"]->.a;.a out body;node(r.a)->.n;.n out body;way(r.a);out tags geom;rel(bn.n)[public_transport=stop_area];out body;rel(br.a)[type=route_master];out body;`;
/** The Overpass query an editor can run at overpass-turbo.eu, for the area around a point. */
export const osmQuery = (at: LonLat, km = 15) => { const dy = km / 111, dx = dy / Math.max(0.2, Math.cos((at[1] * Math.PI) / 180)); return QUERY([at[1] - dy, at[0] - dx, at[1] + dy, at[0] + dx].map((v) => v.toFixed(3)).join(',')); };

/** Lines found in an Overpass answer: routes under one master, or with the same mode and number. */
export function readOsm(json: unknown): { lines: OsmRoute[]; skipped: number } {
  const els = (json as { elements?: El[] } | null)?.elements; if (!Array.isArray(els)) throw new Error('This is not an Overpass answer. Export the raw data as JSON and choose that file.');
  const by = new Map<string, OsmRoute>(); let skipped = 0;
  for (const r of extract(els).routes) {
    const mode = MODE[r.tags.route]; if (!mode || r.calls.length < 2 || !r.calls.every((c) => c.name)) { skipped++; continue; }
    const t = { ...r.tags, ...r.master?.tags }, ref = r.tags.ref ?? t.ref ?? lineName(t.name ?? '') ?? String(r.id), k = r.master ? `m${r.master.id}` : `${mode}|${ref}|${t.operator ?? t.network ?? ''}`, o = by.get(k);
    if (o) { o.routes.push(r); o.calls = Math.max(o.calls, r.calls.length); o.color ??= hexOf(t.colour); } else by.set(k, { id: k, ref: ref || String(r.id), name: lineName(t.name ?? '') || ref, mode, color: hexOf(t.colour), operator: t.operator ?? t.network, calls: r.calls.length, routes: [r] });
  }
  for (const m of new Set([...by.values()].map((x) => x.mode))) { const rs = [...by.values()].filter((x) => x.mode === m).flatMap((x) => x.routes), uniq = [...new Map(rs.flatMap((r) => r.calls).map((c) => [c.k, c])).values()], pos = new Map(uniq.map((c, i) => [c.k, i])), done = splitCalls(uniq, haversine, rs.map((r) => r.calls.map((c) => pos.get(c.k)!))); for (const r of rs) r.calls = r.calls.map((c) => done[pos.get(c.k)!]); }
  if (!by.size) throw new Error('No rail routes with named stops were found in this file. Ask Overpass for the relations with their members, as in the query shown here.');
  return { lines: [...by.values()].sort((a, b) => a.mode.localeCompare(b.mode) || a.ref.localeCompare(b.ref, 'en', { numeric: true })), skipped };
}

export function buildOsm(lines: OsmRoute[], o: { id: string; city: Names; country: string }): ImportResult {
  const issues: ImportIssue[] = [], stations: (Station & { mode: Mode; n: number })[] = [], at = new Map<string, string>(), sid = new Set<string>(), lid = new Set<string>(), out: Line[] = [], services: Service[] = [], shapes: Record<string, string> = {};
  // Stops with one name, one mode and little distance between them are one station; each stop position becomes a platform.
  const byName = new Map<string, typeof stations>();
  const stop = (c: Call, mode: Mode): string => {
    const k = `${mode}|${c.k}`, had = at.get(k); if (had) return had;
    const f = `${mode}|${fold(c.name)}`, near = byName.get(f)?.find((s) => haversine(s.coord, c.c) < (mode === 'tram' ? 250 : 400));
    const plat = { id: c.k, coord: c.c, ...(c.plat && { ref: c.plat }) };
    if (near) { near.coord = [+((near.coord[0] * near.n + c.c[0]) / (near.n + 1)).toFixed(6), +((near.coord[1] * near.n + c.c[1]) / (near.n + 1)).toFixed(6)]; near.n++; near.platforms.push(plat); near.sourceIds.push(c.k); if (near.wheelchair === 'unknown') near.wheelchair = wheelchair(c.tags?.wheelchair); at.set(k, near.id); return near.id; }
    const names = namesOf({ ...c.tags, name: c.name }), id = uniqueId(slug(names.en ?? names.local) || 'st', sid), w = wheelchair(c.tags?.wheelchair);
    const s = { id, names, altNames: altsOf(c.tags ?? {}), coord: c.c, status: 'open' as const, wheelchair: w, ...(w !== 'unknown' && { accessibilitySource: 'osm' }), entrances: [], platforms: [plat], ...(c.tags?.wikidata && { wikidata: c.tags.wikidata }), sourceIds: [c.k], mode, n: 1 };
    stations.push(s); byName.set(f, [...(byName.get(f) ?? []), s]); at.set(k, id); return id;
  };
  const ops = new Map<string, string>(), run = new Map<Service, RawRoute>();
  for (const l of lines) {
    const id = uniqueId(slug(l.ref) || 'line', lid), t = { ...l.routes[0].tags, ...l.routes[0].master?.tags }, gap = interval(t.interval); if (l.operator && !ops.has(l.operator)) ops.set(l.operator, `op-${ops.size + 1}`);
    out.push({ id, ref: l.ref, names: { local: l.name || l.ref }, mode: l.mode, status: 'open', style: 'solid', color: l.color ?? assignedColor(out.length), ...(!l.color && { colorAssigned: true }), ...(l.operator && { operatorId: ops.get(l.operator) }), ...(gap && { headwaySec: gap, headwayBasis: 'published' as const }), ...(isoDate(t.start_date) && { opened: isoDate(t.start_date) }), ...(t.opening_hours && { openingHours: t.opening_hours }), ...((t.heritage === 'yes' || t.historic === 'yes') && { heritage: true }), ...((/^(night|only)$/.test(t.by_night ?? '') || t.service === 'night') && { night: true }), sourceIds: l.routes.map((r) => `r${r.id}`) });
    if (!l.color) issues.push({ severity: 'warning', message: `${l.ref} has no colour in OpenStreetMap and got a stand-in.` });
    for (const r of l.routes) {
      const st: string[] = [], pl: string[] = []; for (const c of r.calls) { const s = stop(c, l.mode); if (st.at(-1) !== s) { st.push(s); pl.push(c.k); } }
      if (st.length < 2 || services.some((s) => s.lineId === id && s.stations.join('>') === st.join('>'))) continue;
      const s: Service = { id: `${id}:${services.filter((x) => x.lineId === id).length + 1}`, lineId: id, stations: st, platforms: pl, status: 'open', sourceIds: [`r${r.id}`] }; services.push(s); run.set(s, r);
    }
    // A single one-way relation usually means that nobody has drawn the way back, not that there is none.
    const own = services.filter((s) => s.lineId === id); if (own.length === 1 && own[0].stations[0] !== own[0].stations.at(-1)) { services.push({ id: `${id}:2`, lineId: id, stations: [...own[0].stations].reverse(), status: 'open', sourceIds: own[0].sourceIds }); issues.push({ severity: 'warning', message: `${l.ref} is mapped in one direction only. The way back was added with the same stops; check it.` }); }
  }
  const pr = projector(centerOf(stations)), pos = new Map(stations.map((s) => [s.id, pr.to(s.coord)]));
  for (const [s, r] of run) for (const part of r.track) {
    const xy = decodePolyline(part).map(pr.to), cut = cutAtStops(xy, s.stations.map((x) => pos.get(x)!), 250);
    cut.forEach((c, i) => { if (!c) return; const [a, z] = [s.stations[i], s.stations[i + 1]], key = segKey(s.lineId, a, z); if (!shapes[key]) shapes[key] = encodePolyline((a < z ? c : [...c].reverse()).map(pr.from)); });
  }
  // The same name in two modes, close together, is one place with a walk between its parts.
  const place = new Map<string, typeof stations>(); for (const s of stations) { const k = fold(s.names.local); place.set(k, [...(place.get(k) ?? []), s]); }
  for (const [k, g] of place) for (const s of g) if (g.some((x) => x !== s && haversine(x.coord, s.coord) < 300)) s.group = `g-${slug(k) || g[0].id}`;
  const st: Station[] = stations.map((x) => { const { mode, n, ...s } = x; void mode; void n; return s; }), b = emptyBundle({ id: o.id, city: o.city, country: o.country, center: centerOf(st) });
  b.geometry.shapes = shapes;
  b.network = fillTimes({ ...b.network, lines: out, stations: st, services, segments: [] as NetworkDoc['segments'], transfers: inferTransfers(st, []), operators: [...ops].map(([name, id]) => ({ id, name })), sources: [{ id: 'osm', title: 'OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright', license: 'ODbL 1.0', retrieved: new Date().toISOString().slice(0, 10) }] });
  return { bundle: b, issues, stats: { lines: out.length, stations: st.length, services: services.length, publishedTimes: 0 } };
}
