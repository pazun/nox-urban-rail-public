import { describe, expect, it } from 'vitest';
import { Router, type Journey, type RideLeg } from '../../src/core/routing.ts';
import { cross, ln, net, st } from './fixtures.ts';

const rides = (j: Journey) => j.legs.filter((l): l is RideLeg => l.kind === 'ride');
const path = (j: Journey) => rides(j).map((r) => `${r.lineId}:${r.stations.join('')}`).join(' ');
describe('journey planner', () => {
  it('rides one line in both directions and names the terminus', () => {
    const r = new Router(net([st('a', 0, 0), st('b', 1, 0), st('c', 2, 0)], [ln('1')], { 1: ['a b c'] }));
    const j = r.plan('a', 'b').journeys[0];
    expect(path(j)).toBe('1:ab'); expect(rides(j)[0].towards).toEqual(['c']); expect(rides(r.plan('c', 'b').journeys[0])[0].towards).toEqual(['a']); expect(j.changes).toBe(0);
  });
  it('changes lines inside a station and counts the walk', () => {
    const n = cross(); n.stations.find((s) => s.id === 'c')!.interchangeSec = 200;
    const j = new Router(n).plan('a', 'i').journeys[0];
    expect(path(j)).toBe('1:abc 2:chi'); expect(j.changes).toBe(1); expect(j.walkSec).toBe(200);
    expect(j.seconds).toBe(j.legs.reduce((s, l) => s + l.seconds + (l.kind === 'ride' ? l.waitSec : 0), 0));
  });
  it('walks between separate stations, and reports inferred links', () => {
    const n = net([st('a', 0, 0), st('b', 1, 0), st('x', 1.1, 0), st('y', 2, 0)], [ln('1'), ln('2')], { 1: ['a b'], 2: ['x y'] }, { transfers: [{ from: 'x', to: 'b', seconds: 240, basis: 'estimated', kind: 'street', evidence: 'inferred', wheelchair: 'unknown' }] });
    const j = new Router(n).plan('a', 'y').journeys[0], w = j.legs[1];
    expect(w).toMatchObject({ kind: 'walk', from: 'b', to: 'x', seconds: 240, street: true, inferred: true }); expect(j.changes).toBe(1);
  });
  it('sends branch riders to the right train and shares the trunk between both', () => {
    const r = new Router(net([st('a', 0, 0), st('b', 1, 0), st('n', 2, 1), st('s', 2, -1)], [ln('1')], { 1: ['a b n', 'a b s'] }));
    expect(rides(r.plan('a', 'b').journeys[0])[0].towards.sort()).toEqual(['n', 's']);
    expect(rides(r.plan('a', 'n').journeys[0])[0].towards).toEqual(['n']);
    // Branch to branch means changing trains at the junction, on the same line.
    const j = r.plan('n', 's').journeys[0]; expect(path(j)).toBe('1:nb 1:bs'); expect(j.changes).toBe(1);
  });
  it('goes the short way round a loop and gives the direction', () => {
    const pts = [st('a', 0, 2), st('b', 2, 2), st('c', 3, 0), st('d', 2, -2), st('e', 0, -2), st('f', -1, 0)];
    const r = new Router(net(pts, [ln('L', { loop: true })], { L: ['a b c d e f a'] }));
    const j = r.plan('a', 'f').journeys[0]; expect(path(j)).toBe('L:af'); expect(rides(j)[0].loop).toBe('anticlockwise');
    expect(rides(r.plan('a', 'c').journeys[0])[0].loop).toBe('clockwise');
  });
  it('respects one-way running', () => {
    const r = new Router(net([st('a', 0, 0), st('b', 1, 0), st('c', 1, 1)], [ln('1')], { 1: ['> a b c a'] }));
    expect(path(r.plan('a', 'b').journeys[0])).toBe('1:ab'); expect(path(r.plan('b', 'a').journeys[0])).toBe('1:bca');
  });
  it('takes an express that skips stations, and not to a skipped one', () => {
    const s = 'a b c d e f'.split(' ').map((x, i) => st(x, i * 2, 0));
    const r = new Router(net(s, [ln('L'), ln('X')], { L: ['a b c d e f'], X: ['a f'] }));
    expect(path(r.plan('a', 'f').journeys[0])).toBe('X:af'); expect(path(r.plan('a', 'c').journeys[0])).toBe('L:abc');
  });
  it('offers a slower route with fewer changes', () => {
    const s = [st('a', 0, 0), st('b', 5, 0), st('c', 10, 0), ...Array.from({ length: 9 }, (_, i) => st(`p${i}`, i + 1, 3))];
    const n = net(s, [ln('1', { headwaySec: 60 }), ln('2', { headwaySec: 60 }), ln('3', { headwaySec: 60 })], { 1: ['a b'], 2: ['b c'], 3: [`a ${s.slice(3).map((x) => x.id).join(' ')} c`] });
    const { journeys } = new Router(n).plan('a', 'c');
    expect(journeys[0].tags).toContain('fastest'); expect(journeys[0].changes).toBe(1);
    expect(journeys.find((j) => j.tags.includes('fewest-changes'))!.changes).toBe(0);
  });
  it('never stops at, starts from or boards at stations that are not open', () => {
    const n = net([st('a', 0, 0), st('b', 1, 0, { status: 'construction' }), st('c', 2, 0)], [ln('1')], { 1: ['a b c'] }), r = new Router(n);
    expect(path(r.plan('a', 'c').journeys[0])).toBe('1:ac'); expect(r.plan('a', 'b')).toMatchObject({ error: 'not-open', stations: ['b'] });
  });
  it('ignores lines and services that are not open', () => {
    const n = cross(); n.lines[1].status = 'planned'; expect(new Router(n).plan('a', 'i').error).toBe('no-service');
    const m = cross(); m.services.filter((s) => s.lineId === '2').forEach((s) => { s.status = 'planned'; }); expect(new Router(m).plan('a', 'i').error).toBe('no-service');
  });
  it('explains disconnected networks and unknown stations', () => {
    const r = new Router(net([st('a', 0, 0), st('b', 1, 0), st('x', 9, 0), st('y', 10, 0)], [ln('1'), ln('2')], { 1: ['a b'], 2: ['x y'] }));
    expect(r.plan('a', 'y').error).toBe('disconnected'); expect(r.plan('a', 'a').error).toBe('same-station'); expect(r.plan('a', 'zz')).toMatchObject({ error: 'unknown-station', stations: ['zz'] });
  });
  it('avoids stations with stairs when asked, and says when that is impossible', () => {
    // a to z through c (stairs) or, slower, through d.
    const n = net([st('a', 0, 0), st('c', 2, 0, { wheelchair: 'no' }), st('z', 4, 0), st('d', 2, 6, { wheelchair: 'yes' })], [ln('1'), ln('2'), ln('3'), ln('4')], { 1: ['a c'], 2: ['c z'], 3: ['a d'], 4: ['d z'] }), r = new Router(n);
    expect(path(r.plan('a', 'z').journeys[0])).toBe('1:ac 2:cz'); expect(path(r.plan('a', 'z', { stepFree: true }).journeys[0])).toBe('3:ad 4:dz');
    expect(r.plan('a', 'c', { stepFree: true })).toMatchObject({ error: 'not-step-free', stations: ['c'] });
    n.stations[3].wheelchair = 'no'; expect(new Router(n).plan('a', 'z', { stepFree: true }).error).toBe('not-step-free');
    expect(new Router(n).plan('a', 'z').journeys[0].accessBarriers).toEqual(['c']);
  });
  it('leaves out excluded modes', () => {
    const n = net([st('a', 0, 0), st('b', 1, 1), st('c', 2, 0)], [ln('M'), ln('S', { mode: 'commuter' })], { M: ['a b c'], S: ['a c'] });
    expect(path(new Router(n).plan('a', 'c', { excludeModes: ['commuter'] }).journeys[0])).toBe('M:abc');
  });
  it('labels published and estimated times honestly', () => {
    const n = net([st('a', 0, 0), st('b', 1, 0), st('c', 2, 0)], [ln('1')], { 1: ['a b c'] }, { segments: [{ lineId: '1', from: 'a', to: 'b', seconds: 77, basis: 'published', source: 'x' }] }), r = new Router(n);
    const j = r.plan('a', 'b').journeys[0]; expect(j.ridePublished).toBe(true); expect(rides(j)[0].seconds).toBe(77);
    expect(r.plan('b', 'a').journeys[0].ridePublished).toBe(true); expect(r.plan('a', 'c').journeys[0].ridePublished).toBe(false);
  });
});
