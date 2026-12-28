import type { Bundle, Line, LonLat, Mode, NetworkDoc, Station } from '../../src/core/schema.ts';
import { emptyBundle } from '../../src/core/editor/ops.ts';
import { generateLayout } from '../../src/core/layout/index.ts';

export const st = (id: string, x: number, y: number, p: Partial<Station> = {}): Station => ({ id, names: { local: id.toUpperCase() }, altNames: [], coord: [10 + x / 100, y / 100] as LonLat, status: 'open', wheelchair: 'unknown', entrances: [], platforms: [], sourceIds: [], ...p });
export const ln = (id: string, p: Partial<Line> = {}): Line => ({ id, ref: id, names: { local: id }, mode: 'metro' as Mode, status: 'open', color: '#0f3f93', style: 'solid', sourceIds: [], ...p });
/** Services from strings such as "a b c". Both directions unless the text starts with ">". */
export function net(stations: Station[], lines: Line[], runs: Record<string, string[]>, p: Partial<NetworkDoc> = {}): NetworkDoc {
  const b = emptyBundle({ id: 'test', city: { local: 'Test' }, country: 'XX', center: [10, 0] }).network;
  const services = Object.entries(runs).flatMap(([l, rs]) => rs.flatMap((r, i) => { const one = r.startsWith('>'), s = r.replace('>', '').trim().split(/\s+/); return [{ id: `${l}:${i}a`, lineId: l, stations: s, status: 'open' as const, sourceIds: [] }, ...(one ? [] : [{ id: `${l}:${i}b`, lineId: l, stations: [...s].reverse(), status: 'open' as const, sourceIds: [] }])]; }));
  return { ...b, stations, lines, services, ...p };
}
export const bundleOf = (n: NetworkDoc): Bundle => { const e = emptyBundle({ id: n.id, city: n.city, country: n.country, center: n.center }); return { network: n, geometry: e.geometry, layout: generateLayout(n, null, { variants: 1, rounds: 1 }).layout }; };
/** Two lines crossing at c: 1 = a b c d e (west to east), 2 = f g c h i (north to south). */
export const cross = () => net([st('a', 0, 0), st('b', 1, 0), st('c', 2, 0), st('d', 3, 0), st('e', 4, 0), st('f', 2, 2), st('g', 2, 1), st('h', 2, -1), st('i', 2, -2)], [ln('1'), ln('2', { color: '#d6336c' })], { 1: ['a b c d e'], 2: ['f g c h i'] });
