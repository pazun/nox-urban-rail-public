/** Shared last step of the importers: colours, ids, returns, inferred transfers and a finished bundle. */
import { estimateRunSec, estimateWalkSec } from '../estimate.ts';
import { closest, haversine, simplify } from '../geo.ts';
import { ASSIGNED } from '../palette.ts';
import type { Bundle, LonLat, Mode, NetworkDoc, Station, XY } from '../schema.ts';
import { fold } from '../text.ts';

export interface ImportIssue { severity: 'error' | 'warning'; message: string; row?: number }
export interface ImportResult { bundle: Bundle; issues: ImportIssue[]; stats: { lines: number; stations: number; services: number; publishedTimes: number } }
export const slug = (s: string) => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
export function uniqueId(base: string, used: Set<string>): string { let id = base || 'x', i = 2; while (used.has(id)) id = `${base || 'x'}-${i++}`; used.add(id); return id; }
export const assignedColor = (i: number) => ASSIGNED[i % ASSIGNED.length];
export function centerOf(st: { coord: LonLat }[]): LonLat { const m = (f: (s: { coord: LonLat }) => number) => { const a = st.map(f).sort((x, y) => x - y); return +(a[a.length >> 1] ?? 0).toFixed(5); }; return [m((s) => s.coord[0]), m((s) => s.coord[1])]; }
const MODES: Record<string, Mode> = { metro: 'metro', subway: 'metro', underground: 'metro', 'light rail': 'light_rail', light_rail: 'light_rail', lrt: 'light_rail', stadtbahn: 'light_rail', tram: 'tram', streetcar: 'tram', tramway: 'tram', 's-bahn': 'commuter', monorail: 'monorail', commuter: 'commuter', suburban: 'commuter', rail: 'commuter', 'people mover': 'people_mover', people_mover: 'people_mover', apm: 'people_mover' };
export const modeOf = (s: string | undefined): Mode => MODES[(s ?? '').trim().toLowerCase()] ?? 'metro';

/** Same name and close together: propose a walking transfer, marked as inferred. */
export function inferTransfers(stations: Station[], have: NetworkDoc['transfers']): NetworkDoc['transfers'] {
  const out = [...have], known = new Set(have.flatMap((t) => [`${t.from}|${t.to}`, `${t.to}|${t.from}`])), by = new Map<string, Station[]>();
  for (const s of stations) { const k = fold(s.names.local); by.set(k, [...(by.get(k) ?? []), s]); }
  for (const g of by.values()) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) { const m = haversine(g[i].coord, g[j].coord); if (m < 300 && !known.has(`${g[i].id}|${g[j].id}`)) out.push({ from: g[i].id, to: g[j].id, meters: Math.round(m), seconds: estimateWalkSec(m, false), basis: 'estimated', kind: 'in-station', evidence: 'inferred', wheelchair: 'unknown' }); }
  return out;
}
/** Estimated running times for every hop that has none. */
export function fillTimes(net: NetworkDoc): NetworkDoc {
  const have = new Set(net.segments.map((s) => `${s.lineId}|${s.from}|${s.to}`)), st = new Map(net.stations.map((s) => [s.id, s.coord])), mode = new Map(net.lines.map((l) => [l.id, l.mode])), segments = [...net.segments];
  for (const s of net.services) for (let i = 1; i < s.stations.length; i++) { const [a, b] = [s.stations[i - 1], s.stations[i]], k = `${s.lineId}|${a}|${b}`; if (have.has(k)) continue; have.add(k); const m = Math.round(haversine(st.get(a)!, st.get(b)!)); segments.push({ lineId: s.lineId, from: a, to: b, seconds: estimateRunSec(m, mode.get(s.lineId)!), meters: m, basis: 'estimated' }); }
  return { ...net, segments };
}
/** Pieces of a track between consecutive stops, or null where the track does not pass both of them within `max` metres. */
export function cutAtStops(xy: XY[], stops: XY[], max = 400): (XY[] | null)[] {
  const out: (XY[] | null)[] = []; let from = 0, prev: { i: number; q: XY } | null = null;
  for (let k = 0; k < stops.length; k++) {
    const c = stops[k]; let bi = from, bq: XY = xy[from] ?? xy[0], bd = Infinity;
    for (let i = Math.max(1, from); i < xy.length; i++) { const [q] = closest(c, xy[i - 1], xy[i]), d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (d < bd - 1) { bd = d; bi = i; bq = q as XY; } else if (bd < 150 && d > bd + 1500) break; }
    if (k) out.push(prev && bd < max ? simplify([prev.q, ...xy.slice(prev.i, bi), bq], 6) as XY[] : null);
    if (bd < max) { prev = { i: bi, q: bq }; from = Math.max(0, bi - 1); } else prev = null;
  }
  return out;
}
