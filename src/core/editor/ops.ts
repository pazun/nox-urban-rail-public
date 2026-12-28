/**
 * Every change the editor can make, as pure functions from one bundle to the next. Undo keeps the old bundle, so
 * nothing here may mutate its input. Layout and services stay in step: see `sync`.
 */
import { haversine, projector } from '../geo.ts';
import { UNIT } from '../layout/index.ts';
import { estimateWalkSec } from '../estimate.ts';
import type { Basis, Bundle, LayoutDoc, LayoutEdge, LayoutLabel, LayoutNode, Line, LonLat, Names, NetworkDoc, Service, Station, Transfer, XY } from '../schema.ts';

export const GRID = UNIT / 4;
export const snap = (v: number, g = GRID) => Math.round(v / g) * g;
const r1 = (v: number) => Math.round(v * 10) / 10;
const withNet = (b: Bundle, n: Partial<NetworkDoc>): Bundle => ({ ...b, network: { ...b.network, ...n } });
const withLayout = (b: Bundle, l: Partial<LayoutDoc>): Bundle => ({ ...b, layout: { ...b.layout, origin: 'refined', ...l } });
export function freshId(prefix: string, used: Iterable<string>): string { const s = new Set(used); for (let i = 1; ; i++) if (!s.has(`${prefix}${i}`)) return `${prefix}${i}`; }

export function emptyBundle(o: { id: string; city: Names; country: string; center: LonLat; names?: Names }): Bundle {
  return {
    network: { schemaVersion: 2, id: o.id, city: o.city, country: o.country.toUpperCase(), names: o.names ?? o.city, aliases: [], center: o.center, operators: [], lines: [], stations: [], services: [], segments: [], transfers: [], sources: [{ id: 'manual', title: 'Entered in the Nox Urban Rail editor', license: 'ODbL-1.0', retrieved: new Date().toISOString().slice(0, 10) }], coverage: { status: 'partial', checks: [], gaps: ['Entered by hand and not yet checked against an independent list.'] } },
    geometry: { schemaVersion: 2, networkId: o.id, shapes: {} }, layout: { schemaVersion: 2, networkId: o.id, origin: 'refined', nodes: [], edges: [], labels: {} },
  };
}

// ---------- diagram geometry ----------
/** One 45 degree bend between two points. `flip` puts the diagonal at the other end. */
export function octiBend(p: XY, q: XY, flip = false): XY[] {
  const dx = q[0] - p[0], dy = q[1] - p[1], ax = Math.abs(dx), ay = Math.abs(dy);
  if (ax < 0.6 || ay < 0.6 || Math.abs(ax - ay) < 0.6) return [];
  const m = Math.min(ax, ay), sx = Math.sign(dx), sy = Math.sign(dy);
  const diagLast: XY = [q[0] - sx * m, q[1] - sy * m], diagFirst: XY = [p[0] + sx * m, p[1] + sy * m];
  const b = flip ? diagFirst : diagLast;
  return [[r1(b[0]), r1(b[1])]];
}
/** Pick the bend that continues neighbouring lines with the least turning. */
function autoPoints(layout: LayoutDoc, e: LayoutEdge, pos: Map<string, XY>): XY[] {
  const p = pos.get(e.a)!, q = pos.get(e.b)!, one = octiBend(p, q), two = octiBend(p, q, true);
  if (!one.length) return [];
  const turn = (at: string, from: XY, to: XY) => {
    let best = 0.4; const out = Math.atan2(to[1] - from[1], to[0] - from[0]);
    for (const o of layout.edges) {
      if (o === e || (o.a !== at && o.b !== at) || !o.lines.some((l) => e.lines.includes(l))) continue;
      const far = o.a === at ? o.points[0] ?? pos.get(o.b) : o.points.at(-1) ?? pos.get(o.a); if (!far) continue;
      let d = Math.abs(Math.atan2(from[1] - far[1], from[0] - far[0]) - out) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d; best = Math.min(best, d - 3);
    }
    return best;
  };
  const cost = (b: XY) => turn(e.a, p, b) + turn(e.b, q, b);
  return cost(one[0]) <= cost(two[0]) ? one : two;
}
const positions = (l: LayoutDoc) => new Map(l.nodes.map((n) => [n.id, [n.x, n.y] as XY]));
export const nodeOf = (l: LayoutDoc, station: string) => l.nodes.find((n) => n.stations.includes(station));

