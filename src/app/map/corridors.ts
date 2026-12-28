import { haversine } from '@core/geo.ts';
import type { LonLat } from '@core/schema.ts';

export interface BundleEdge {
  a: string; b: string; points: LonLat[]; ids: string[]; sign: number;
}

// Compare the interior as well as the endpoints. Two services with the same
// stations can take opposite arcs around a loop.
export function samples(path: LonLat[]) {
  const length = [0];
  for (let i = 1; i < path.length; i++) length.push(length[i - 1] + haversine(path[i - 1], path[i]));
  let i = 1;
  return Array.from({length: 9}, (_, k): LonLat => {
    const d = length.at(-1)! * k / 8;
    while (i < path.length - 1 && length[i] < d) i++;
    return blend(path[i - 1], path[i], (d - length[i - 1]) / (length[i] - length[i - 1] || 1));
  });
}
function blend(a: LonLat, b: LonLat, t: number): LonLat {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
// Taper platform offsets into the station symbol. Round only short portions
// of corners, never the stops themselves or the stored geographic shapes.
export function stroke(path: LonLat[], a: LonLat, b: LonLat) {
  // Trim only endpoint stubs, never a loop passing back near a station.
  let start = 1, end = path.length - 1;
  while (start < end && haversine(path[start],a) < 12) start++;
  while (end > start && haversine(path[end-1],b) < 12) end--;
  const p = [a, ...path.slice(start,end), b];
  const out = [a];
  for (let i = 1; i < p.length - 1; i++) {
    const x = p[i], prev = p[i-1], next = p[i+1];
    const l = haversine(prev,x), r = haversine(x,next);
    if (l < 1 || r < 1) continue;
    // Tangent quadratic fillets. The two trims consume at most 96% of
    // their common segment. Bound the cut to 48m (<=12m from either leg).
    const cut = Math.min(48, l * .48, r * .48);
    const u = blend(x,prev,cut/l), v = blend(x,next,cut/r);
    const sag = haversine(x,blend(u,v,.5)) / 2;
    // Chord error decreases quadratically. Sample at detail resolution;
    // GeoJSON tiling then simplifies in screen space at each zoom level.
    const count = Math.max(2, Math.min(24,Math.ceil(Math.sqrt(sag/.075))));
    for (let j=0; j<=count; j++) {
      const t = j/count;
      out.push(blend(blend(u,x,t),blend(x,v,t),t));
    }
  }
  return [...out,b];
}

// Carry left-to-right order along the strongest continuation first. A shared
// location alone (including crossings) never makes a continuation.
export function orient(edges: BundleEdge[]) {
  const incident = new Map<string, BundleEdge[]>();
  for (const edge of edges) for (const id of [edge.a,edge.b]) {
    const list = incident.get(id) ?? []; list.push(edge); incident.set(id,list);
  }
  for (const seed of [...edges].sort((a,b) => b.ids.length - a.ids.length)) {
    if (seed.sign) continue;
    seed.sign = 1;
    const queue = [seed];
    for (const e of queue) for (const id of [e.a,e.b]) {
      const adjacent = incident.get(id)!.filter(x => !x.sign && x.ids.some(l => e.ids.includes(l)));
      for (const x of adjacent) {
        x.sign = e.sign * (e.a === x.a || e.b === x.b ? -1 : 1);
        queue.push(x);
      }
    }
  }
}
