/**
 * From a LayoutDoc to drawable shapes: bundled line strokes, junction curves, station symbols and labels.
 * Pure geometry with no DOM, so the web map, the editor, the SVG/PNG export and the tests share it.
 */
import type { LayoutDoc, Mode, NetworkDoc, XY } from '../schema.ts';

/** How each mode is drawn. Weight gives the order of importance; the white core tells modes apart without relying on colour. */
export const MODE_STYLE: Record<Mode, { w: number; core?: { w: number; dash?: string } }> = {
  metro: { w: 7.6 }, light_rail: { w: 6 }, tram: { w: 4.4 }, commuter: { w: 7, core: { w: 2.6 } }, monorail: { w: 6.4, core: { w: 2.2, dash: '5 4' } }, people_mover: { w: 5.6, core: { w: 2.4, dash: '0.1 5' } },
};
export const GAP = 1.2;
/** Widest bundle that still leaves room between neighbouring stops. Wider ones are drawn proportionally thinner. */
const MAX_BUNDLE = 42;

export interface Stroke { key: string; color: string; lines: string[]; d: string; a: string; b: string; dashed: boolean; core?: { w: number; dash?: string }; w: number; /** For junction curves: the two neighbouring nodes. */ via?: [string, string] }
export interface Symbol { /** Only trams call here. */ street?: boolean; node: string; stations: string[]; /** shared: several lines call here side by side, but none of them parts. */ kind: 'stop' | 'shared' | 'interchange' | 'terminus'; x: number; y: number; w: number; h: number; angle: number; color: string; lines: string[] }
export interface MapScene { strokes: Stroke[]; symbols: Symbol[]; connectors: { a: string; b: string; d: string }[]; bounds: [number, number, number, number]; segs: { a: XY; b: XY; w: number; edge: number }[]; stopOffsets: Map<string, XY> }

interface Group { color: string; lines: string[]; mode: Mode; w: number }
/** Lines of one colour and mode share a stroke, as trunk colours do on official diagrams. */
function groupsOf(net: NetworkDoc) {
  const m = new Map<string, Group>(), of = new Map<string, string>();
  for (const l of net.lines) {
    const k = `${l.color}|${l.mode}|${l.style}|${l.status}`;
    const g = m.get(k) ?? { color: l.color, lines: [], mode: l.mode, w: MODE_STYLE[l.mode].w };
    g.lines.push(l.id); m.set(k, g); of.set(l.id, k);
  }
  return { m, of };
}

const coreOf = (mode: Mode, style: string, k: number): { core?: { w: number; dash?: string } } => { const c = MODE_STYLE[mode].core ?? (style === 'cased' ? { w: 2.2 } : undefined); return c ? { core: { ...c, w: +(c.w * k).toFixed(2) } } : {}; };

/** Lines left off the diagram until someone asks for them: night routes and heritage runs. */
export const quietLines = (net: NetworkDoc): Set<string> => { const q = net.lines.filter((l) => l.night || l.heritage || l.status === 'closed'); return new Set(q.length < net.lines.length ? q.map((l) => l.id) : []); };

