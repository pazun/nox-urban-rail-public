import { describe, expect, it } from 'vitest';
import * as O from '../../src/core/editor/ops.ts';
import { diff } from '../../src/core/diff.ts';
import { buildScene, rideNodes, rideStrokes } from '../../src/core/layout/render.ts';
import { Router } from '../../src/core/routing.ts';
import { Bundle, type Bundle as B } from '../../src/core/schema.ts';
import { validate } from '../../src/core/validate.ts';
import { bundleOf, cross, ln, net, st } from './fixtures.ts';

const fresh = () => O.emptyBundle({ id: 'new-town', city: { local: 'New Town' }, country: 'xx', center: [10, 50] });
const freeze = <T,>(o: T): T => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
const runs = (b: B, l: string) => b.network.services.filter((s) => s.lineId === l).map((s) => s.stations.join(' ')).sort();
const edges = (b: B) => b.layout.edges.map((e) => `${[e.a, e.b].sort().join('-')}:${e.lines.join(',')}`).sort();
const clean = (b: B) => { expect(Bundle.safeParse(b).success).toBe(true); const r = validate(b.network, b.layout); expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]); return r; };
function town(names: string[], start = fresh()) { let b = start; const ids: string[] = []; names.forEach((n, i) => { const r = O.addStation(b, { name: n, xy: [i * 56, 0], coord: [10 + i / 100, 50] }); b = r.bundle; ids.push(r.id); }); return { b, ids }; }

