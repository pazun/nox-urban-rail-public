/**
 * Shorten long straight stretches. Names beside a vertical line need far less room than names along a horizontal one, so
 * horizontal bands of the sheet that only vertical track crosses can be squeezed. Moving whole bands keeps every angle,
 * every crossing and the order of stations, and it stops outer branches from dwarfing the city centre.
 */
import type { LayoutDoc, XY } from '../schema.ts';

const LEAST = 33, ROOM = 50;
export function squeeze(layout: LayoutDoc): LayoutDoc {
  if (layout.nodes.length < 3) return layout;
  const pos = new Map(layout.nodes.map((n) => [n.id, [n.x, n.y] as XY])), segs: [XY, XY][] = [];
  for (const e of layout.edges) { const p = [pos.get(e.a)!, ...e.points, pos.get(e.b)!]; for (let i = 1; i < p.length; i++) segs.push([p[i - 1], p[i]]); }
  const vertical = (s: [XY, XY]) => Math.abs(s[0][0] - s[1][0]) < 0.6, flat = (s: [XY, XY]) => Math.abs(s[0][1] - s[1][1]) < 0.6;
  const cuts = new Set<number>();
  for (const [a, b] of segs) { cuts.add(a[1]); cuts.add(b[1]); }
  // Leave the usual room above and below horizontal track, where the names of its stations are.
  const rows = [...new Set(segs.filter(flat).map((s) => s[0][1]))]; for (const y of rows) { cuts.add(y - ROOM); cuts.add(y + ROOM); }
  const ys = [...cuts].sort((a, b) => a - b), at: number[] = [0];
  for (let i = 1; i < ys.length; i++) {
    const y0 = ys[i - 1], y1 = ys[i], mid = (y0 + y1) / 2, h = y1 - y0; let k = 1;
    if (h > 0.01 && !rows.some((y) => Math.abs(y - mid) < ROOM)) {
      const over = segs.filter((s) => Math.min(s[0][1], s[1][1]) < mid && Math.max(s[0][1], s[1][1]) > mid);
      if (over.every(vertical)) k = over.length ? Math.min(1, Math.max(0.58, ...over.map((s) => LEAST / Math.abs(s[0][1] - s[1][1])))) : 0.6;
    }
    at.push(at[i - 1] + h * k);
  }
  const Y = (y: number): number => { let lo = 0, hi = ys.length - 1; while (lo < hi - 1) { const m = (lo + hi) >> 1; if (ys[m] <= y) lo = m; else hi = m; } return hi === lo ? at[lo] : at[lo] + ((y - ys[lo]) * (at[hi] - at[lo])) / (ys[hi] - ys[lo] || 1); }, r = (v: number) => Math.round(v * 10) / 10, y0 = Y(Math.min(...layout.nodes.map((n) => n.y)));
  return { ...layout, nodes: layout.nodes.map((n) => ({ ...n, y: r(Y(n.y) - y0) })), edges: layout.edges.map((e) => ({ ...e, points: e.points.map(([x, y]) => [x, r(Y(y) - y0)] as XY) })) };
}