/** Map between ground and diagram, fitted to the stations that are on both. */
export function fitter(b: Bundle): { toXY(c: LonLat): XY; toGeo(p: XY): LonLat } {
  const pr = projector(b.network.center), st = new Map(b.network.stations.map((s) => [s.id, s.coord])), P: [XY, XY][] = b.layout.nodes.flatMap((n) => { const c = st.get(n.stations[0]); return c ? [[pr.to(c), [n.x, n.y]] as [XY, XY]] : []; });
  let k = UNIT / 800, ox = 0, oy = 0;
  if (P.length) {
    const m = (f: (p: [XY, XY]) => number) => P.reduce((s, p) => s + f(p), 0) / P.length, gx = m((p) => p[0][0]), gy = m((p) => p[0][1]), lx = m((p) => p[1][0]), ly = m((p) => p[1][1]);
    if (P.length > 2) { const num = P.reduce((s, [g, l]) => s + (g[0] - gx) * (l[0] - lx) + (g[1] - gy) * (l[1] - ly), 0), den = P.reduce((s, [g]) => s + (g[0] - gx) ** 2 + (g[1] - gy) ** 2, 0); if (den > 0 && num > 0) k = num / den; }
    ox = lx - gx * k; oy = ly - gy * k;
  }
  return { toXY: (c) => { const g = pr.to(c); return [r1(g[0] * k + ox), r1(g[1] * k + oy)]; }, toGeo: (p) => { const g = pr.from([(p[0] - ox) / k, (p[1] - oy) / k]); return [+g[0].toFixed(6), +g[1].toFixed(6)]; } };
}

const hopKey = (line: string, a: string, b: string) => (a < b ? `${line}|${a}|${b}` : `${line}|${b}|${a}`);
function hops(net: NetworkDoc) { const m = new Map<string, [string, string, string]>(); for (const s of net.services) for (let i = 1; i < s.stations.length; i++) { const a = s.stations[i - 1], b = s.stations[i]; if (a !== b) m.set(hopKey(s.lineId, a, b), [s.lineId, a, b]); } return m; }
/**
 * Bring the diagram in line with the services after a change. Hops that were already there keep their drawn path, even
 * when an express passes other symbols on the way. New hops get their own connection. Unused connections disappear.
 */