describe('editor operations', () => {
  it('builds a working line from nothing', () => {
    const { b: b0, ids: [a, c, d] } = town(['A', 'B', 'C']); let b = b0; const l = O.addLine(b, { ref: 'M1', color: '#d6336c' }); b = l.bundle; expect(l.id).toBe('m1');
    const one = O.connect(b, l.id, a, c); expect(one.how).toBe('started'); const two = O.connect(one.bundle, l.id, c, d); expect(two.how).toBe('extended'); b = two.bundle;
    expect(runs(b, 'm1')).toEqual([`${a} ${c} ${d}`, `${d} ${c} ${a}`]); expect(edges(b)).toEqual([`${a}-${c}:m1`, `${c}-${d}:m1`]);
    expect(new Router(b.network).plan(a, d).journeys[0].stops).toBe(2); clean(b); expect(O.connect(b, l.id, a, c).how).toBe('exists');
  });
  it('closes loops, joins pieces and starts branches', () => {
    const { b: b0, ids: [a, c, d, e] } = town(['A', 'B', 'C', 'D']); let b = b0; b = O.addLine(b, { ref: '1', color: '#0f3f93', id: 'x' }).bundle;
    b = O.connect(b, 'x', a, c).bundle; b = O.addReturn(O.addService(b, 'x', [d, e]), 'x:3'); const j = O.connect(b, 'x', c, d); expect(j.how).toBe('joined'); expect(runs(j.bundle, 'x')).toEqual([`${a} ${c} ${d} ${e}`, `${e} ${d} ${c} ${a}`]);
    const loop = O.connect(j.bundle, 'x', e, a); expect(loop.how).toBe('closed'); expect(edges(loop.bundle)).toContain(`${[a, e].sort().join('-')}:x`); clean(loop.bundle);
    const f = O.addStation(j.bundle, { name: 'F', xy: [56, 112], coord: [10.01, 49.99] }), br = O.connect(f.bundle, 'x', c, f.id); expect(br.how).toBe('branch');
    const through = O.runThrough(br.bundle, br.bundle.network.services.find((s) => s.stations.join() === [c, f.id].join())!.id, a); expect(runs(through, 'x')).toContain(`${a} ${c} ${f.id}`); expect(runs(through, 'x')).toContain(`${f.id} ${c} ${a}`); expect(runs(through, 'x')).toHaveLength(4); clean(through);
  });
  it('inserts and removes stations, keeping services and diagram in step', () => {
    const b0 = freeze(bundleOf(cross())), s = O.addStation(b0, { name: 'New', xy: [10, 10], coord: [10.015, 0] }), b1 = O.insertStation(s.bundle, ['1'], 'b', 'c', s.id);
    expect(runs(b1, '1')[0]).toBe(`a b ${s.id} c d e`); expect(edges(b1)).toContain(`${['b', s.id].sort().join('-')}:1`); expect(edges(b1)).not.toContain('b-c:1'); clean(b1);
    const b2 = O.removeStation(b1, 'c'); expect(runs(b2, '2')[0]).toBe('f g h i'); expect(b2.layout.nodes.some((n) => n.stations.includes('c'))).toBe(false); expect(edges(b2)).toContain('g-h:2'); clean(b2);
    expect(O.removeStation(b1, 'a').network.services).toHaveLength(4);
  });
  it('removes a line with its services and connections only', () => {
    const b = O.removeLine(freeze(bundleOf(cross())), '1'); expect(edges(b).every((e) => e.endsWith(':2'))).toBe(true); expect(b.network.stations).toHaveLength(9); clean(b);
  });
  it('keeps express trains on the local track when something else changes', () => {
    const n = net('a b c d e'.split(' ').map((x, i) => st(x, i, 0)), [ln('L'), ln('X', { color: '#d6336c' })], { L: ['a b c d e'], X: ['a c e'] });
    const b = freeze(bundleOf(n)); expect(edges(b)).toContain('a-b:L,X');
    const m = O.updateService(b, 'L:0a', { headsign: 'East' }); expect(edges(m)).toEqual(edges(b));
  });
  it('moves symbols with 45 degree track, and leaves hand-made bends alone', () => {
    const b = freeze(bundleOf(cross())), n = b.layout.nodes.find((x) => x.id === 'e')!, m = O.moveNodes(b, ['e'], 28, 70), e = m.layout.edges.find((x) => [x.a, x.b].includes('e'))!;
    const all = [e.a, e.b].map((i) => m.layout.nodes.find((x) => x.id === i)!), pts = [[all[0].x, all[0].y], ...e.points, [all[1].x, all[1].y]];
    for (let i = 1; i < pts.length; i++) { const dx = Math.abs(pts[i][0] - pts[i - 1][0]), dy = Math.abs(pts[i][1] - pts[i - 1][1]); expect(Math.min(dx, dy, Math.abs(dx - dy))).toBeLessThan(0.7); }
    expect(m.layout.nodes.find((x) => x.id === 'e')).toMatchObject({ x: n.x + 28, y: n.y + 70, pinned: true });
    const id = O.edgeId(e), bent = O.addBend(m, id, [5, 5]), again = O.moveNodes(bent, ['e'], 14, 0); expect(again.layout.edges.find((x) => O.edgeId(x) === id)!.points).toEqual(bent.layout.edges.find((x) => O.edgeId(x) === id)!.points);
    expect(O.autoEdge(again, id).layout.edges.find((x) => O.edgeId(x) === id)!.manual).toBeUndefined();
  });
  it('groups and splits interchanges', () => {
    const n = net([st('a', 0, 0), st('b', 1, 0), st('x', 1, 0.05), st('y', 1, 1)], [ln('1'), ln('2')], { 1: ['a b'], 2: ['x y'] }), b = freeze(bundleOf(n));
    const g = O.mergeNodes(b, ['b', 'x']), node = O.nodeOf(g.layout, 'b')!; expect(node.stations.sort()).toEqual(['b', 'x']); expect(g.network.transfers).toHaveLength(1); expect(new Router(g.network).plan('a', 'y').journeys).toHaveLength(1); clean(g);
    const s = O.splitNode(g, node.id); expect(O.nodeOf(s.layout, 'b')!.id).not.toBe(O.nodeOf(s.layout, 'x')!.id); expect(s.network.transfers).toHaveLength(1); expect(s.layout.edges).toHaveLength(2); clean(s);
  });
  it('sets running times for both directions and drops them with the hop', () => {
    const b = O.setTime(bundleOf(cross()), '1', 'a', 'b', { seconds: 90, basis: 'published', source: 'timetable' }); expect(b.network.segments).toHaveLength(2);
    expect(O.removeStation(b, 'a').network.segments).toHaveLength(0); expect(O.setTime(b, '1', 'b', 'a', null).network.segments).toHaveLength(0);
  });
  it('cuts a connection, and opens a loop where it is cut', () => {
    const b = freeze(bundleOf(cross())), c = O.disconnect(b, '1', 'c', 'b'); expect(runs(c, '1')).toEqual(['a b', 'b a', 'c d e', 'e d c']); expect(edges(c)).not.toContain('b-c:1'); expect(edges(c)).toHaveLength(7); clean(c);
    const ring = bundleOf(net([st('a', 0, 0), st('b', 1, 0), st('c', 1, 1)], [ln('L')], { L: ['> a b c a'] })); expect(runs(O.disconnect(ring, 'L', 'b', 'c'), 'L')).toEqual(['c a b']);
  });
  it('edits stops together with the return service', () => { const b = O.setStops(bundleOf(cross()), '1:0a', ['a', 'c', 'e']); expect(runs(b, '1')).toEqual(['a c e', 'e c a']); clean(b); });
  it('spaces chosen stations evenly', () => { const { b, ids } = town(['A', 'B', 'C']); const m = O.straighten(O.moveNodes(b, [ids[1]], 20, 40), ids); expect(m.layout.nodes.map((n) => [n.x, n.y])).toEqual([[0, 0], [56, 0], [112, 0]]); });
  it('keeps pinned symbols when a new layout arrives', () => {
    const b = O.moveNodes(bundleOf(cross()), ['a'], -140, 0), gen = bundleOf(cross()).layout, x = b.layout.nodes.find((n) => n.id === 'a')!.x;
    expect(O.applyLayout(b, gen, true).layout.nodes.find((n) => n.id === 'a')!.x).toBe(x); expect(O.applyLayout(b, gen, false).layout.nodes.find((n) => n.id === 'a')!.x).not.toBe(x);
  });
  it('maps between ground and diagram', () => { const f = O.fitter(bundleOf(cross())), g = f.toGeo(f.toXY([10.02, 0.01])); expect(g[0]).toBeCloseTo(10.02, 4); expect(g[1]).toBeCloseTo(0.01, 4); });
  it('describes the changes between revisions', () => {
    const a = bundleOf(cross()), b = O.removeStation(O.updateLine(O.moveNodes(a, ['e'], 14, 0), '1', { color: '#112233' }), 'i'), d = diff(a, b);
    expect(d.find((c) => c.what === 'line')).toMatchObject({ kind: 'changed', details: ['colour: #0f3f93 to #112233'] }); expect(d.find((c) => c.what === 'station')).toMatchObject({ kind: 'removed', label: 'I' }); expect(d.find((c) => c.what === 'service')!.details[0]).toBe('no longer calls at I'); expect(d.find((c) => c.what === 'diagram')!.details[0]).toContain('moved'); expect(diff(a, a)).toEqual([]);
  });
  it('highlights exactly the strokes of a ride', () => {
    const b = bundleOf(cross()), sc = buildScene(b.network, b.layout), p = rideNodes(b.network, b.layout, '1', ['a', 'b', 'c']); expect(p).toEqual(['a', 'b', 'c']); expect(rideStrokes(sc, p, '1').filter((s) => !s.via)).toHaveLength(2);
  });
});
describe('validation', () => {
  const codes = (n: Parameters<typeof validate>[0]) => validate(n).issues.map((i) => i.code);
  it('finds structural errors', () => {
    const n = cross(); n.services[0].stations.push('ghost'); n.stations.push(st('a', 1, 1)); n.services.push({ id: 'z', lineId: 'nope', stations: ['a', 'b'], status: 'open', sourceIds: [] }); n.transfers.push({ from: 'a', to: 'a', seconds: 10, basis: 'manual', kind: 'in-station', evidence: 'manual', wheelchair: 'unknown' });
    expect(codes(n)).toEqual(expect.arrayContaining(['missing-station', 'duplicate-id', 'missing-line', 'self-transfer'])); expect(validate(n).ok).toBe(false);
  });
  it('warns about disconnected parts, one-way lines, idle stations and impossible speeds', () => {
    const n = net([st('a', 0, 0), st('b', 1, 0), st('x', 50, 0), st('y', 51, 0), st('q', 3, 3)], [ln('1'), ln('2')], { 1: ['a b'], 2: ['> x y'] }, { segments: [{ lineId: '1', from: 'a', to: 'b', seconds: 5, basis: 'manual' }] });
    expect(codes(n)).toEqual(expect.arrayContaining(['disconnected', 'one-direction', 'unserved-station', 'too-fast']));
  });
  it('requires served stations on the diagram', () => { const b = bundleOf(cross()); b.layout.nodes = b.layout.nodes.filter((n) => n.id !== 'a'); expect(validate(b.network, b.layout).issues.map((i) => i.code)).toEqual(expect.arrayContaining(['not-on-map', 'broken-edge'])); });
  it('aligns symbols and keeps them there', () => {
    const b = bundleOf(cross()), ids = ['a', 'b', 'f'].map((x) => O.nodeOf(b.layout, x)!.id), n = O.alignNodes(b, ids, 'y'), y = n.layout.nodes.filter((x) => ids.includes(x.id)); expect(new Set(y.map((x) => x.y)).size).toBe(1); expect(y.every((x) => x.pinned)).toBe(true); expect(O.alignNodes(b, ids.slice(0, 1), 'x')).toBe(b);
  });
  it('groups stations into one place, joins groups and dissolves a group of one', () => {
    const g = (b: Bundle) => b.network.stations.filter((s) => s.group).map((s) => s.id).join(''), b = O.groupStations(bundleOf(cross()), ['a', 'b']); expect(g(b)).toBe('ab');
    const c = O.groupStations(O.groupStations(b, ['h', 'i']), ['b', 'h']); expect(g(c)).toBe('abhi'); expect(new Set(c.network.stations.flatMap((s) => s.group ?? [])).size).toBe(1);
    expect(g(O.ungroupStation(b, 'a'))).toBe(''); expect(g(O.ungroupStation(c, 'a'))).toBe('bhi');
  });
});