/** Stations that no line serves are left out unless `all` is set, as the editor does. */
export function buildScene(net: NetworkDoc, layout: LayoutDoc, o: { all?: boolean; hide?: ReadonlySet<string> } = {}): MapScene {
  if (o.hide?.size) net = { ...net, lines: net.lines.filter((l) => !o.hide!.has(l.id)), services: net.services.filter((s) => !o.hide!.has(s.lineId)) };
  const { m: groups, of } = groupsOf(net);
  const pos = new Map(layout.nodes.map((n) => [n.id, [n.x, n.y] as XY]));
  const lines = new Map(net.lines.map((l) => [l.id, l]));
  interface E { i: number; k: number; a: string; b: string; curved?: boolean; pts: XY[]; keys: string[]; lines: Map<string, string[]> }
  const edges: E[] = layout.edges.filter((e) => pos.has(e.a) && pos.has(e.b)).map((e, i) => {
    const by = new Map<string, string[]>();
    for (const l of e.lines) if (of.has(l)) by.set(of.get(l)!, [...(by.get(of.get(l)!) ?? []), l]);
    const keys = [...by.keys()], total = keys.reduce((s, k) => s + groups.get(k)!.w + GAP, -GAP);
    return { i, k: total > MAX_BUNDLE ? MAX_BUNDLE / total : 1, a: e.a, b: e.b, curved: e.curved, pts: clean([pos.get(e.a)!, ...e.points, pos.get(e.b)!]), keys, lines: by };
  });
  const at = new Map<string, E[]>();
  for (const e of edges) if (e.keys.length) for (const n of [e.a, e.b]) at.set(n, [...(at.get(n) ?? []), e]);
  const dirOut = (e: E, n: string): number => { const p = e.a === n ? [e.pts[0], e.pts[1]] : [e.pts.at(-1)!, e.pts.at(-2)!]; return Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]); };

  // Order parallel lines so that they fan out without crossing. For each pair, look where they part at either end.
  const memo = new Map<string, number>();
  const compare = (e: E, x: string, y: string): number => {
    const k = `${e.i}|${x}|${y}`;
    if (memo.has(k)) return memo.get(k)!;
    const run: { e: E; flip: boolean }[] = [{ e, flip: false }];
    const follow = (from: E, node: string, flip: boolean, dir: 1 | -1): number => {
      let cur = from, n = node, f = flip;
      for (let guard = 0; guard < 400; guard++) {
        const nx = at.get(n)!.filter((o) => o !== cur && o.keys.includes(x)), ny = at.get(n)!.filter((o) => o !== cur && o.keys.includes(y));
        const both = nx.filter((o) => ny.includes(o));
        if (nx.length === 1 && ny.length === 1 && both.length === 1 && !run.some((r) => r.e === both[0])) {
          const o = both[0], enter = o.a === n;
          f = dir === 1 ? !enter : enter; run.push({ e: o, flip: f }); n = enter ? o.b : o.a; cur = o; continue;
        }
        const back = dirOut(cur, n);
        const turn = (os: E[]) => { const only = os.filter((o) => !both.includes(o)); const u = only.length ? only : os; return u.length ? u.reduce((s, o) => { let t = dirOut(o, n) - back; while (t <= 0) t += 2 * Math.PI; return s + t; }, 0) / u.length : null; };
        const tx = turn(nx), ty = turn(ny);
        if (tx === null && ty === null) return 0;
        // Looking along the travel direction, a small turn angle from "back" lies on the left-hand side.
        const vx = tx ?? Math.PI, vy = ty ?? Math.PI;
        return Math.abs(vx - vy) < 1e-6 ? 0 : (vx < vy ? 1 : -1) * dir;
      }
      return 0;
    };
    const fwd = follow(e, e.b, false, 1), bwd = follow(e, e.a, false, -1);
    let s = fwd + bwd;
    if (!s) s = fwd || bwd || (x < y ? -1 : 1);
    s = Math.sign(s);
    for (const r of run) { const i = r.e.i, v = r.flip ? -s : s; memo.set(`${i}|${x}|${y}`, v); memo.set(`${i}|${y}|${x}`, -v); }
    return s;
  };
  for (const e of edges) if (e.keys.length > 1) {
    const rank = new Map(e.keys.map((k) => [k, e.keys.reduce((s, o) => (o === k ? s : s + compare(e, k, o)), 0)]));
    e.keys.sort((a, b) => rank.get(a)! - rank.get(b)! || (a < b ? -1 : 1));
  }

  const strokes: Stroke[] = [], ends = new Map<string, { p: XY; dir: number }>(), segs: MapScene['segs'] = [];
  const widthOf = (e: E) => e.k * e.keys.reduce((s, k) => s + groups.get(k)!.w + GAP, -GAP);
  const offset = (e: E, k: string) => { let x = -widthOf(e) / 2; for (const q of e.keys) { const w = groups.get(q)!.w * e.k; if (q === k) return x + w / 2; x += w + GAP * e.k; } return 0; };
  edges.forEach((e, i) => {
    for (const k of e.keys) {
      const g = groups.get(k)!, pts = shift(e.pts, offset(e, k)), l0 = lines.get(e.lines.get(k)![0])!;
      const dash = l0.style === 'dashed' || l0.status !== 'open';
      strokes.push({ key: `${i}|${k}`, color: g.color, lines: e.lines.get(k)!, d: roundPath(pts, (e.curved ? 600 : 16) + Math.abs(offset(e, k))), a: e.a, b: e.b, dashed: dash, ...coreOf(g.mode, l0.style, e.k), w: +(g.w * e.k).toFixed(2) });
      ends.set(`${i}|${k}|${e.a}`, { p: pts[0], dir: dirOut(e, e.a) }); ends.set(`${i}|${k}|${e.b}`, { p: pts.at(-1)!, dir: dirOut(e, e.b) });
    }
    if (e.keys.length) for (let j = 1; j < e.pts.length; j++) segs.push({ a: e.pts[j - 1], b: e.pts[j], w: widthOf(e), edge: i });
  });

  // Curves through junctions, only where a train really continues from one edge to the next.
  const moves = movements(net, layout);
  for (const n of layout.nodes) {
    const E = at.get(n.id) ?? [];
    for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
      const o1 = E[i].a === n.id ? E[i].b : E[i].a, o2 = E[j].a === n.id ? E[j].b : E[j].a;
      const mv = moves.get(`${n.id}|${o1 < o2 ? `${o1}|${o2}` : `${o2}|${o1}`}`);
      for (const k of E[i].keys) {
        if (!E[j].keys.includes(k)) continue;
        const ls = E[i].lines.get(k)!.filter((l) => E[j].lines.get(k)!.includes(l) && (!mv || mv.has(l)));
        if (!ls.length || (moves.size && !mv)) continue;
        const p = ends.get(`${E[i].i}|${k}|${n.id}`)!, q = ends.get(`${E[j].i}|${k}|${n.id}`)!;
        if (Math.hypot(p.p[0] - q.p[0], p.p[1] - q.p[1]) < 0.3) continue;
        const r = 14, a: XY = [p.p[0] + Math.cos(p.dir) * r, p.p[1] + Math.sin(p.dir) * r], b: XY = [q.p[0] + Math.cos(q.dir) * r, q.p[1] + Math.sin(q.dir) * r];
        const l0 = lines.get(ls[0])!, g = groups.get(k)!;
        strokes.push({ key: `${n.id}|${k}|${i}-${j}`, color: g.color, lines: ls, d: `M${f(a)}C${f(p.p)} ${f(q.p)} ${f(b)}`, a: n.id, b: n.id, via: [o1, o2], dashed: false, ...coreOf(g.mode, l0.style, Math.min(E[i].k, E[j].k)), w: +(g.w * Math.min(E[i].k, E[j].k)).toFixed(2) });
      }
    }
  }

  const stopsAt = new Map<string, Set<string>>(), termAt = new Map<string, Set<string>>();
  for (const s of net.services) {
    if (lines.get(s.lineId)?.status === 'closed') continue;
    for (const st of s.stations) stopsAt.set(st, (stopsAt.get(st) ?? new Set()).add(s.lineId));
    if (!s.minor && s.stations[0] !== s.stations.at(-1)) for (const st of [s.stations[0], s.stations.at(-1)!]) termAt.set(st, (termAt.get(st) ?? new Set()).add(s.lineId));
  }
  const symbols: Symbol[] = [], stopOffsets = new Map<string, XY>();
  for (const n of layout.nodes) {
    const stop = new Set(n.stations.flatMap((s) => [...(stopsAt.get(s) ?? [])])), E = at.get(n.id) ?? [];
    const keys = new Set([...stop].map((l) => of.get(l)!));
    // The symbol spans the offsets of the lines that call here, measured across the widest corridor.
    const wide = [...E].sort((x, y) => y.keys.filter((k) => keys.has(k)).length - x.keys.filter((k) => keys.has(k)).length)[0];
    let angle = 0, w = 0, cx = n.x, cy = n.y;
    if (wide) {
      const off = wide.keys.filter((k) => keys.has(k)).map((k) => offset(wide, k)), t = wide.a === n.id ? Math.atan2(wide.pts[1][1] - wide.pts[0][1], wide.pts[1][0] - wide.pts[0][0]) : Math.atan2(wide.pts.at(-1)![1] - wide.pts.at(-2)![1], wide.pts.at(-1)![0] - wide.pts.at(-2)![0]);
      if (off.length) { const lo = Math.min(...off), hi = Math.max(...off), mid = (lo + hi) / 2; angle = t + Math.PI / 2; w = hi - lo; cx += Math.cos(angle) * mid; cy += Math.sin(angle) * mid; }
    }
    if (!stop.size && !o.all) continue;
    const lineIds = [...stop], multi = keys.size > 1 || n.stations.length > 1;
    const sameRun = n.stations.length === 1 && E.length <= 2 && E.every((e) => [...keys].every((k) => e.keys.includes(k)));
    const inter = multi && !sameRun;
    const nbrs = E.length, term = lineIds.some((l) => n.stations.some((s) => termAt.get(s)?.has(l))) && nbrs === 1;
    stopOffsets.set(n.id, [cx, cy]);
    // Street stops are small and close together; stations of heavier modes carry more weight on the page.
    const street = lineIds.length > 0 && lineIds.every((l) => lines.get(l)?.mode === 'tram'), H = street ? { inter: 11.5, multi: 7.4, term: 9.6, stop: 7 } : { inter: 15, multi: 10, term: 12, stop: 9 };
    symbols.push({ node: n.id, stations: n.stations, street, kind: inter ? 'interchange' : term ? 'terminus' : multi ? 'shared' : 'stop', x: +cx.toFixed(1), y: +cy.toFixed(1), w: inter ? Math.max(H.inter, w + H.inter) : multi ? w + H.multi : term ? H.term : H.stop, h: inter ? H.inter : multi ? H.multi : term ? H.term : H.stop, angle: +((angle * 180) / Math.PI).toFixed(1), color: groups.get(of.get(lineIds[0]) ?? '')?.color ?? '#4b5c7d', lines: lineIds });
  }
  const nodeOf = new Map(layout.nodes.flatMap((n) => n.stations.map((s) => [s, n.id] as const)));
  const seen = new Set<string>();
  const connectors = net.transfers.flatMap((t) => {
    const a = nodeOf.get(t.from), b = nodeOf.get(t.to);
    if (!a || !b || a === b || seen.has(`${a}|${b}`) || seen.has(`${b}|${a}`)) return [];
    seen.add(`${a}|${b}`);
    const p = stopOffsets.get(a), q = stopOffsets.get(b);
    if (!p || !q) return [];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 700 ? [] : [{ a, b, d: `M${f(p)}L${f(q)}` }];
  });
  const shown = o.all ? layout.nodes : layout.nodes.filter((n) => stopOffsets.has(n.id)), xs = shown.map((n) => n.x), ys = shown.map((n) => n.y);
  const mm = (a: number[], fn: (x: number, y: number) => number) => (a.length ? a.reduce((x, y) => fn(x, y)) : 0);
  return { strokes, symbols, connectors, segs, stopOffsets, bounds: [mm(xs, Math.min), mm(ys, Math.min), mm(xs, Math.max), mm(ys, Math.max)] };
}

