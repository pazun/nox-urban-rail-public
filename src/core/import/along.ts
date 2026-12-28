import { closest, projector } from '../geo.ts';
import type { LonLat, XY } from '../schema.ts';
import type { Call } from './osm.ts';

export interface TrackStop { k: string; c: LonLat; tags: Record<string, string> }
/** Puts stops in the order a track passes them. Several objects of one stop, such as its platform and its place on the track, give one call. */
export function stopsAlong(line: LonLat[], stops: TrackStop[], reach = 30): Call[] {
  if (line.length < 2) return [];
  const p = projector(line[0]), pts = line.map(p.to) as XY[], at: { s: number; d: number; x: TrackStop }[] = [];
  for (const x of stops) {
    const q = p.to(x.c); let s = 0, best = { s: 0, d: Infinity };
    for (let i = 1; i < pts.length; i++) { const [c, u] = closest(q, pts[i - 1], pts[i]), l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]), d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (d < best.d) best = { s: s + u * l, d }; s += l; }
    if (best.d <= reach) at.push({ ...best, x });
  }
  at.sort((a, b) => a.s - b.s); const out: { s: number; x: TrackStop }[] = [], name = (x: TrackStop) => x.tags.name ?? '', onTrack = (x: TrackStop) => x.tags.public_transport !== 'platform';
  for (const a of at) {
    const l = out.at(-1), same = l && a.s - l.s < (name(a.x) && name(a.x) === name(l.x) ? 250 : !name(a.x) || !name(l.x) ? 60 : 25);
    if (!same) out.push(a); else if ((name(a.x) && !name(l.x)) || (onTrack(a.x) && !onTrack(l.x) && name(a.x))) out[out.length - 1] = { s: l.s, x: a.x };
  }
  return out.map(({ x }) => ({ k: x.k, name: name(x), c: x.c, tags: x.tags }));
}
