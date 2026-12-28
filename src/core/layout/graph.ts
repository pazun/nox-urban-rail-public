/** Turns a network into the drawing graph: interchange nodes, corridor edges and the chains between junctions. */
import { closest, decodePolyline, haversine, projector } from '../geo.ts';
import { shapeOf as trackOf, type GeometryDoc, type Mode, type NetworkDoc, type XY } from '../schema.ts';

export interface GNode { id: string; stations: string[]; geo: XY; adj: Set<string> }
export interface GEdge { a: string; b: string; lines: Set<string> }
export interface Chain { a: string; b: string; mids: string[]; lines: string[] }
export interface DrawGraph { nodes: Map<string, GNode>; edges: Map<string, GEdge>; connectors: [string, string][]; nodeOf: Map<string, string>;
  /** Movements trains actually make: node -> "prev|next" (sorted) -> lines. */
  through: Map<string, Map<string, Set<string>>> }

export const ek = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** Only open lines are drawn as services; unopened stations never enter the diagram graph. */
export function drawGraph(net: NetworkDoc, geometry?: GeometryDoc | null): DrawGraph {
  const stations = new Map(net.stations.map((s) => [s.id, s]));
  const lineOpen = new Set(net.lines.filter((l) => l.status === 'open' || l.status === 'construction').map((l) => l.id));
  const services = net.services.filter((s) => lineOpen.has(s.lineId) && s.status !== 'closed' && !s.minor);
  const linesAt = new Map<string, Set<string>>();
  for (const s of services) for (const id of s.stations) if (stations.has(id)) linesAt.set(id, (linesAt.get(id) ?? new Set()).add(s.lineId));

  // Merge in-station interchanges, but never two stations of the same line: they must stay distinct stops.
  const parent = new Map([...linesAt.keys()].map((k) => [k, k]));
  const comp = new Map([...linesAt.keys()].map((k) => [k, [k]]));
  const find = (k: string): string => (parent.get(k) === k ? k : find(parent.get(k)!));
  const connectors: [string, string][] = [];
  const mode = new Map(net.lines.map((l) => [l.id, l.mode])), modesAt = (id: string) => new Set([...linesAt.get(id)!].map((l) => mode.get(l)!)), beside = new Map<string, Set<string>>();
  for (const s of services) s.stations.forEach((x, i) => { const v = beside.get(x) ?? new Set<string>(); for (const o of [s.stations[i - 1], s.stations[i + 1]]) if (o) v.add(o); beside.set(x, v); });
  /** A railway terminus and the metro station at its door are one place on every city's own diagram. */
  const terminus = (a: string, b: string) => { const m = modesAt(a); return m.size === 1 && m.has('commuter') && beside.get(a)!.size === 1 && modesAt(b).has('metro'); };
  const links = net.transfers.filter((t) => linesAt.has(t.from) && linesAt.has(t.to))
    .map((t) => ({ t, d: haversine(stations.get(t.from)!.coord, stations.get(t.to)!.coord) })).sort((x, y) => x.d - y.d);
  for (const { t, d } of links) {
    const a = find(t.from), b = find(t.to);
    if (a === b) continue;
    const la = new Set(comp.get(a)!.flatMap((s) => [...linesAt.get(s)!]));
    const clash = comp.get(b)!.some((s) => [...linesAt.get(s)!].some((l) => la.has(l)));
    if ((t.kind === 'street' && !(d < 350 && (terminus(t.from, t.to) || terminus(t.to, t.from)))) || d > 420 || clash) { connectors.push([t.from, t.to]); continue; }
    parent.set(b, a); comp.set(a, [...comp.get(a)!, ...comp.get(b)!]); comp.delete(b);
  }
  const P = projector(net.center);
  const nodes = new Map<string, GNode>(), nodeOf = new Map<string, string>();
  for (const [root, ss] of comp) {
    if (find(root) !== root) continue;
    ss.sort();
    const pts = ss.map((s) => P.to(stations.get(s)!.coord));
    nodes.set(ss[0], { id: ss[0], stations: ss, geo: [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length], adj: new Set() });
    for (const s of ss) nodeOf.set(s, ss[0]);
  }
  const edges = new Map<string, GEdge>();
  const shapeOf = new Map<string, XY[]>();
  const add = (a: string, b: string, l: string) => { const k = ek(a, b); const e = edges.get(k) ?? { a: a < b ? a : b, b: a < b ? b : a, lines: new Set<string>() }; e.lines.add(l); edges.set(k, e); };
  for (const s of services) {
    const seq = s.stations.filter((x) => nodeOf.has(x));
    for (let i = 1; i < seq.length; i++) {
      const [a, b] = [nodeOf.get(seq[i - 1])!, nodeOf.get(seq[i])!];
      if (a === b) continue;
      add(a, b, s.lineId);
      const sh = trackOf(geometry, s.lineId, seq[i - 1], seq[i]);
      if (sh && !shapeOf.has(ek(a, b))) shapeOf.set(ek(a, b), decodePolyline(sh).map(P.to) as XY[]);
    }
  }
  const via = resolveExpress(nodes, edges, shapeOf, mode);
  const through: DrawGraph['through'] = new Map();
  for (const s of services) {
    const seq = s.stations.filter((x) => nodeOf.has(x)).map((x) => nodeOf.get(x)!);
    const full: string[] = [];
    const push = (n: string) => { if (full.at(-1) !== n) full.push(n); };
    const expand = (a: string, b: string, depth = 0) => {
      const p = via.get(`${mode.get(s.lineId)}|${ek(a, b)}`);
      if (!p || depth > 12) { push(a); push(b); return; }
      const q = p[0] === a ? p : [...p].reverse();
      for (let i = 1; i < q.length; i++) expand(q[i - 1], q[i], depth + 1);
    };
    for (let i = 1; i < seq.length; i++) if (seq[i] !== seq[i - 1]) expand(seq[i - 1], seq[i]);
    const loop = full.length > 3 && full[0] === full.at(-1);
    for (let i = loop ? 0 : 1; i < full.length - 1; i++) {
      const a = i ? full[i - 1] : full.at(-2)!, b = full[i + 1], k = ek(a, b);
      const m = through.get(full[i]) ?? new Map<string, Set<string>>(); through.set(full[i], m);
      m.set(k, (m.get(k) ?? new Set()).add(s.lineId));
    }
  }
  for (const e of edges.values()) { nodes.get(e.a)!.adj.add(e.b); nodes.get(e.b)!.adj.add(e.a); }
  const cset = new Map(connectors.map(([a, b]) => [ek(nodeOf.get(a)!, nodeOf.get(b)!), [nodeOf.get(a)!, nodeOf.get(b)!] as [string, string]]));
  return { nodes, edges, connectors: [...cset.values()].filter(([a, b]) => a !== b && !edges.has(ek(a, b))), nodeOf, through };
}

