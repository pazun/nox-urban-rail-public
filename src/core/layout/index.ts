import type { GeometryDoc, LayoutDoc, NetworkDoc, XY } from '../schema.ts';
import { chains, drawGraph, ek, type DrawGraph } from './graph.ts';
import { Octi } from './octi.ts';
import { squeeze } from './squeeze.ts';
import { warp } from './warp.ts';

/** Diagram units per grid step. Station spacing, label size and line width are all tuned against this. */
export const UNIT = 56;
export interface LayoutOptions { variants?: number; rounds?: number; passes?: number; budgetMs?: number; /** What the budget is measured with. A busy computer should not make worse diagrams, so scripts pass processor time. */ clock?: () => number; /** Try only this one of the variants, for callers that spread them over processes. */ variant?: number }
export interface LayoutResult { layout: LayoutDoc; score: number; tight: number; crossings: number }

export const VARIANT_COUNT = 6;
/** Spacing and snapping settings tried in turn. The variant with the best score wins. */
const VARIANTS = [{ core: 0.9, snap: 0.55 }, { core: 1.3, snap: 0.35 }, { core: 0.6, snap: 0.75 }, { core: 1.7, snap: 0.55 }, { core: 1.1, snap: 0.15 }, { core: 0.9, snap: 0.9 }];

export function generateLayout(net: NetworkDoc, geometry?: GeometryDoc | null, o: LayoutOptions = {}): LayoutResult {
  const g = drawGraph(net, geometry);
  const empty: LayoutDoc = { schemaVersion: 2, networkId: net.id, origin: 'generated', nodes: [], edges: [], labels: {} };
  if (!g.nodes.size || !g.edges.size) return { layout: empty, score: 0, tight: 0, crossings: 0 };
  const ch = chains(g), clock = o.clock ?? Date.now, start = clock(), end = start + (o.budgetMs ?? 60_000);
  let best: LayoutResult | null = null;
  const done = (r: LayoutResult): LayoutResult => ({ ...r, layout: roomy(squeeze(r.layout)) });
  for (const v of o.variant !== undefined ? [VARIANTS[o.variant]] : VARIANTS.slice(0, o.variants ?? VARIANTS.length)) {
    const stretch = new Map<string, number>();
    for (let r = 0; r < (o.rounds ?? 4); r++) {
      if (best && clock() > end) return done(best);
      const pos = warp(g, { stretch, ...v });
      const oc = new Octi(g, ch, pos);
      oc.run(o.passes ?? 4, end, clock);
      const res = oc.result(), q = oc.quality();
      const tight = res.tight.reduce((s, t) => s + (0.92 - t.ratio) * ch[t.chain].mids.length, 0);
      // Crossings and cramped stations hurt most, then bends and distance from the real geography; larger sheets cost a little.
      const score = q.crossings * 9 + q.bends * 1.6 + q.sharp * 6 + q.back * 14 + q.off * 4 + q.stray * 0.6 + tight * 22 + q.length * 0.12;
      if (!best || score < best.score) best = { layout: toDoc(net.id, g, res), score, tight, crossings: q.crossings };
      if (!res.tight.length) break;
      for (const t of res.tight) { const c = ch[t.chain], all = [c.a, ...c.mids, c.b]; for (let i = 1; i < all.length; i++) { const k = ek(all[i - 1], all[i]); stretch.set(k, Math.min(5, (stretch.get(k) ?? 1) * Math.min(2.2, 1.08 / t.ratio))); } }
    }
  }
  return done(best!);
}

/** A few stops on a small sheet can end up closer than their names are tall. Such a sheet is enlarged as a whole. */
export function roomy(l: LayoutDoc): LayoutDoc {
  const at = new Map(l.nodes.map((n) => [n.id, [n.x, n.y] as XY])), len = l.edges.map((e) => { const q = [at.get(e.a)!, ...e.points, at.get(e.b)!]; return q.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - q[i][0], p[1] - q[i][1]), 0); }).sort((a, b) => a - b), mid = len[len.length >> 1];
  if (!mid || mid >= UNIT * 0.8) return l;
  const f = UNIT / mid, s = (v: number) => +(v * f).toFixed(1); return { ...l, nodes: l.nodes.map((n) => ({ ...n, x: s(n.x), y: s(n.y) })), edges: l.edges.map((e) => ({ ...e, points: e.points.map((p) => [s(p[0]), s(p[1])] as XY) })) };
}

function toDoc(networkId: string, g: DrawGraph, r: { nodes: Map<string, XY>; bends: Map<string, XY[]> }): LayoutDoc {
  const sc = (p: XY): XY => [Math.round(p[0] * UNIT * 10) / 10, Math.round(p[1] * UNIT * 10) / 10];
  const nodes = [...g.nodes.values()].map((n) => { const [x, y] = sc(r.nodes.get(n.id)!); return { id: n.id, stations: n.stations, x, y }; });
  const x0 = Math.min(...nodes.map((n) => n.x)), y0 = Math.min(...nodes.map((n) => n.y));
  for (const n of nodes) { n.x = +(n.x - x0).toFixed(1); n.y = +(n.y - y0).toFixed(1); }
  const edges = [...g.edges.values()].map((e) => {
    const f = r.bends.get(`${e.a}>${e.b}`), b = f ?? [...(r.bends.get(`${e.b}>${e.a}`) ?? [])].reverse();
    return { a: e.a, b: e.b, lines: [...e.lines].sort(), points: b.map((p) => { const q = sc(p); return [+(q[0] - x0).toFixed(1), +(q[1] - y0).toFixed(1)] as XY; }) };
  });
  return { schemaVersion: 2, networkId, origin: 'generated', nodes, edges, labels: {} };
}
export { drawGraph, chains, ek } from './graph.ts';
