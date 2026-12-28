/** Network checks shared by the editor, the publish endpoint and the CI data gate. */
import { fold } from './text.ts';
import { haversine } from './geo.ts';
import { Router } from './routing.ts';
import { Bundle, type LayoutDoc, type NetworkDoc } from './schema.ts';

export type Severity = 'error' | 'warning' | 'info';
export interface Issue { code: string; severity: Severity; message: string; ref?: { type: 'station' | 'line' | 'service' | 'transfer' | 'segment' | 'node' | 'network'; id: string } }
export interface Report { ok: boolean; errors: number; warnings: number; issues: Issue[] }

const nm = (net: NetworkDoc, id: string) => net.stations.find((s) => s.id === id)?.names.local ?? id;

export function parseBundle(raw: unknown): { bundle?: Bundle; issues: Issue[] } {
  const r = Bundle.safeParse(raw);
  if (r.success) return { bundle: r.data, issues: [] };
  return { issues: r.error.issues.slice(0, 50).map((i) => ({ code: 'schema', severity: 'error', message: `${i.path.join('.') || 'file'}: ${i.message}` })) };
}

export function validate(net: NetworkDoc, layout?: LayoutDoc | null): Report {
  const out: Issue[] = [];
  const add = (severity: Severity, code: string, message: string, ref?: Issue['ref']) => out.push({ severity, code, message, ref });
  const dup = (what: 'station' | 'line' | 'service', ids: string[]) => { const s = new Set<string>(); for (const i of ids) { if (s.has(i)) add('error', 'duplicate-id', `Two ${what}s use the identifier "${i}".`, { type: what, id: i }); s.add(i); } };
  dup('station', net.stations.map((s) => s.id)); dup('line', net.lines.map((l) => l.id)); dup('service', net.services.map((s) => s.id));
  const st = new Map(net.stations.map((s) => [s.id, s])), ln = new Map(net.lines.map((l) => [l.id, l]));
  if (!net.services.some((s) => s.stations.length > 1)) add('error', 'empty', 'Nobody can ride here yet. Add a line and connect at least two stations.', { type: 'network', id: net.id });

  const pairs = new Set<string>(), called = new Set<string>(), openCalled = new Set<string>();
  for (const s of net.services) {
    const l = ln.get(s.lineId), ref = { type: 'service' as const, id: s.id };
    if (!l) { add('error', 'missing-line', `Service ${s.id} belongs to line "${s.lineId}", which does not exist.`, ref); continue; }
    s.stations.forEach((id, i) => {
      if (!st.has(id)) add('error', 'missing-station', `Service ${s.id} on line ${l.ref} calls at "${id}", which does not exist.`, ref);
      called.add(id); if (l.status === 'open' && s.status === 'open') openCalled.add(id);
      if (i) {
        const p = s.stations[i - 1];
        if (p === id) add('error', 'repeat-call', `Service ${s.id} on line ${l.ref} calls at ${nm(net, id)} twice in a row.`, ref);
        pairs.add(`${l.id}|${p}|${id}`); pairs.add(`${l.id}|${id}|${p}`);
      }
    });
    const mids = s.stations.slice(0, -1);
    if (new Set(mids).size !== mids.length) add('info', 'revisit', `Service ${s.id} on line ${l.ref} passes a station more than once. Fine for lollipop loops; check the order otherwise.`, ref);
  }
  for (const l of net.lines) {
    const own = net.services.filter((s) => s.lineId === l.id), ref = { type: 'line' as const, id: l.id };
    if (!own.length) { add('warning', 'line-without-service', `Line ${l.ref} has no services, so nobody can ride it.`, ref); continue; }
    if (own.length === 1 && own[0].stations[0] !== own[0].stations.at(-1)) add('warning', 'one-direction', `Line ${l.ref} only runs in one direction. Add the return service if trains run both ways.`, ref);
    // One line in several pieces usually means a missing station or connection.
    const p = new Map<string, string>(), find = (k: string): string => (p.get(k) === k ? k : find(p.get(k)!));
    for (const s of own) for (const id of s.stations) if (!p.has(id)) p.set(id, id);
    for (const s of own) for (let i = 1; i < s.stations.length; i++) p.set(find(s.stations[i]), find(s.stations[i - 1]));
    const parts = new Set([...p.keys()].map(find)).size;
    if (parts > 1) add('warning', 'disconnected-line', `Line ${l.ref} is in ${parts} separate pieces.`, ref);
  }
  for (const s of net.stations) {
    const ref = { type: 'station' as const, id: s.id };
    if (!s.names.local.trim()) add('error', 'no-name', `Station ${s.id} has no name.`, ref);
    if (s.coord[0] === 0 && s.coord[1] === 0) add('error', 'no-coordinates', `${s.names.local || s.id} has no coordinates.`, ref);
    else if (haversine(s.coord, net.center) > 250_000) add('warning', 'far-away', `${s.names.local} is more than 250 km from the network centre. Check the coordinates.`, ref);
    if (s.status === 'open' && !called.has(s.id)) add('warning', 'unserved-station', `${s.names.local} is marked open, but no line calls there.`, ref);
    if (s.status !== 'open' && openCalled.has(s.id)) add('info', 'unopened-call', `${s.names.local} is ${s.status === 'closed' ? 'closed' : 'not open yet'}. Trains pass it without stopping.`, ref);
  }
  const groups = new Map<string, typeof net.stations>(); for (const s of net.stations) if (s.group) groups.set(s.group, [...(groups.get(s.group) ?? []), s]);
  for (const g of groups.values()) { const far = g.find((s) => haversine(s.coord, g[0].coord) > 1500); if (far) add('warning', 'wide-group', `${g[0].names.local} and ${far.names.local} are treated as one place but lie more than 1.5 km apart.`, { type: 'station', id: far.id }); }
  // Two stations with one name on top of each other are nearly always the same station entered twice.
  const twin = new Map<string, typeof net.stations>(); for (const s of net.stations) { const k = fold(s.names.local); if (k) twin.set(k, [...(twin.get(k) ?? []), s]); }
  const lines = new Map<string, Set<string>>(); for (const s of net.services) for (const x of s.stations) lines.set(x, (lines.get(x) ?? new Set()).add(s.lineId));
  for (const g of twin.values()) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) if ((!g[i].group || g[i].group !== g[j].group) && haversine(g[i].coord, g[j].coord) < 60 && [...(lines.get(g[i].id) ?? [])].some((l) => lines.get(g[j].id)?.has(l))) add('warning', 'duplicate-station', `${g[i].names.local} seems to be in the network twice. Merge the two, or group them.`, { type: 'station', id: g[j].id });
  const guess = net.stations.filter((s) => s.coordBasis === 'estimated');
  if (guess.length) add('warning', 'estimated-position', `${guess.length} station(s) have an estimated position, for example ${guess[0].names.local}. Set their coordinates.`, { type: 'station', id: guess[0].id });
  const segs = new Set<string>();
  for (const s of net.segments) {
    const k = `${s.lineId}|${s.from}|${s.to}`, ref = { type: 'segment' as const, id: k };
    if (segs.has(k)) add('error', 'duplicate-segment', `The running time ${nm(net, s.from)} to ${nm(net, s.to)} is listed twice.`, ref);
    segs.add(k);
    if (!pairs.has(k)) add('warning', 'orphan-segment', `A running time is set for ${nm(net, s.from)} to ${nm(net, s.to)}, but no service runs there.`, ref);
    const a = st.get(s.from), b = st.get(s.to);
    if (a && b) { const v = haversine(a.coord, b.coord) / s.seconds; if (v > 70) add('warning', 'too-fast', `${a.names.local} to ${b.names.local} would need ${Math.round(v * 3.6)} km/h.`, ref); }
    if (s.basis === 'published' && !s.source) add('warning', 'uncited-time', `The published time ${nm(net, s.from)} to ${nm(net, s.to)} has no source.`, ref);
  }
  let noTime = 0;
  for (const s of net.services) for (let i = 1; i < s.stations.length; i++) if (!segs.has(`${s.lineId}|${s.stations[i - 1]}|${s.stations[i]}`) && !segs.has(`${s.lineId}|${s.stations[i]}|${s.stations[i - 1]}`)) noTime++;
  if (noTime) add('info', 'missing-time', `${noTime} hop(s) have no running time. The planner estimates them from distance.`, { type: 'network', id: net.id });

  const tr = new Set<string>();
  for (const t of net.transfers) {
    const k = t.from < t.to ? `${t.from}|${t.to}` : `${t.to}|${t.from}`, ref = { type: 'transfer' as const, id: k };
    if (t.from === t.to) add('error', 'self-transfer', `${nm(net, t.from)} has a transfer to itself.`, ref);
    for (const e of [t.from, t.to]) if (!st.has(e)) add('error', 'missing-station', `A transfer points to "${e}", which does not exist.`, ref);
    if (tr.has(k)) add('error', 'duplicate-transfer', `The transfer ${nm(net, t.from)} to ${nm(net, t.to)} is listed twice.`, ref);
    tr.add(k);
    const a = st.get(t.from), b = st.get(t.to);
    if (a && b) { const d = haversine(a.coord, b.coord); if (d > 1500) add('warning', 'long-transfer', `The transfer ${a.names.local} to ${b.names.local} is ${Math.round(d)} m long.`, ref); else if (d / Math.max(1, t.seconds) > 2.5) add('warning', 'inconsistent-transfer', `The transfer ${a.names.local} to ${b.names.local} covers ${Math.round(d)} m in ${t.seconds} s.`, ref); }
  }
  if (net.transfers.some((t) => t.basis === 'published' && !t.source)) add('warning', 'uncited-time', 'Some published transfer times have no source.', { type: 'network', id: net.id });

  if (!out.some((i) => i.severity === 'error')) {
    const r = new Router(net), open = net.stations.filter((s) => s.status === 'open' && openCalled.has(s.id));
    let rest = new Set(open.map((s) => s.id)); const comps: string[][] = [];
    while (rest.size) { const seed = rest.values().next().value!, got = [...r.reachable(seed)].filter((x) => rest.has(x)); comps.push(got.length ? got : [seed]); rest = new Set([...rest].filter((x) => !got.includes(x) && x !== seed)); }
    if (comps.length > 1) { comps.sort((a, b) => b.length - a.length); for (const c of comps.slice(1, 6)) add('warning', 'disconnected', `${c.length} station(s) around ${nm(net, c[0])} cannot be reached from the rest of the network.`, { type: 'station', id: c[0] }); }
    // Routing smoke test between far-apart stations of the main component.
    const m = comps[0] ?? [];
    if (m.length > 1) for (const [a, b] of [[m[0], m.at(-1)!], [m[m.length >> 1], m[0]]]) if (a !== b && r.plan(a, b).error) add('warning', 'routing-failure', `No route from ${nm(net, a)} to ${nm(net, b)}. A one-way service may lack its return direction.`, { type: 'station', id: a });
  }
  if (layout) {
    const on = new Set(layout.nodes.flatMap((n) => n.stations)), nodes = new Set(layout.nodes.map((n) => n.id));
    const lost = [...openCalled].filter((s) => st.has(s) && !on.has(s));
    if (lost.length) add('error', 'not-on-map', `${lost.length} served station(s) are missing from the diagram, for example ${nm(net, lost[0])}.`, { type: 'station', id: lost[0] });
    for (const n of layout.nodes) for (const s of n.stations) if (!st.has(s)) add('error', 'missing-station', `The diagram shows "${s}", which does not exist.`, { type: 'node', id: n.id });
    for (const e of layout.edges) { if (!nodes.has(e.a) || !nodes.has(e.b)) add('error', 'broken-edge', 'A diagram connection points to a missing symbol.', { type: 'node', id: nodes.has(e.a) ? e.b : e.a }); for (const l of e.lines) if (!ln.has(l)) add('error', 'missing-line', `The diagram draws line "${l}", which does not exist.`, { type: 'node', id: e.a }); }
  }
  const rank = { error: 0, warning: 1, info: 2 };
  out.sort((a, b) => rank[a.severity] - rank[b.severity]);
  const errors = out.filter((i) => i.severity === 'error').length, warnings = out.filter((i) => i.severity === 'warning').length;
  return { ok: errors === 0, errors, warnings, issues: out };
}
