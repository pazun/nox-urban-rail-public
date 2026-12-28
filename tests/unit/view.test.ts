import { describe, expect, it } from 'vitest';
import { hiddenLines, readView, startTime } from '../../src/app/lib/view.ts';
import { ln, net, st } from './fixtures.ts';

const n = net([st('a', 0, 0), st('b', 1, 0)], [ln('U1'), ln('4', { mode: 'tram' }), ln('N4', { mode: 'tram', night: true }), ln('H', { mode: 'tram', heritage: true }), ln('S1', { mode: 'commuter', operatorId: 'db' }), ln('old', { status: 'closed' })], { U1: ['a b'], 4: ['a b'], N4: ['a b'], H: ['a b'], S1: ['a b'] }, { operators: [{ id: 'db', name: 'DB' }] });
const seen = (q: string, keep: string[] = []) => { const h = hiddenLines(n, readView(new URLSearchParams(q)), keep); return n.lines.map((l) => l.id).filter((x) => !h.has(x)).join(' '); };
describe('what the map shows', () => {
  it('leaves out closed, night and heritage lines until they are asked for', () => { expect(seen('')).toBe('U1 4 S1'); expect(seen('night=1')).toBe('U1 4 N4 S1'); expect(seen('heritage=1')).toBe('U1 4 H S1'); });
  it('filters by mode, operator and single line', () => { expect(seen('show=metro')).toBe('U1'); expect(seen('show=tram.commuter')).toBe('4 S1'); expect(seen('operator=db')).toBe('S1'); expect(seen('off=U1~4')).toBe('S1'); expect(seen('show=nonsense')).toBe('U1 4 S1'); });
  it('keeps the lines of a journey on the map', () => { expect(seen('show=metro', ['N4'])).toBe('U1 N4'); });
  it('shows everything rather than an empty map', () => { expect(seen('show=monorail')).toBe('U1 4 N4 H S1 old'); });
  it('reads a departure time in the time of the city', () => { expect(startTime(n, '2026-05-06T08:10')).toMatchObject({ dow: 3, sec: 29400, now: false }); expect(startTime(n, 'rubbish').now).toBe(true); });
});