/** node|prev|next -> lines that run through. Express hops are followed along the drawn corridor. */
function movements(net: NetworkDoc, layout: LayoutDoc): Map<string, Set<string>> {
  const nodeOf = new Map(layout.nodes.flatMap((n) => n.stations.map((s) => [s, n.id] as const)));
  const adj = new Map<string, Map<string, Set<string>>>();
  const len = new Map<string, number>(), pos = new Map(layout.nodes.map((n) => [n.id, n]));
  for (const e of layout.edges) for (const [a, b] of [[e.a, e.b], [e.b, e.a]]) { const m = adj.get(a) ?? new Map(); m.set(b, new Set(e.lines)); adj.set(a, m); const p = pos.get(a), q = pos.get(b); len.set(`${a}|${b}`, p && q ? Math.hypot(p.x - q.x, p.y - q.y) : 1); }
  const memo = new Map<string, string[]>();
  const path = (a: string, b: string, line: string): string[] => {
    if (adj.get(a)?.get(b)?.has(line)) return [a, b];
    const k = `${a}|${b}|${line}`;
    if (memo.has(k)) return memo.get(k)!;
    const dist = new Map([[a, 0]]), prev = new Map<string, string>(), open = new Set([a]);
    while (open.size) {
      let u = '', d = Infinity;
      for (const x of open) if (dist.get(x)! < d) { d = dist.get(x)!; u = x; }
      open.delete(u);
      if (u === b) break;
      for (const [v, ls] of adj.get(u) ?? []) if (ls.has(line)) { const nd = d + len.get(`${u}|${v}`)!; if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); open.add(v); } }
    }
    const out: string[] = [];
    if (prev.has(b)) { let c: string | undefined = b; while (c) { out.unshift(c); c = prev.get(c); } }
    memo.set(k, out);
    return out;
  };
  const res = new Map<string, Set<string>>();
  for (const s of net.services) {
    const seq = s.stations.map((x) => nodeOf.get(x)).filter(Boolean) as string[], full: string[] = [];
    for (let i = 1; i < seq.length; i++) { if (seq[i] === seq[i - 1]) continue; const p = path(seq[i - 1], seq[i], s.lineId); for (const n of p) if (full.at(-1) !== n) full.push(n); }
    const loop = full.length > 3 && full[0] === full.at(-1);
    for (let i = loop ? 0 : 1; i < full.length - 1; i++) {
      const a = i ? full[i - 1] : full.at(-2)!, b = full[i + 1], k = `${full[i]}|${a < b ? `${a}|${b}` : `${b}|${a}`}`;
      res.set(k, (res.get(k) ?? new Set()).add(s.lineId));
    }
  }
  return res;
}
/** Edges a ride follows on the diagram, as stroke keys, for highlighting a journey. */
export function rideNodes(net: NetworkDoc, layout: LayoutDoc, lineId: string, stations: string[]): string[] {
  const nodeOf = new Map(layout.nodes.flatMap((n) => n.stations.map((s) => [s, n.id] as const)));
  const adj = new Map<string, Set<string>>(), pos = new Map(layout.nodes.map((n) => [n.id, n]));
  for (const e of layout.edges) if (e.lines.includes(lineId)) { adj.set(e.a, (adj.get(e.a) ?? new Set()).add(e.b)); adj.set(e.b, (adj.get(e.b) ?? new Set()).add(e.a)); }
  const seq = stations.map((s) => nodeOf.get(s)).filter(Boolean) as string[], out: string[] = seq.slice(0, 1);
  void net;
  for (let i = 1; i < seq.length; i++) {
    const [a, b] = [seq[i - 1], seq[i]];
    if (a === b) continue;
    const dist = new Map([[a, 0]]), prev = new Map<string, string>(), open = new Set([a]);
    while (open.size) {
      let u = '', d = Infinity;
      for (const x of open) if (dist.get(x)! < d) { d = dist.get(x)!; u = x; }
      open.delete(u); if (u === b) break;
      for (const v of adj.get(u) ?? []) { const p = pos.get(u)!, q = pos.get(v)!, nd = d + Math.hypot(p.x - q.x, p.y - q.y); if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); open.add(v); } }
    }
    const p: string[] = []; let c: string | undefined = prev.has(b) ? b : undefined;
    while (c && c !== a) { p.unshift(c); c = prev.get(c); }
    out.push(...(p.length ? p : [b]));
  }
  return out;
}