export function sync(prev: Bundle, next: Bundle, redraw?: Set<string>): Bundle {
  const fit = fitter(prev.layout.nodes.length ? prev : next), have = new Set(next.network.stations.map((s) => s.id));
  let nodes: LayoutNode[] = next.layout.nodes.map((n) => (n.stations.every((s) => have.has(s)) ? n : { ...n, stations: n.stations.filter((s) => have.has(s)) })).filter((n) => n.stations.length);
  const placed = new Set(nodes.flatMap((n) => n.stations)), ids = new Set(nodes.map((n) => n.id));
  for (const s of next.network.stations) if (!placed.has(s.id)) { let id = s.id; while (ids.has(id)) id += '~'; ids.add(id); const [x, y] = fit.toXY(s.coord); nodes = [...nodes, { id, stations: [s.id], x: snap(x), y: snap(y) }]; }
  const at = new Map(nodes.flatMap((n) => n.stations.map((s) => [s, n.id] as const))), pos = new Map(nodes.map((n) => [n.id, [n.x, n.y] as XY]));
  const edges = next.layout.edges.filter((e) => ids.has(e.a) && ids.has(e.b) && e.a !== e.b), old = hops(prev.network), used = new Map<LayoutEdge, Set<string>>(), fresh = new Map<string, LayoutEdge>();
  const adj = new Map<string, LayoutEdge[]>(); for (const e of edges) for (const n of [e.a, e.b]) adj.set(n, [...(adj.get(n) ?? []), e]);
  const mark = (e: LayoutEdge, l: string) => used.set(e, (used.get(e) ?? new Set()).add(l));
  const path = (a: string, b: string, l: string): LayoutEdge[] | null => {
    const prevE = new Map<string, LayoutEdge | null>([[a, null]]), q: [number, string][] = [[0, a]], done = new Set<string>(), cost = new Map([[a, 0]]);
    while (q.length) {
      q.sort((x, y) => x[0] - y[0]); const [d, n] = q.shift()!; if (done.has(n)) continue; done.add(n); if (n === b) break;
      for (const e of adj.get(n) ?? []) if (e.lines.includes(l)) { const o = e.a === n ? e.b : e.a, p = pos.get(n)!, r = pos.get(o)!, c = d + Math.hypot(p[0] - r[0], p[1] - r[1]); if (c < (cost.get(o) ?? Infinity)) { cost.set(o, c); prevE.set(o, e); q.push([c, o]); } }
    }
    if (!prevE.has(b)) return null;
    const out: LayoutEdge[] = []; for (let n = b; n !== a;) { const e = prevE.get(n)!; out.push(e); n = e.a === n ? e.b : e.a; } return out;
  };
  for (const [k, [l, s, t]] of hops(next.network)) {
    const a = at.get(s), b = at.get(t); if (!a || !b || a === b) continue;
    const direct = (adj.get(a) ?? []).find((e) => e.a === b || e.b === b);
    if (direct?.lines.includes(l)) { mark(direct, l); continue; }
    const p = old.has(k) && !redraw?.has(a) && !redraw?.has(b) ? path(a, b, l) : null;
    if (p) { p.forEach((e) => mark(e, l)); continue; }
    if (direct) { mark(direct, l); continue; }
    const ek = a < b ? `${a}>${b}` : `${b}>${a}`, e = fresh.get(ek) ?? { a, b, lines: [], points: [] }; fresh.set(ek, e); mark(e, l);
  }
  const same = (e: LayoutEdge, s: Set<string>) => s.size === e.lines.length && e.lines.every((l) => s.has(l));
  let out: LayoutEdge[] = [...edges, ...fresh.values()].flatMap((e) => { const s = used.get(e); return !s ? [] : same(e, s) ? [e] : [{ ...e, lines: [...s].sort() }]; });
  const news = new Set([...fresh.values()].map((e) => `${e.a}>${e.b}`)), draft = { ...next.layout, nodes, edges: out };
  out = out.map((e) => (news.has(`${e.a}>${e.b}`) ? { ...e, points: autoPoints(draft, e, pos) } : e));
  const labels = Object.fromEntries(Object.entries(next.layout.labels).filter(([k]) => ids.has(k)));
  return withLayout(next, { nodes, edges: out, labels });
}

// ---------- stations ----------
export function addStation(b: Bundle, o: { coord?: LonLat; xy?: XY; name: string; id?: string }): { bundle: Bundle; id: string } {
  const id = o.id ?? freshId('st-', b.network.stations.map((s) => s.id)), f = fitter(b), coord = o.coord ?? f.toGeo(o.xy ?? [0, 0]), xy = o.xy ?? f.toXY(coord);
  const s: Station = { id, names: { local: o.name }, altNames: [], coord, status: 'open', wheelchair: 'unknown', entrances: [], platforms: [], sourceIds: ['manual'], ...(!o.coord && { coordBasis: 'estimated' as const }) };
  const n = withNet(b, { stations: [...b.network.stations, s] });
  return { id, bundle: withLayout(n, { nodes: [...n.layout.nodes, { id, stations: [id], x: snap(xy[0]), y: snap(xy[1]) }] }) };
}
export const updateStation = (b: Bundle, id: string, p: Partial<Station>): Bundle => {
  const n = withNet(b, { stations: b.network.stations.map((s) => (s.id === id ? { ...s, ...p, ...(p.coord && { coordBasis: undefined }) } : s)) });
  // Track drawn to the old position no longer fits, so those hops fall back to straight lines.
  return p.coord ? { ...n, geometry: { ...n.geometry, shapes: Object.fromEntries(Object.entries(n.geometry.shapes).filter(([k]) => !k.split('|').slice(1).includes(id))) } } : n;
};
const tidy = (services: Service[]) => services.map((s) => { const st = s.stations.filter((x, i) => i === 0 || x !== s.stations[i - 1]); return st.length === s.stations.length ? s : { ...s, stations: st }; }).filter((s) => s.stations.length > 1);
/** Running times must belong to hops that still exist. */
function pruneTimes(net: NetworkDoc): NetworkDoc { const h = hops(net), segments = net.segments.filter((s) => h.has(hopKey(s.lineId, s.from, s.to))); return segments.length === net.segments.length ? net : { ...net, segments }; }
export function removeStation(b: Bundle, id: string): Bundle {
  const n = b.network;
  return sync(b, { ...b, network: pruneTimes({ ...n, stations: n.stations.filter((s) => s.id !== id), services: tidy(n.services.map((s) => (s.stations.includes(id) ? { ...s, stations: s.stations.filter((x) => x !== id) } : s))), transfers: n.transfers.filter((t) => t.from !== id && t.to !== id) }), geometry: { ...b.geometry, shapes: Object.fromEntries(Object.entries(b.geometry.shapes).filter(([k]) => !k.split('|').slice(1).includes(id))) } });
}

