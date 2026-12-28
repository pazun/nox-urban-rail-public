import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodePolyline, encodePolyline, simplify } from '../../src/core/geo.ts';
import { labelInputs, sceneToSvg } from '../../src/core/layout/export.ts';
import { generateLayout } from '../../src/core/layout/index.ts';
import { placeLabels, wrap } from '../../src/core/layout/labels.ts';
import { buildScene } from '../../src/core/layout/render.ts';
import { squeeze } from '../../src/core/layout/squeeze.ts';
import { unpackNetwork } from '../../src/core/pack.ts';
import { contrast, inkOn, onCanvas } from '../../src/core/palette.ts';
import type { LayoutDoc, LonLat } from '../../src/core/schema.ts';
import { cleanLineName, fold, matchScore, pickName, searchKeys, transliterate } from '../../src/core/text.ts';
import { cross, ln, net, st } from './fixtures.ts';

const load = (id: string) => ({ n: unpackNetwork(JSON.parse(readFileSync(`data/networks/${id}.json`, 'utf8'))), l: JSON.parse(readFileSync(`data/layouts/${id}.json`, 'utf8')) as LayoutDoc });
const octi = (l: LayoutDoc) => { const p = new Map(l.nodes.map((n) => [n.id, [n.x, n.y]])); let bad = 0, all = 0; for (const e of l.edges) { const q = [p.get(e.a)!, ...e.points, p.get(e.b)!]; for (let i = 1; i < q.length; i++) { const dx = Math.abs(q[i][0] - q[i - 1][0]), dy = Math.abs(q[i][1] - q[i - 1][1]); all++; if (Math.min(dx, dy, Math.abs(dx - dy)) > 1.2) bad++; } } return bad / all; };
describe('automatic layout', () => {
  it('shortens long vertical track without changing the order or any angle', () => {
    const at = (id: string, x: number, y: number) => ({ id, x, y, stations: [id] }), l = { schemaVersion: 2, networkId: 't', origin: 'generated', labels: {}, nodes: [at('a', 0, 0), at('b', 200, 0), at('c', 200, 600), at('d', 200, 700), at('e', 300, 700)], edges: [{ a: 'a', b: 'b', lines: ['1'], points: [] }, { a: 'b', b: 'c', lines: ['1'], points: [] }, { a: 'c', b: 'd', lines: ['1'], points: [] }, { a: 'd', b: 'e', lines: ['1'], points: [] }] } as unknown as LayoutDoc;
    const s = squeeze(l), y = s.nodes.map((n) => n.y); expect(octi(s)).toBe(0); expect(y[4] - y[0]).toBeLessThan(600); expect(y[0]).toBe(y[1]); expect(y[1] < y[2] && y[2] < y[3]).toBe(true); expect(s.nodes.map((n) => n.x)).toEqual(l.nodes.map((n) => n.x));
  });
  it('keeps every station, on 45 degree track', () => { const n = cross(), l = generateLayout(n).layout; expect(l.nodes.flatMap((x) => x.stations).sort()).toEqual(n.stations.map((s) => s.id).sort()); expect(octi(l)).toBe(0); });
  it('handles loops, a single hop and an empty network', () => {
    const ring = Array.from({ length: 10 }, (_, i) => st(`s${i}`, 5 * Math.cos((i * Math.PI) / 5), 5 * Math.sin((i * Math.PI) / 5)));
    const l = generateLayout(net(ring, [ln('L')], { L: [`${ring.map((s) => s.id).join(' ')} s0`] })).layout; expect(l.edges).toHaveLength(10); expect(octi(l)).toBe(0);
    expect(generateLayout(net([st('a', 0, 0), st('b', 1, 1)], [ln('1')], { 1: ['a b'] })).layout.nodes).toHaveLength(2); expect(generateLayout(net([], [], {})).layout.nodes).toEqual([]);
  });
  it.each(['aalborg','antwerp','rouen','bordeaux'])('ships a clean diagram of %s', (id) => {
    const d = load(id);
    expect(octi(d.l)).toBeLessThan(0.02); const sc = buildScene(d.n, d.l), lab = placeLabels(sc, labelInputs(d.n, d.l, sc, 'en'));
    expect(sc.strokes.every((s) => !s.d.includes('NaN'))).toBe(true); expect(lab).toHaveLength(sc.symbols.length);
    // Names must not sit on each other.
    let hit = 0; for (let i = 0; i < lab.length; i++) for (let j = i + 1; j < lab.length; j++) { const a = lab[i].box, b = lab[j].box; if (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 3 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 3) hit++; }
    expect(hit / lab.length).toBeLessThan(0.02);
  });
  it('does not lead an underground railway through the tram stops above it', () => {
    const n = net([st('a', 0, 0), st('t', 1, 0), st('u', 2, 0), st('b', 3, 0)], [ln('T', { mode: 'tram' }), ln('S', { mode: 'commuter' }), ln('X', { mode: 'tram' })], { T: ['a t u b'], S: ['a b'], X: ['a b'] }), e = generateLayout(n).layout.edges;
    // The fast tram follows the stopping tram. The railway keeps its own line.
    expect(e.filter((x) => x.lines.includes('X'))).toHaveLength(3); expect(e.filter((x) => x.lines.includes('S')).map((x) => [x.a, x.b])).toEqual([['a', 'b']]);
  });
  it('draws a railway terminus and the metro station at its door as one place', () => {
    const walk = (from: string, to: string) => ({ from, to, seconds: 240, basis: 'estimated' as const, kind: 'street' as const, evidence: 'inferred' as const, wheelchair: 'unknown' as const });
    const s = [st('far', -4, 0), st('hbf', 0, 0), st('m1', -1, 1), st('m2', 0.2, 0.1), st('m3', 2, 1)], n = net(s, [ln('S', { mode: 'commuter' }), ln('M', { mode: 'metro' })], { S: ['far hbf'], M: ['m1 m2 m3'] }, { transfers: [walk('hbf', 'm2')] });
    expect(generateLayout(n).layout.nodes.find((x) => x.stations.includes('hbf'))!.stations).toContain('m2');
  });
  it('exports standalone SVG with escaped names', () => { const n = cross(); n.stations[0].names.local = 'A & <B>'; const s = sceneToSvg(n, generateLayout(n).layout, { lang: 'local', dark: false, title: 'T' }); expect(s).toContain('A &amp; &lt;B&gt;'); expect(s.startsWith('<svg')).toBe(true); });
});
describe('text and colour helpers', () => {
  it('finds places across scripts, accents and typos', () => {
    const k = searchKeys({ local: 'Площадь Революции', en: 'Ploshchad Revolyutsii' }); for (const q of ['площадь', 'ploshchad rev', 'революции', 'revolyutsii']) expect(matchScore(k, fold(q))).toBeGreaterThan(0);
    expect(matchScore(searchKeys({ local: 'Châtelet–Les Halles' }), fold('chatelet les'))).toBeGreaterThan(50); expect(matchScore(searchKeys({ local: '新宿', en: 'Shinjuku' }), fold('新'))).toBeGreaterThan(0); expect(matchScore(searchKeys({ local: 'Alexanderplatz' }), fold('alexandrplatz'))).toBeGreaterThan(0); expect(transliterate('Χαλάνδρι')).toBe('Chalandri');
  });
  it('chooses display names', () => { expect(pickName({ local: 'Київ', en: 'Kyiv' }, 'en')).toBe('Kyiv'); expect(pickName({ local: 'Київ', en: 'Kyiv' }, 'local')).toBe('Київ'); expect(pickName({ local: 'Берестейська' }, 'en')).toMatch(/^Beresteys/); });
  it('keeps badges and pale lines readable', () => { for (const c of ['#ffd700', '#000000', '#e42313', '#c0c0c0']) expect(contrast(inkOn(c), c)).toBeGreaterThan(2.9); expect(contrast(onCanvas('#ffffcc', false), '#ffffff')).toBeGreaterThan(1.3); expect(contrast(onCanvas('#000000', true), '#0d1836')).toBeGreaterThan(1.8); });
  it('drops directions from line names', () => {
    expect(cleanLineName('U1 Oberlaa <=> Leopoldau')).toBeNull(); expect(cleanLineName('1 Bergkrystallen → Frognerseteren')).toBeNull(); expect(cleanLineName('Purple Line (Whitefield (Kadugodi) ⇔ Challaghatta)')).toBe('Purple Line'); expect(cleanLineName('LRT Bukit Panjang Line (Clockwise)')).toBe('LRT Bukit Panjang Line');
    expect(cleanLineName('MTR Tsuen Wan Line (Southbound)')).toBe('MTR Tsuen Wan Line'); expect(cleanLineName('Linea 7 : Napoli Porta Nolana || San Giorgio')).toBe('Linea 7'); expect(cleanLineName('Hudson–Bergen Light Rail (8th Street–Hoboken)')).toBe('Hudson–Bergen Light Rail'); for (const ok of ['Metro North West & Bankstown Line', 'Berryessa/North San José–Richmond Line', 'Orange Line (North-South Corridor)', 'Сокольническая линия']) expect(cleanLineName(ok)).toBe(ok);
  });
  it('wraps long names in balance', () => { expect(wrap('Kaisertor and Old Bridge', 2)).toHaveLength(2); expect(wrap('Bank', 3)).toEqual(['Bank']); });
  it('encodes track shapes', () => { const p: LonLat[] = [[-0.1, 51.5], [2.35, 48.85], [-120.2, 38.5]]; expect(decodePolyline(encodePolyline(p))).toEqual(p); expect(simplify([[0, 0], [1, 0.01], [2, 0]], 0.1)).toHaveLength(2); });
});