/** Express services skip stations. Redraw each long hop along the local corridor it physically follows. */
function resolveExpress(nodes: Map<string, GNode>, edges: Map<string, GEdge>, shapeOf: Map<string, XY[]>, mode: Map<string, Mode>): Map<string, string[]> {
  const via = new Map<string, string[]>();
  const len = (k: string) => { const e = edges.get(k)!; const a = nodes.get(e.a)!.geo, b = nodes.get(e.b)!.geo; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  const adj = new Map<string, Set<string>>();
  for (const e of edges.values()) { adj.set(e.a, (adj.get(e.a) ?? new Set()).add(e.b)); adj.set(e.b, (adj.get(e.b) ?? new Set()).add(e.a)); }
  // A tunnel under a tram street does not share the tram's stops, so only trains of the same kind can lend their corridor.
  const kinds = new Map([...edges].map(([k, e]) => [k, new Set([...e.lines].map((l) => mode.get(l)!))])), kin = (m: Mode, k: string) => { const y = kinds.get(k)!; return y.has(m) || (m === 'light_rail' && (y.has('tram') || y.has('commuter'))) || (y.has('light_rail') && (m === 'tram' || m === 'commuter')); };
  const order = [...edges.keys()].map((k) => [k, len(k)] as const).sort((x, y) => x[1] - y[1]);
  for (const [k, d] of order) for (const m of kinds.get(k)!) {
    const e = edges.get(k)!, own = [...e.lines].filter((l) => mode.get(l) === m);
    const A = nodes.get(e.a)!.geo, B = nodes.get(e.b)!.geo, shape = shapeOf.get(k) ?? [A, B];
    let trackLen = 0; for (let i = 1; i < shape.length; i++) trackLen += Math.hypot(shape[i][0] - shape[i - 1][0], shape[i][1] - shape[i - 1][1]);
    trackLen = Math.max(trackLen, d);
    const near = (n: string) => { const p = nodes.get(n)!.geo; for (let i = 1; i < shape.length; i++) { const [q] = closest(p, shape[i - 1], shape[i]); if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 190) return true; } return false; };
    // Dijkstra over shorter edges whose stations lie on this track.
    const dist = new Map([[e.a, 0]]), prev = new Map<string, string>(), open = new Set([e.a]);
    while (open.size) {
      let u = '', best = Infinity;
      for (const x of open) if (dist.get(x)! < best) { best = dist.get(x)!; u = x; }
      open.delete(u);
      if (u === e.b || best > trackLen * 1.25 + 150) break;
      for (const v of adj.get(u) ?? []) {
        const kk = ek(u, v);
        if (kk === k || !edges.has(kk) || !kin(m, kk) || (v !== e.b && !near(v))) continue;
        const l = len(kk);
        if (l >= d) continue;
        if (best + l < (dist.get(v) ?? Infinity)) { dist.set(v, best + l); prev.set(v, u); open.add(v); }
      }
    }
    const total = dist.get(e.b);
    if (total === undefined || total > trackLen * 1.2 + 120) continue;
    const path = [e.b];
    let cur = e.b;
    while (cur !== e.a) { path.push(prev.get(cur)!); const p = prev.get(cur)!; for (const l of own) edges.get(ek(cur, p))!.lines.add(l); cur = p; }
    via.set(`${m}|${k}`, path); for (const l of own) e.lines.delete(l);
    if (!e.lines.size) { edges.delete(k); adj.get(e.a)!.delete(e.b); adj.get(e.b)!.delete(e.a); }
  }
  return via;
}