// ---------- lines and services ----------
export function addLine(b: Bundle, l: Partial<Line> & { ref: string; color: string }): { bundle: Bundle; id: string } {
  const slug = l.ref.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'line', ids = b.network.lines.map((x) => x.id), id = l.id ?? (ids.includes(slug) ? freshId(`${slug}-`, ids) : slug);
  return { id, bundle: withNet(b, { lines: [...b.network.lines, { names: { local: l.ref }, mode: 'metro', status: 'open', style: 'solid', sourceIds: ['manual'], ...l, id }] }) };
}
export const updateLine = (b: Bundle, id: string, p: Partial<Line>): Bundle => withNet(b, { lines: b.network.lines.map((l) => (l.id === id ? { ...l, ...p } : l)) });
export function removeLine(b: Bundle, id: string): Bundle {
  const n = b.network;
  return sync(b, { ...b, network: { ...n, lines: n.lines.filter((l) => l.id !== id), services: n.services.filter((s) => s.lineId !== id), segments: n.segments.filter((s) => s.lineId !== id) }, geometry: { ...b.geometry, shapes: Object.fromEntries(Object.entries(b.geometry.shapes).filter(([k]) => k.split('|')[0] !== id)) } });
}
const setServices = (b: Bundle, services: Service[]) => sync(b, { ...b, network: pruneTimes({ ...b.network, services: tidy(services) }) });
export const updateService = (b: Bundle, id: string, p: Partial<Service>): Bundle => setServices(b, b.network.services.map((s) => (s.id === id ? { ...s, ...p } : s)));
export const removeService = (b: Bundle, id: string): Bundle => setServices(b, b.network.services.filter((s) => s.id !== id));
export function addService(b: Bundle, lineId: string, stations: string[]): Bundle { return setServices(b, [...b.network.services, { id: freshId(`${lineId}:`, b.network.services.map((s) => s.id)), lineId, stations, status: 'open', sourceIds: ['manual'] }]); }
/** Add the opposite direction of a service unless it is already there. */
export function addReturn(b: Bundle, id: string): Bundle {
  const s = b.network.services.find((x) => x.id === id); if (!s) return b;
  const rev = [...s.stations].reverse(), k = rev.join('>');
  return b.network.services.some((x) => x.lineId === s.lineId && x.stations.join('>') === k) ? b : addService(b, s.lineId, rev);
}
export type ConnectResult = { bundle: Bundle; how: 'exists' | 'started' | 'extended' | 'joined' | 'closed' | 'branch' };
/** Join two stations with a line: start it, extend it, close a loop, join two pieces, or add a branch. */
export function connect(b: Bundle, lineId: string, a: string, z: string): ConnectResult {
  const own = b.network.services.filter((s) => s.lineId === lineId), rest = b.network.services.filter((s) => s.lineId !== lineId);
  if (a === z || own.some((s) => s.stations.some((x, i) => i > 0 && ((x === z && s.stations[i - 1] === a) || (x === a && s.stations[i - 1] === z))))) return { bundle: b, how: 'exists' };
  if (!own.length) return { bundle: addReturn(addService(b, lineId, [a, z]), `${lineId}:1`), how: 'started' };
  const open = own.filter((s) => s.stations[0] !== s.stations.at(-1)), ends = (s: Service, x: string) => s.stations[0] === x || s.stations.at(-1) === x;
  if (open.some((s) => ends(s, a) && ends(s, z))) return { how: 'closed', bundle: setServices(b, [...rest, ...own.map((s) => (s.stations[0] !== s.stations.at(-1) && ends(s, a) && ends(s, z) ? { ...s, stations: [...s.stations, s.stations[0]] } : s))]) };
  const A = open.filter((s) => ends(s, a)), Z = open.filter((s) => ends(s, z));
  if (A.length && Z.length) {
    // Join the pieces in both directions: every train that ends at one side continues along the other.
    const into = (s: Service, x: string) => (s.stations.at(-1) === x ? s.stations : [...s.stations].reverse()), p = into(A[0], a), q = [...into(Z[0], z)].reverse(), all = [...p, ...q], drop = new Set([...A, ...Z].map((s) => s.id));
    const next = setServices(b, [...rest, ...own.filter((s) => !drop.has(s.id)), { ...A[0], stations: all }]);
    return { bundle: addReturn(next, A[0].id), how: 'joined' };
  }
  const [grow, end, add] = A.length ? [A, a, z] : Z.length ? [Z, z, a] : [[], a, z];
  if (grow.length && !grow.some((s) => s.stations.includes(add))) return { how: 'extended', bundle: setServices(b, [...rest, ...own.map((s) => (!grow.includes(s) ? s : s.stations.at(-1) === end ? { ...s, stations: [...s.stations, add] } : { ...s, stations: [add, ...s.stations] }))]) };
  const n = addService(b, lineId, [a, z]);
  return { bundle: addReturn(n, n.network.services.at(-1)!.id), how: 'branch' };
}
/** Let a branch service run on along the trunk to one of the line's ends, in both directions. */
export function runThrough(b: Bundle, id: string, terminus: string): Bundle {
  const s = b.network.services.find((x) => x.id === id); if (!s) return b;
  for (const flip of [false, true]) {
    const own = flip ? [...s.stations].reverse() : s.stations, at = own[0];
    for (const t of b.network.services) {
      if (t.lineId !== s.lineId || t.id === s.id) continue;
      for (const st of [t.stations, [...t.stations].reverse()]) {
        const i = st.indexOf(terminus), j = st.indexOf(at); if (i !== 0 || j <= 0 || st.slice(0, j).some((x) => own.includes(x))) continue;
        const full = [...st.slice(0, j), ...own], k = [...s.stations].reverse().join('>');
        const next = setServices(b, b.network.services.map((x) => (x.id === s.id ? { ...x, stations: full } : x.lineId === s.lineId && x.stations.join('>') === k ? { ...x, stations: [...full].reverse() } : x)));
        return addReturn(next, s.id);
      }
    }
  }
  return b;
}
/** Put a station between two neighbours on the given lines. Known running times for the split hop are dropped, not guessed. */
export function insertStation(b: Bundle, lines: string[], a: string, z: string, id: string): Bundle {
  return setServices(b, b.network.services.map((s) => { if (!lines.includes(s.lineId)) return s; const out: string[] = []; s.stations.forEach((x, i) => { const p = s.stations[i - 1]; if (i && ((p === a && x === z) || (p === z && x === a))) out.push(id); out.push(x); }); return out.length === s.stations.length ? s : { ...s, stations: out }; }));
}
export const removeFromLine = (b: Bundle, lineId: string, id: string): Bundle => setServices(b, b.network.services.map((s) => (s.lineId === lineId ? { ...s, stations: s.stations.filter((x) => x !== id) } : s)));
export function setTime(b: Bundle, lineId: string, from: string, to: string, v: { seconds: number; basis: Basis; source?: string } | null, both = true): Bundle {
  const hit = (s: { lineId: string; from: string; to: string }) => s.lineId === lineId && ((s.from === from && s.to === to) || (both && s.from === to && s.to === from)), old = b.network.segments.filter(hit), keep = b.network.segments.filter((s) => !hit(s));
  if (!v) return withNet(b, { segments: keep });
  const st = new Map(b.network.stations.map((s) => [s.id, s.coord])), meters = old.find((s) => s.meters)?.meters ?? Math.round(haversine(st.get(from)!, st.get(to)!)), one = (f: string, t: string) => ({ lineId, from: f, to: t, meters, ...v });
  return withNet(b, { segments: [...keep, one(from, to), ...(both ? [one(to, from)] : [])] });
}

