/**
 * Direction-preserving spacing. City centres are dense and suburbs are sparse, so a scaled map is unreadable in the
 * middle. Each hop keeps its compass direction (nudged towards the nearest 45°) but gets a near-uniform length;
 * the positions that satisfy all hops best are the solution of a sparse least-squares problem.
 */
import type { XY } from '../schema.ts';
import type { DrawGraph } from './graph.ts';

export interface WarpOptions { stretch?: Map<string, number>; snap?: number; iterations?: number; /** Extra room around junctions, 0 = none. */ core?: number }
export function warp(g: DrawGraph, o: WarpOptions = {}): Map<string, XY> {
  const ids = [...g.nodes.keys()], ix = new Map(ids.map((k, i) => [k, i]));
  const geo = ids.map((k) => g.nodes.get(k)!.geo);
  const E = [...g.edges.entries()].map(([k, e]) => ({ k, a: ix.get(e.a)!, b: ix.get(e.b)!, w: 1 }));
  const d = E.map((e) => Math.max(1, Math.hypot(geo[e.a][0] - geo[e.b][0], geo[e.a][1] - geo[e.b][1])));
  const med = [...d].sort((a, b) => a - b)[d.length >> 1] || 1;
  // Junctions need space for their symbol, their label and the lines passing by.
  const core = o.core ?? 0.8;
  const busy = (i: number) => { const n = g.nodes.get(ids[i])!; return n.adj.size > 2 ? Math.min(1, 0.45 + (n.adj.size - 3) * 0.14) : 0; };
  const L = d.map((x, i) => (1 + core * (busy(E[i].a) + busy(E[i].b)) * 0.75) * Math.min(2.4, Math.max(0.95, (x / med) ** 0.42)) * (o.stretch?.get(E[i].k) ?? 1));
  const p: XY[] = geo.map((q) => [q[0] / med, q[1] / med]);
  const links = g.connectors.map(([a, b]) => ({ a: ix.get(a)!, b: ix.get(b)! }));
  const n = ids.length, adj: [number, number, number][][] = Array.from({ length: n }, () => []);
  const its = o.iterations ?? 10;
  for (let round = 0; round < its; round++) {
    const snap = (o.snap ?? 0.55) * Math.min(1, round / (its - 2));
    for (const a of adj) a.length = 0;
    E.forEach((e, i) => {
      // Geographic heading, pulled towards the current heading so that rings close smoothly, then towards 45° steps.
      const gx = geo[e.b][0] - geo[e.a][0], gy = geo[e.b][1] - geo[e.a][1], gl = Math.hypot(gx, gy) || 1;
      const cx = p[e.b][0] - p[e.a][0], cy = p[e.b][1] - p[e.a][1], cl = Math.hypot(cx, cy) || 1;
      const mix = round ? 0.45 : 0;
      const th = Math.atan2((gy / gl) * (1 - mix) + (cy / cl) * mix, (gx / gl) * (1 - mix) + (cx / cl) * mix);
      const oct = (Math.round(th / (Math.PI / 4)) * Math.PI) / 4, t = th + (oct - th) * snap;
      const vx = Math.cos(t) * L[i], vy = Math.sin(t) * L[i];
      adj[e.a].push([e.b, vx, vy]); adj[e.b].push([e.a, -vx, -vy]);
    });
    for (const l of links) {
      const vx = p[l.b][0] - p[l.a][0], vy = p[l.b][1] - p[l.a][1], len = Math.hypot(vx, vy) || 1, t = Math.min(1.5, Math.max(1, len));
      for (let k = 0; k < 2; k++) { adj[l.a].push([l.b, (vx / len) * t, (vy / len) * t]); adj[l.b].push([l.a, (-vx / len) * t, (-vy / len) * t]); }
    }
    // Gauss-Seidel with over-relaxation; a faint anchor keeps separate components in place.
    for (let it = 0; it < 220; it++) {
      let move = 0;
      for (let i = 0; i < n; i++) {
        const A = adj[i], an = 0.002;
        let sx = (geo[i][0] / med) * 0.8 * an, sy = (geo[i][1] / med) * 0.8 * an, w = an;
        for (const [j, vx, vy] of A) { sx += p[j][0] - vx; sy += p[j][1] - vy; w += 1; }
        const nx = p[i][0] + 1.6 * (sx / w - p[i][0]), ny = p[i][1] + 1.6 * (sy / w - p[i][1]);
        move = Math.max(move, Math.abs(nx - p[i][0]) + Math.abs(ny - p[i][1]));
        p[i] = [nx, ny];
      }
      if (move < 0.002) break;
    }
    if (round >= 2) repel(p, E, n);
  }
  return new Map(ids.map((k, i) => [k, p[i]]));
}
/** Push apart stations that ended up on top of each other without being neighbours. */
function repel(p: XY[], E: { a: number; b: number }[], n: number) {
  const near = new Set(E.map((e) => (e.a < e.b ? e.a * n + e.b : e.b * n + e.a)));
  const R = 1.5;
  for (let pass = 0; pass < 6; pass++) {
    const cell = new Map<string, number[]>();
    p.forEach((q, i) => { const k = `${Math.floor(q[0] / R)},${Math.floor(q[1] / R)}`; const c = cell.get(k); if (c) c.push(i); else cell.set(k, [i]); });
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(p[i][0] / R), cy = Math.floor(p[i][1] / R);
      for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const j of cell.get(`${x},${y}`) ?? []) {
        if (j <= i || near.has(i * n + j)) continue;
        let dx = p[j][0] - p[i][0], dy = p[j][1] - p[i][1], l = Math.hypot(dx, dy);
        if (l >= R) continue;
        if (l < 1e-6) { dx = 0.01 * ((i % 3) - 1 || 1); dy = 0.01; l = Math.hypot(dx, dy); }
        const f = ((R - l) / l) * 0.3;
        p[i] = [p[i][0] - dx * f, p[i][1] - dy * f]; p[j] = [p[j][0] + dx * f, p[j][1] + dy * f];
      }
    }
  }
}
