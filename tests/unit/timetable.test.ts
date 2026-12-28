import { describe, expect, it } from 'vitest';
import { packBundle, unpackBundle } from '../../src/core/pack.ts';
import { Router, type Journey, type RideLeg } from '../../src/core/routing.ts';
import { clock, dayKind, decodeDepartures, departuresAround, encodeDepartures, localTime, summary } from '../../src/core/timetable.ts';
import { bundleOf, cross, ln, net, st } from './fixtures.ts';

const every = (from: number, gap: number, n: number) => encodeDepartures(Array.from({ length: n }, (_, i) => from + i * gap)), h = (x: number, m = 0) => x * 3600 + m * 60;
const rides = (j: Journey) => j.legs.filter((l): l is RideLeg => l.kind === 'ride');
/** 1 runs west to east every 10 minutes from 6:00, 2 north to south every 15 minutes from 6:05. Each hop takes two minutes. */
const timed = () => {
  const n = cross(); n.segments = n.services.flatMap((s) => s.stations.slice(1).map((to, i) => ({ lineId: s.lineId, from: s.stations[i], to, seconds: 120, basis: 'published' as const })));
  for (const s of n.services) s.timetable = { wk: s.lineId === '1' ? every(360, 10, 100) : every(365, 15, 66), sa: '', su: s.lineId === '1' ? every(480, 20, 10) : '', source: 'gtfs' };
  n.stations.find((s) => s.id === 'c')!.interchangeSec = 120; return n;
};
describe('departure lists', () => {
  it('survives the compact form', () => { const t = [300, 310, 320, 328, 328, 345, 1450]; expect(encodeDepartures(t)).toBe('300,10x2,8,17,1105'); expect(decodeDepartures(encodeDepartures(t))).toEqual([300, 310, 320, 328, 345, 1450]); expect(decodeDepartures('')).toEqual([]); });
  it('knows day kinds and carries night trains over midnight', () => {
    expect([0, 1, 5, 6].map(dayKind)).toEqual(['su', 'wk', 'wk', 'sa']); const t = { wk: '600,870', sa: '700', su: '', source: 'x' };
    expect(departuresAround(t, 6)).toEqual([30, 700]); expect(departuresAround(t, 5)).toEqual([30, 600, 1470, 2140]);
  });
  it('runs trains all night before Saturday where only Friday has them', () => {
    // Weekdays end at 0:30. Friday's trains go on until 3:00, and Saturday's own begin at 5:00.
    const t = { wk: '1290,60x3', fr: '1290,30x11', sa: '300,60x5', su: '', source: 'x' };
    expect(departuresAround(t, 6).filter((x) => x < 300)).toEqual([0, 30, 60, 90, 120, 150, 180]); // early on Saturday
    expect(departuresAround(t, 5).filter((x) => x >= 1290 && x < 1700)).toEqual([1290, 1320, 1350, 1380, 1410, 1440, 1470, 1500, 1530, 1560, 1590, 1620]); // Friday evening
    expect(departuresAround(t, 4).filter((x) => x < 1700)).toEqual([30, 1290, 1350, 1410, 1470]); // Thursday knows nothing of it
    const n = timed(); n.services[0].timetable!.fr = every(1290, 30, 11); const j = new Router(n).plan('a', 'b', { at: { dow: 6, sec: h(1, 10) } }).journeys[0]; expect(j.departs).toBe(h(1, 30));
  });
  it('boards a pre-midnight train downstream, then expires it without leaking cached times', () => {
    const n = timed();
    for (const s of n.services) s.timetable!.dates = {};
    n.services[0].timetable!.dates = { '20261224': '1439,11', '20261225': '' };
    const r = new Router(n), at = { dow: 5, sec: 0, date: '2026-12-25' };
    expect(r.plan('b', 'c', { at }).journeys[0]?.departs).toBe(60);
    expect(r.plan('a', 'b', { at }).journeys[0]?.departs).toBe(600);
    expect(r.plan('a', 'b', { at: { ...at, date: '2027-01-01' } }).journeys).toEqual([]);
    expect(departuresAround({ wk: '1470', sa: '', su: '', fr: '', source: 'test' }, 6)).toEqual([]);
  });
  it('tells local time and summarises a day', () => {
    expect(localTime('Asia/Tokyo', new Date('2026-03-01T15:30:00Z'))).toEqual({ dow: 1, min: 30, date: '2026-03-02' }); expect(localTime('Not/AZone', new Date('2026-03-01T15:30:00Z')).min).toBe(930); expect(clock(1445)).toBe('00:05');
    expect(summary(timed().services[0], 'wk')).toEqual({ first: 360, last: 1350, trips: 100, gap: 10 }); expect(summary(timed().services[0], 'sa')).toBeNull();
  });
});
describe('planning with a departure time', () => {
  it('waits for the next published departure and the connection after it', () => {
    const j = new Router(timed()).plan('a', 'i', { at: { dow: 3, sec: h(8, 1) } }).journeys[0], [x, y] = rides(j);
    // 1 leaves a at 8:10 and reaches c at 8:14. 2 leaves f at 8:05, 8:20, so c at 8:09, 8:24.
    expect([x.departs, x.arrives, x.scheduled]).toEqual([h(8, 10), h(8, 14), true]); expect([y.departs, y.arrives]).toEqual([h(8, 24), h(8, 28)]); expect(j).toMatchObject({ scheduled: true, arrives: h(8, 28), changes: 1 }); expect(x.next).toContain(h(8, 20));
  });
  it('does not run a line on a day without departures when another day has them', () => {
    const r = new Router(timed()); expect(r.plan('a', 'b', { at: { dow: 0, sec: h(8, 1) } }).journeys[0].departs).toBe(h(8, 20)); const sat = r.plan('a', 'b', { at: { dow: 6, sec: h(9) } }).journeys[0]; expect(sat.departs).toBe(h(32));
  });
  it('labels average waits as estimates when a line has no timetable', () => {
    const n = timed(); for (const s of n.services) if (s.lineId === '2') delete s.timetable; const j = new Router(n).plan('a', 'i', { at: { dow: 3, sec: h(8, 1) } }).journeys[0]; expect(rides(j).map((r) => !!r.scheduled)).toEqual([true, false]); expect(j.scheduled).toBe(false);
  });
  it('lists the next departures of a station by direction, and none at the terminus', () => {
    const r = new Router(timed()), b = r.board('c', { dow: 3, sec: h(8) }); expect(b.map((x) => `${x.lineId}>${x.to}`).sort()).toEqual(['1>a', '1>e', '2>f', '2>i']); expect(b.find((x) => x.to === 'e')!.times).toEqual([h(8, 4), h(8, 14), h(8, 24)]); expect(r.board('e', { dow: 3, sec: h(8) }).map((x) => x.to)).toEqual(['a']);
  });
});
describe('station groups, platforms, heritage and night lines', () => {
  const two = () => net([st('a', 0, 0), st('b', 1, 0, { group: 'g' }), st('x', 1.1, 0, { group: 'g' }), st('y', 2, 0)], [ln('U1'), ln('5', { mode: 'tram' })], { U1: ['a b'], 5: ['x y'] }, { transfers: [{ from: 'x', to: 'b', seconds: 90, basis: 'estimated', kind: 'street', evidence: 'mapped', wheelchair: 'unknown' }] });
  it('starts and ends at any part of a place', () => {
    const r = new Router(two()), j = r.plan('b', 'y').journeys[0]; expect(rides(j).map((x) => `${x.lineId}:${x.from}${x.to}`)).toEqual(['5:xy']); expect(j.changes).toBe(0); expect(r.plan('b', 'x').error).toBe('same-station'); expect(r.place('b')).toEqual(['b', 'x']);
  });
  it('names the platform of the stop where a rider boards', () => { const n = two(); n.services.find((s) => s.lineId === '5')!.platforms = ['p2', 'p1']; n.stations.find((s) => s.id === 'x')!.platforms = [{ id: 'p2', ref: '2', coord: [10, 0] }]; expect(rides(new Router(n).plan('a', 'y').journeys[0])[1].platform).toBeTruthy(); });
  it('leaves out excluded modes and uses heritage lines only when asked', () => {
    expect(new Router(two()).plan('a', 'y', { excludeModes: ['tram'] }).journeys).toEqual([]);
    // The heritage line H is direct and quicker, but riders get the everyday lines unless they ask or have no other way.
    const n = two(); n.lines.push(ln('H', { heritage: true, headwaySec: 60 })); n.services.push({ id: 'H:0', lineId: 'H', stations: ['a', 'y'], status: 'open', sourceIds: [] }); const first = (o = {}) => rides(new Router(n).plan('a', 'y', o).journeys[0])[0].lineId;
    expect(first()).toBe('U1'); expect(first({ heritage: true })).toBe('H'); n.lines[0].status = 'closed'; expect(first()).toBe('H');
  });
});
describe('packed networks', () => {
  it('stores a short working as part of the full run', () => {
    const n = net([st('a', 0, 0), st('b', 1, 0), st('c', 2, 0), st('d', 3, 0)], [ln('1')], { 1: ['a b c d', 'b c'] }), p = packBundle(bundleOf(n)).network;
    expect(p.services.map((s) => s.stations).sort()).toEqual(expect.arrayContaining(['0,1,2,3', '3,2,1,0'])); expect(p.services.filter((s) => String(s.stations).startsWith('@'))).toHaveLength(2);
    expect(unpackBundle(packBundle(bundleOf(n))).network.services).toEqual(n.services);
  });
  it('unpacks to exactly what went in', () => { const b = bundleOf(timed()); b.network.segments[0].source = 'gtfs'; b.network.segments[1].meters = 640; b.network.segments[2].basis = 'estimated'; const p = JSON.parse(JSON.stringify(packBundle(b))), u = unpackBundle(p), key = (s: { lineId: string; from: string; to: string }) => `${s.lineId}|${s.from}|${s.to}`; const sort = <T extends { lineId: string; from: string; to: string }>(a: T[]) => [...a].sort((x, y) => key(x).localeCompare(key(y))); expect(sort(u.network.segments)).toEqual(sort(b.network.segments)); expect({ ...u.network, segments: 0 }).toEqual({ ...b.network, segments: 0 }); });
});