// ---------- transfers and interchange symbols ----------
const same = (t: Transfer, a: string, z: string) => (t.from === a && t.to === z) || (t.from === z && t.to === a);
export function addTransfer(b: Bundle, a: string, z: string, p: Partial<Transfer> = {}): Bundle {
  if (a === z || b.network.transfers.some((t) => same(t, a, z))) return b;
  const st = new Map(b.network.stations.map((s) => [s.id, s.coord])), m = Math.round(haversine(st.get(a)!, st.get(z)!)), street = m > 350;
  return withNet(b, { transfers: [...b.network.transfers, { from: a, to: z, seconds: estimateWalkSec(m, street), meters: m, basis: 'estimated', kind: street ? 'street' : 'in-station', evidence: 'manual', wheelchair: 'unknown', ...p }] });
}
export const updateTransfer = (b: Bundle, a: string, z: string, p: Partial<Transfer>): Bundle => withNet(b, { transfers: b.network.transfers.map((t) => (same(t, a, z) ? { ...t, ...p } : t)) });
export const removeTransfer = (b: Bundle, a: string, z: string): Bundle => withNet(b, { transfers: b.network.transfers.filter((t) => !same(t, a, z)) });
/** Draw several symbols as one interchange, and make sure riders can walk between its stations. */
export function mergeNodes(b: Bundle, ids: string[]): Bundle {
  const ns = b.layout.nodes.filter((n) => ids.includes(n.id)); if (ns.length < 2) return b;
  const keep = ns[0], stations = [...new Set(ns.flatMap((n) => n.stations))], x = snap(ns.reduce((s, n) => s + n.x, 0) / ns.length), y = snap(ns.reduce((s, n) => s + n.y, 0) / ns.length), gone = new Set(ns.slice(1).map((n) => n.id)), map = (i: string) => (gone.has(i) ? keep.id : i);
  const seen = new Map<string, LayoutEdge>();
  for (const e of b.layout.edges) { const a = map(e.a), z = map(e.b); if (a === z) continue; const k = a < z ? `${a}>${z}` : `${z}>${a}`, o = seen.get(k); seen.set(k, o ? { ...o, lines: [...new Set([...o.lines, ...e.lines])].sort() } : a === e.a && z === e.b ? e : { ...e, a, b: z }); }
  let n = withLayout(b, { nodes: b.layout.nodes.filter((q) => !gone.has(q.id)).map((q) => (q.id === keep.id ? { ...q, stations, x, y } : q)), edges: [...seen.values()] });
  for (let i = 1; i < stations.length; i++) if (!n.network.transfers.some((t) => stations.slice(0, i).some((s) => same(t, s, stations[i])))) n = addTransfer(n, stations[0], stations[i]);
  return reroute(n, new Set([keep.id]));
}
/** Draw each station of an interchange as its own symbol again. Transfers stay. */
export function splitNode(b: Bundle, id: string): Bundle {
  const n = b.layout.nodes.find((x) => x.id === id); if (!n || n.stations.length < 2) return b;
  const used = new Set(b.layout.nodes.map((x) => x.id)), parts = n.stations.map((s, i): LayoutNode => { let k = i ? s : id; while (i && used.has(k)) k += '~'; used.add(k); return { id: k, stations: [s], x: n.x + i * UNIT / 2, y: n.y + i * UNIT / 2 }; });
  const next = withLayout(b, { nodes: b.layout.nodes.flatMap((x) => (x.id === id ? parts : [x])), edges: b.layout.edges.filter((e) => e.a !== id && e.b !== id) });
  return sync(b, next, new Set(parts.map((p) => p.id)));
}

