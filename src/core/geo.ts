import type { LonLat } from './schema.ts';

const R = 6371008.8, D = Math.PI / 180;
export function haversine(a: LonLat, b: LonLat): number {
  const s = Math.sin(((b[1] - a[1]) * D) / 2) ** 2 + Math.cos(a[1] * D) * Math.cos(b[1] * D) * Math.sin(((b[0] - a[0]) * D) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}
/** Local equirectangular projection in metres; y grows southwards, like screen coordinates. */
export function projector(c: LonLat) {
  const kx = R * D * Math.cos(c[1] * D), ky = R * D;
  return {
    to: (p: LonLat): [number, number] => [(p[0] - c[0]) * kx, -(p[1] - c[1]) * ky],
    from: (p: [number, number]): LonLat => [c[0] + p[0] / kx, c[1] - p[1] / ky],
  };
}
export function encodePolyline(pts: LonLat[]): string {
  let out = '', px = 0, py = 0;
  const enc = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1, s = '';
    while (n >= 0x20) { s += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; }
    return s + String.fromCharCode(n + 63);
  };
  for (const [lon, lat] of pts) {
    const y = Math.round(lat * 1e5), x = Math.round(lon * 1e5);
    out += enc(y - py) + enc(x - px); px = x; py = y;
  }
  return out;
}
export function decodePolyline(s: string): LonLat[] {
  const out: LonLat[] = [];
  let i = 0, x = 0, y = 0;
  const dec = () => {
    let r = 0, sh = 0, b: number;
    do { b = s.charCodeAt(i++) - 63; r |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < s.length) { y += dec(); x += dec(); out.push([x / 1e5, y / 1e5]); }
  return out;
}
/** Douglas-Peucker on planar points. */
export function simplify<T extends [number, number]>(pts: T[], tol: number): T[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st: [number, number][] = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop()!; let m = 0, k = -1;
    for (let i = a + 1; i < b; i++) { const d = segDist(pts[i], pts[a], pts[b]); if (d > m) { m = d; k = i; } }
    if (m > tol && k > 0) { keep[k] = 1; st.push([a, k], [k, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
export function segDist(p: [number, number], a: [number, number], b: [number, number]): number {
  return Math.hypot(...(([q]) => [p[0] - q[0], p[1] - q[1]] as [number, number])(closest(p, a, b)));
}
/** Closest point on segment ab, with its parameter. */
export function closest(p: [number, number], a: [number, number], b: [number, number]): [[number, number], number] {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return [[a[0] + t * dx, a[1] + t * dy], t];
}
export const pathLength = (p: [number, number][]) => p.reduce((s, q, i) => (i ? s + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);