/** Junctions are kept; everything between two junctions becomes one chain. Rings get artificial junctions. */
export function chains(g: DrawGraph): Chain[] {
  const lineKey = (a: string, b: string) => [...g.edges.get(ek(a, b))!.lines].sort().join(',');
  const joint = new Set<string>();
  for (const n of g.nodes.values()) {
    const nb = [...n.adj];
    if (nb.length !== 2 || lineKey(n.id, nb[0]) !== lineKey(n.id, nb[1])) joint.add(n.id);
  }
  const out: Chain[] = [], seen = new Set<string>();
  const walk = (a: string, first: string): Chain => {
    const mids: string[] = []; let p = a, c = first;
    seen.add(ek(p, c));
    while (!joint.has(c)) { mids.push(c); const n: string = [...g.nodes.get(c)!.adj].find((x) => x !== p)!; p = c; c = n; seen.add(ek(p, c)); if (c === a && !joint.has(c)) break; }
    return { a, b: c, mids, lines: [...g.edges.get(ek(a, first))!.lines] };
  };
  // Pure rings: no junction at all. Seed one at the station furthest from the ring's centre.
  const reach = new Set<string>();
  const flood = (s: string) => { const q = [s]; while (q.length) { const x = q.pop()!; if (reach.has(x)) continue; reach.add(x); q.push(...g.nodes.get(x)!.adj); } };
  joint.forEach(flood);
  for (const n of g.nodes.values()) if (!reach.has(n.id)) { joint.add(n.id); flood(n.id); }
  for (const j of [...joint]) for (const nb of g.nodes.get(j)!.adj) if (!seen.has(ek(j, nb))) out.push(walk(j, nb));
  // Split chains that start and end at the same node, and parallel chains, so that each has a distinct shape.
  const res: Chain[] = [], pair = new Map<string, number>();
  const split = (c: Chain, parts: number) => {
    const all = [c.a, ...c.mids, c.b];
    let last = 0;
    for (let p = 1; p <= parts; p++) { const at = p === parts ? all.length - 1 : Math.round((p * (all.length - 1)) / parts); if (at <= last) continue; res.push({ a: all[last], b: all[at], mids: all.slice(last + 1, at), lines: c.lines }); last = at; }
  };
  for (const c of out) {
    const k = ek(c.a, c.b), n = pair.get(k) ?? 0; pair.set(k, n + 1);
    if (c.a === c.b) split(c, Math.min(4, c.mids.length + 1));
    else if (c.mids.length >= 14) split(c, Math.ceil(c.mids.length / 12));
    else if (n > 0 && c.mids.length) split(c, 2);
    else res.push(c);
  }
  return res;
}