// ---------- moving things on the diagram ----------
/** Redraw the automatic bends next to the given symbols. */
export function reroute(b: Bundle, ids: Set<string>): Bundle {
  const pos = positions(b.layout);
  return withLayout(b, { edges: b.layout.edges.map((e) => (e.manual || e.curved || (!ids.has(e.a) && !ids.has(e.b)) ? e : { ...e, points: autoPoints(b.layout, e, pos) })) });
}
export function moveNodes(b: Bundle, ids: string[], dx: number, dy: number, pin = true): Bundle {
  if (!dx && !dy) return b;
  const s = new Set(ids);
  const n = withLayout(b, { nodes: b.layout.nodes.map((x) => (s.has(x.id) ? { ...x, x: r1(x.x + dx), y: r1(x.y + dy), ...(pin && { pinned: true }) } : x)), edges: b.layout.edges.map((e) => (s.has(e.a) && s.has(e.b) ? { ...e, points: e.points.map(([x, y]): XY => [r1(x + dx), r1(y + dy)]) } : e)) });
  const edge = new Set(ids), pos = positions(n.layout);
  return withLayout(n, { edges: n.layout.edges.map((e) => (edge.has(e.a) !== edge.has(e.b) && !e.manual && !e.curved ? { ...e, points: autoPoints(n.layout, e, pos) } : e)) });
}
export const pinNodes = (b: Bundle, ids: string[], pinned: boolean): Bundle => withLayout(b, { nodes: b.layout.nodes.map((n) => (ids.includes(n.id) ? { ...n, pinned: pinned || undefined } : n)) });
/** Space the chosen symbols evenly on a straight line between the two that are farthest apart. */
export function straighten(b: Bundle, ids: string[]): Bundle {
  const ns = b.layout.nodes.filter((n) => ids.includes(n.id)); if (ns.length < 3) return b;
  let A = ns[0], Z = ns[1], d = -1; for (const p of ns) for (const q of ns) { const k = Math.hypot(p.x - q.x, p.y - q.y); if (k > d) { d = k; A = p; Z = q; } }
  const t = (n: LayoutNode) => (n.x - A.x) * (Z.x - A.x) + (n.y - A.y) * (Z.y - A.y), order = [...ns].sort((p, q) => t(p) - t(q)), to = new Map(order.map((n, i) => [n.id, [r1(A.x + ((Z.x - A.x) * i) / (order.length - 1)), r1(A.y + ((Z.y - A.y) * i) / (order.length - 1))] as XY]));
  return reroute(withLayout(b, { nodes: b.layout.nodes.map((n) => { const p = to.get(n.id); return p ? { ...n, x: p[0], y: p[1], pinned: true } : n; }) }), new Set(ids));
}
/** Put the chosen symbols on one level ('y') or one upright ('x'): the one most of them are already closest to. */
export function alignNodes(b: Bundle, ids: string[], axis: 'x' | 'y'): Bundle {
  const ns = b.layout.nodes.filter((n) => ids.includes(n.id)); if (ns.length < 2) return b;
  const v = ns.map((n) => n[axis]).sort((p, q) => p - q), to = v[v.length >> 1];
  return reroute(withLayout(b, { nodes: b.layout.nodes.map((n) => (ids.includes(n.id) ? { ...n, [axis]: to, pinned: true } : n)) }), new Set(ids));
}
/** Say that stations are one place to a rider, such as a tram stop outside a metro station, without merging their symbols. */
export function groupStations(b: Bundle, ids: string[]): Bundle {
  const have = b.network.stations.filter((s) => ids.includes(s.id)), g = have.find((s) => s.group)?.group ?? freshId('g-', b.network.stations.flatMap((s) => s.group ?? [])), old = new Set(have.flatMap((s) => s.group ?? []));
  return have.length < 2 ? b : withNet(b, { stations: b.network.stations.map((s) => (ids.includes(s.id) || (s.group && old.has(s.group)) ? { ...s, group: g } : s)) });
}
/** Take one station out of its group. A group of one is no group. */
export function ungroupStation(b: Bundle, id: string): Bundle {
  const g = b.network.stations.find((s) => s.id === id)?.group; if (!g) return b;
  const rest = b.network.stations.filter((s) => s.group === g && s.id !== id), drop = new Set([id, ...(rest.length < 2 ? rest.map((s) => s.id) : [])]);
  return withNet(b, { stations: b.network.stations.map((s) => (drop.has(s.id) ? { ...s, group: undefined } : s)) });
}
export const edgeId = (e: Pick<LayoutEdge, 'a' | 'b'>) => `${e.a}>${e.b}`;
export const updateEdge = (b: Bundle, id: string, p: Partial<LayoutEdge>): Bundle => withLayout(b, { edges: b.layout.edges.map((e) => (edgeId(e) === id ? { ...e, ...p } : e)) });
export function autoEdge(b: Bundle, id: string, flip = false): Bundle {
  const e = b.layout.edges.find((x) => edgeId(x) === id); if (!e) return b;
  const pos = positions(b.layout), pts = octiBend(pos.get(e.a)!, pos.get(e.b)!, flip);
  return updateEdge(b, id, { points: flip ? pts : autoPoints(b.layout, e, pos), curved: undefined, manual: flip || undefined });
}
/** Add a bend where the track was clicked, in the right order along it. */
export function addBend(b: Bundle, id: string, p: XY): Bundle {
  const e = b.layout.edges.find((x) => edgeId(x) === id); if (!e) return b;
  const pos = positions(b.layout), all = [pos.get(e.a)!, ...e.points, pos.get(e.b)!]; let at = 0, best = Infinity;
  for (let i = 1; i < all.length; i++) { const [u, v] = [all[i - 1], all[i]], l = Math.hypot(v[0] - u[0], v[1] - u[1]), d = Math.hypot(p[0] - u[0], p[1] - u[1]) + Math.hypot(p[0] - v[0], p[1] - v[1]) - l; if (d < best) { best = d; at = i - 1; } }
  return updateEdge(b, id, { manual: true, points: [...e.points.slice(0, at), p, ...e.points.slice(at)] });
}
export const moveBend = (b: Bundle, id: string, i: number, p: XY): Bundle => { const e = b.layout.edges.find((x) => edgeId(x) === id); return e ? updateEdge(b, id, { manual: true, points: e.points.map((q, k) => (k === i ? p : q)) }) : b; };
export const removeBend = (b: Bundle, id: string, i: number): Bundle => { const e = b.layout.edges.find((x) => edgeId(x) === id); return e ? updateEdge(b, id, { manual: true, points: e.points.filter((_, k) => k !== i) }) : b; };
export function setLabel(b: Bundle, node: string, l: LayoutLabel | null): Bundle { const labels = { ...b.layout.labels }; if (l) labels[node] = { ...l, pinned: true }; else delete labels[node]; return withLayout(b, { labels }); }
/** Take a newly generated diagram, optionally keeping the symbols that were placed by hand. */
export function applyLayout(b: Bundle, l: LayoutDoc, keepPinned: boolean): Bundle {
  const pinned = b.layout.nodes.filter((n) => n.pinned);
  // Stations without a line are not part of a generated layout; keep them on the sheet.
  const on = new Set(l.nodes.flatMap((n) => n.stations)), loose = b.layout.nodes.filter((n) => n.stations.every((s) => !on.has(s)));
  let next: Bundle = { ...b, layout: { ...l, networkId: b.network.id, nodes: [...l.nodes, ...loose] } };
  if (!keepPinned || !pinned.length) return next;
  const by = new Map(pinned.flatMap((n) => n.stations.map((s) => [s, n] as const))), moved = new Set<string>();
  next = withLayout(next, { nodes: next.layout.nodes.map((n) => { const p = n.stations.map((s) => by.get(s)).find(Boolean); if (!p) return n; moved.add(n.id); return { ...n, x: p.x, y: p.y, pinned: true }; }), labels: b.layout.labels });
  return reroute(next, moved);
}