const f = (p: XY) => `${+p[0].toFixed(1)} ${+p[1].toFixed(1)}`;
function clean(p: XY[]): XY[] { return p.filter((q, i) => !i || Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) > 0.5 || i === p.length - 1); }
/** Parallel copy of a polyline with mitred corners. */
export function shift(p: XY[], o: number): XY[] {
  if (!o || p.length < 2) return p;
  const nrm = (a: XY, b: XY): XY => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; };
  return p.map((q, i) => {
    const n1 = nrm(p[Math.max(0, i - 1)], p[Math.max(1, i)]), n2 = nrm(p[Math.min(p.length - 2, i)], p[Math.min(p.length - 1, i + 1)]);
    const k = 1 + n1[0] * n2[0] + n1[1] * n2[1], m = k < 0.3 ? 1 / 0.3 : 1 / k;
    return [q[0] + (n1[0] + n2[0]) * o * m, q[1] + (n1[1] + n2[1]) * o * m];
  });
}
export function roundPath(p: XY[], r: number): string {
  let d = `M${f(p[0])}`;
  for (let i = 1; i < p.length - 1; i++) {
    const a = p[i - 1], b = p[i], c = p[i + 1], l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]), k = Math.min(r, l1 / 2, l2 / 2);
    d += `L${f([b[0] + ((a[0] - b[0]) / (l1 || 1)) * k, b[1] + ((a[1] - b[1]) / (l1 || 1)) * k])}Q${f(b)} ${f([b[0] + ((c[0] - b[0]) / (l2 || 1)) * k, b[1] + ((c[1] - b[1]) / (l2 || 1)) * k])}`;
  }
  return d + `L${f(p.at(-1)!)}`;
}

/** The part of a scene that one ride uses. */
export function rideStrokes(scene: MapScene, path: string[], lineId: string): Stroke[] {
  const hop = new Set<string>(), turn = new Set<string>(), k = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (let i = 1; i < path.length; i++) { hop.add(k(path[i - 1], path[i])); if (i < path.length - 1) turn.add(`${path[i]}|${k(path[i - 1], path[i + 1])}`); }
  return scene.strokes.filter((s) => s.lines.includes(lineId) && (s.via ? turn.has(`${s.a}|${k(...s.via)}`) : hop.has(k(s.a, s.b))));
}