/** Take out one connection of a line. Services are cut there; a loop opens up instead of breaking in two. */
export function disconnect(b: Bundle, lineId: string, a: string, z: string): Bundle {
  const cut = (p: string, q: string) => (p === a && q === z) || (p === z && q === a), ids = new Set(b.network.services.map((s) => s.id));
  return setServices(b, b.network.services.flatMap((s) => {
    if (s.lineId !== lineId || !s.stations.some((x, i) => i > 0 && cut(s.stations[i - 1], x))) return [s];
    let st = s.stations; const loop = st[0] === st.at(-1);
    if (loop) { const i = st.findIndex((x, k) => k > 0 && cut(st[k - 1], x)), ring = st.slice(0, -1); st = [...ring.slice(i), ...ring.slice(0, i)]; }
    const parts: string[][] = [[st[0]]]; for (let i = 1; i < st.length; i++) { if (cut(st[i - 1], st[i])) parts.push([st[i]]); else parts.at(-1)!.push(st[i]); }
    return parts.filter((p) => p.length > 1).map((stations, i) => { const id = i ? freshId(`${lineId}:`, ids) : s.id; ids.add(id); return { ...s, id, stations }; });
  }));
}
/** The service that runs the same stops the other way. */
export const returnOf = (net: NetworkDoc, id: string): Service | undefined => { const s = net.services.find((x) => x.id === id), k = s && [...s.stations].reverse().join('>'); return net.services.find((x) => x.id !== id && x.lineId === s?.lineId && x.stations.join('>') === k); };
/** Change the stops of a service, and of its return when there is one. */
export function setStops(b: Bundle, id: string, stations: string[], both = true): Bundle {
  const back = both ? returnOf(b.network, id)?.id : undefined;
  return setServices(b, b.network.services.map((s) => (s.id === id ? { ...s, stations } : s.id === back ? { ...s, stations: [...stations].reverse() } : s)));
}
/** Remove several services at once. Missing ids are skipped, so a one-way service can be passed with an absent return. */
export const removeServices = (b: Bundle, ids: (string | undefined)[]): Bundle => setServices(b, b.network.services.filter((s) => !ids.includes(s.id)));
