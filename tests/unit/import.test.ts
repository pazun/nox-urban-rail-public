import { splitCalls, splitStop } from '../../src/core/import/osm-tags.ts';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../src/core/import/csv.ts';
import { buildGtfs, busiest, readGtfs } from '../../src/core/import/gtfs.ts';
import { buildOsm, osmQuery, readOsm } from '../../src/core/import/osm.ts';
import { decodeDepartures } from '../../src/core/timetable.ts';
import { guessMapping, importTable, readTable } from '../../src/core/import/table.ts';
import { migrate, segKey } from '../../src/core/schema.ts';
import { parseBundle, validate } from '../../src/core/validate.ts';
import { bundleOf, cross } from './fixtures.ts';

const O = { id: 'demo', city: { local: 'Demo' }, country: 'XX' };
describe('spreadsheet import', () => {
  it('reads quotes, semicolons, line breaks and a BOM', () => { expect(parseCsv('\ufeffa;b\r\n"x;1";"say ""hi""\nthere"\r\n\r\n')).toEqual([{ a: 'x;1', b: 'say "hi"\nthere' }]); });
  it('builds lines, returns, times and interchanges', () => {
    const { columns, rows } = readTable('Line,Colour,Station,English,Lat,Lon,Minutes to next\nA,#e42313,Парк,Park,50.00,10.00,2\nA,,Центр,Centre,50.01,10.00,3\nA,,Вокзал,Station,50.02,10.00,\nB,00aa55,Рынок,Market,50.01,9.99,\nB,,Центр,Centre,50.01,10.00,\n');
    const map = { ...guessMapping(columns), minutes: 'Minutes to next' }; expect(map).toMatchObject({ line: 'Line', color: 'Colour', station: 'Station', name_en: 'English' });
    const r = importTable(rows, map, { ...O, source: 'Timetable 2026' }); expect(r.issues).toEqual([]); expect(r.stats).toMatchObject({ lines: 2, stations: 4, services: 4, publishedTimes: 4 });
    const n = r.bundle.network; expect(n.lines[1].color).toBe('#00aa55'); expect(n.stations.find((s) => s.names.en === 'Centre')!.id).toBe('centre'); expect(n.segments.find((s) => s.from === 'park')).toMatchObject({ seconds: 120, basis: 'published', source: 'import' }); expect(n.segments.find((s) => s.from === 'market')!.basis).toBe('estimated'); expect(validate(n).ok).toBe(true);
  });
  it('orders by sequence, keeps one-way runs, and marks guessed positions', () => {
    const r = importTable(readTable('line,station,lat,lon,order,oneway\n1,C,0.02,1,3,yes\n1,A,0.01,1,1,yes\n1,B,,,2,yes\n').rows, guessMapping(['line', 'station', 'lat', 'lon', 'order', 'oneway']), O), n = r.bundle.network;
    expect(n.services).toHaveLength(1); expect(n.services[0].stations).toEqual(['a', 'b', 'c']); const b = n.stations.find((s) => s.id === 'b')!; expect(b.coordBasis).toBe('estimated'); expect(b.coord[1]).toBeCloseTo(0.015); expect(r.issues[0].message).toContain('no usable coordinates');
  });
  it('reports missing columns and bad rows', () => { expect(importTable([], { line: 'l' }, O).issues[0].message).toContain('Station name'); const r = importTable([{ l: '1', s: '', a: '1', o: '1' }], { line: 'l', station: 's', lat: 'a', lon: 'o' }, O); expect(r.issues[0]).toMatchObject({ severity: 'error', row: 2 }); });
});
describe('GTFS import', () => {
  const trip = (id: string, route: string, dir: number, stops: string[], start: number) => ({ row: `${route},WD,${id},${dir},sh${dir}`, times: stops.map((s, i) => `${id},${String(start + Math.floor((i * 2) / 60)).padStart(2, '0')}:${String((i * 2) % 60).padStart(2, '0')}:00,${String(start).padStart(2, '0')}:${String(i * 2).padStart(2, '0')}:20,${s},${i + 1}`) });
  const T = [...[8, 9, 10, 11, 12, 13, 14, 15].flatMap((h) => [trip(`e${h}`, 'M1', 0, ['A1', 'B1', 'C1'], h), trip(`w${h}`, 'M1', 1, ['C2', 'B2', 'A2'], h)]), trip('short', 'M1', 0, ['A1', 'B1'], 7), trip('t', 'T9', 0, ['C1', 'D'], 9)];
  const zip = zipSync(Object.fromEntries(Object.entries({
    'agency.txt': 'agency_id,agency_name\n1,Demo Transit\n', 'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_type,route_color\nM1,1,M1,Blue line,1,0033AA\nT9,1,9,"Tram, nine",0,\nBUS,1,5,Bus,3,\n',
    'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20260101,20261231\n', 'trips.txt': `route_id,service_id,trip_id,direction_id,shape_id\n${T.map((t) => t.row).join('\n')}\n`,
    'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,wheelchair_boarding\nA,Alpha,50,10,1,,1\nB,Beta,50.01,10.01,1,,2\nC,Gamma,50.02,10.02,1,,\nA1,Alpha,50,10,0,A,\nA2,Alpha,50,10,0,A,\nB1,Beta,50.01,10.01,0,B,\nB2,Beta,50.01,10.01,0,B,\nC1,Gamma,50.02,10.02,0,C,\nC2,Gamma,50.02,10.02,0,C,\nD,Delta,50.03,10.04,0,,\n',
    'stop_times.txt': `trip_id,arrival_time,departure_time,stop_id,stop_sequence\r\n${T.flatMap((t) => t.times).join('\r\n')}`, 'shapes.txt': 'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nsh0,50,10,1\nsh0,50.01,10.0,2\nsh0,50.01,10.01,3\nsh0,50.02,10.02,4\nsh1,50.02,10.02,1\nsh1,50,10,2\n',
  }).map(([k, v]) => [k, strToU8(v)])));
  it('lists rail routes and suggests the urban ones', () => { const f = readGtfs(zip); expect(f.publisher).toBe('Demo Transit'); expect(f.routes.map((r) => [r.id, r.mode, r.suggested])).toEqual([['T9', 'tram', true], ['M1', 'metro', true]]); expect(f.skipped).toBe(1); });
  it('builds stations from platforms, patterns, median times and headway', () => {
    const r = buildGtfs(readGtfs(zip), ['M1'], O), n = r.bundle.network; expect(r.stats).toMatchObject({ lines: 1, stations: 3, services: 2 }); expect(n.services[0].stations).toEqual(['a', 'b', 'c']);
    expect(n.segments.find((s) => s.from === 'a' && s.to === 'b')).toMatchObject({ seconds: 120, basis: 'published' }); expect(n.lines[0]).toMatchObject({ color: '#0033aa', headwaySec: 3600, headwayBasis: 'published' }); expect(n.stations.map((s) => s.wheelchair)).toEqual(['yes', 'no', 'unknown']); expect(r.bundle.geometry.shapes[segKey('m1', 'a', 'b')].length).toBeGreaterThan(12); expect(validate(n).ok).toBe(true);
  });
  it('keeps the departures of a typical weekday', () => {
    const n = buildGtfs(readGtfs(zip), ['M1'], O).bundle.network, t = n.services[0].timetable!;
    expect(decodeDepartures(t.wk)).toEqual([8, 9, 10, 11, 12, 13, 14, 15].map((h) => h * 60)); expect([t.sa, t.su]).toEqual(['', '']);
  });
  it('keeps the late trains that only run on Fridays', () => {
    const files = Object.fromEntries(Object.entries({
      'routes.txt': 'route_id,route_short_name,route_type\nN,N,1\n', 'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\na,A,50,10\nb,B,50.01,10\n',
      'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWD,1,1,1,1,1,0,0,20260101,20261231\nFR,0,0,0,0,1,0,0,20260101,20261231\n',
      'trips.txt': 'route_id,service_id,trip_id\nN,WD,d\nN,WD,e\nN,FR,f\nN,FR,noon\n', 'stop_times.txt': `trip_id,arrival_time,departure_time,stop_id,stop_sequence\n${[['d', '08'], ['e', '22'], ['f', '26'], ['noon', '12']].map(([id, x]) => `${id},${x}:00:00,${x}:00:00,a,1\n${id},${x}:02:00,${x}:02:00,b,2`).join('\n')}\n`,
    }).map(([k, v]) => [k, strToU8(v)]));
    const t = buildGtfs(readGtfs(zipSync(files)), ['N'], O).bundle.network.services[0].timetable!; expect(decodeDepartures(t.wk)).toEqual([480, 1320]); expect(decodeDepartures(t.fr!)).toEqual([1320, 1560]);
  });
  it('keeps a removed Christmas service empty, includes the final day and rejects later exceptions', () => {
    const files = {
      'routes.txt': 'route_id,route_short_name,route_type\nN,N,1',
      'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\na,A,50,10\nb,B,50.01,10',
      'feed_info.txt': 'feed_start_date,feed_end_date\n20261224,20261226',
      'calendar.txt': 'service_id,thursday,friday,saturday,start_date,end_date\nx,1,1,1,20261201,20261231',
      'calendar_dates.txt': 'service_id,date,exception_type\nx,20261225,2\nx,20261227,1',
      'trips.txt': 'route_id,service_id,trip_id\nN,x,n',
      'stop_times.txt': 'trip_id,departure_time,stop_id,stop_sequence\nn,25:10:00,a,1\nn,25:15:00,b,2',
    };
    const feed = readGtfs(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));
    const t = buildGtfs(feed, ['N'], O).bundle.network.services[0].timetable!;
    expect(t.dates).toEqual({ '20261224': '1510', '20261225': '', '20261226': '1510' });
    expect(t.su).toBe('');
  });
  it('takes the busiest day of a kind, with exceptions applied', () => {
    const cal = [{ service_id: 'a', wednesday: '1', start_date: '20260101', end_date: '20260131' }, { service_id: 'b', wednesday: '1', start_date: '20260201', end_date: '20260228' }], n = new Map([['a', 5], ['b', 9], ['c', 4]]);
    expect([...busiest(3, cal, [], n)]).toEqual(['b']); expect([...busiest(3, cal, [{ service_id: 'c', date: '20260204', exception_type: '1' }, { service_id: 'b', date: '20260211', exception_type: '2' }], n)].sort()).toEqual(['b', 'c']);
  });
  it('explains broken files', () => { expect(() => readGtfs(strToU8('nope'))).toThrow(/not a readable zip/); expect(() => readGtfs(zipSync({ 'stops.txt': strToU8('a') }))).toThrow(/routes.txt/); });
});
describe('OpenStreetMap import', () => {
  const node = (id: number, name: string, lat: number, lon: number, tags = {}) => ({ type: 'node', id, lat, lon, tags: { name, ...tags } }), rel = (id: number, tags: object, stops: number[], ways: number[] = []) => ({ type: 'relation', id, tags: { type: 'route', ...tags }, members: [...stops.map((ref) => ({ type: 'node', ref, role: 'stop' })), ...ways.map((ref) => ({ type: 'way', ref, role: '' }))] });
  const data = { elements: [node(1, 'Hafen', 50, 10, { railway: 'tram_stop' }), node(2, 'Hafen', 50.0003, 10, { railway: 'tram_stop' }), node(3, 'Markt', 50, 10.01, { railway: 'tram_stop', local_ref: '2' }), node(4, 'Markt', 50.0003, 10.01, { railway: 'tram_stop' }), node(5, 'Markt', 50.001, 10.0105, { railway: 'station', wheelchair: 'yes' }), node(6, 'Berg', 50.02, 10.02, { railway: 'station' }),
    { type: 'way', id: 9, tags: { railway: 'tram' }, geometry: [{ lat: 50, lon: 10 }, { lat: 49.999, lon: 10.005 }, { lat: 50, lon: 10.01 }] },
    rel(100, { route: 'tram', ref: '3', colour: '#e30613', operator: 'VB' }, [1, 3], [9]), rel(101, { route: 'tram', ref: '3', operator: 'VB' }, [4, 2]), rel(102, { route: 'subway', ref: 'U1', name: 'U1: Markt => Berg' }, [5, 6]), rel(103, { route: 'bus', ref: '7' }, [1, 3]), rel(104, { route: 'tram', ref: '9' }, [1])] };
  it('joins the two directions, keeps platforms and track, and leaves buses out', () => {
    const r = readOsm(data); expect(r.lines.map((l) => [l.ref, l.mode, l.routes.length])).toEqual([['U1', 'metro', 1], ['3', 'tram', 2]]); expect(r.skipped).toBe(2);
    const { bundle: b, issues, stats } = buildOsm(r.lines, O), n = b.network, tram = n.lines.find((l) => l.ref === '3')!; expect(stats).toMatchObject({ lines: 2, stations: 4, services: 4 }); expect(tram).toMatchObject({ mode: 'tram', color: '#e30613', operatorId: 'op-1' });
    const markt = n.stations.filter((s) => s.names.local === 'Markt'); expect(markt).toHaveLength(2); expect(markt[0].group).toBeTruthy(); expect(markt[0].group).toBe(markt[1].group); expect(n.transfers).toHaveLength(1); expect(markt.flatMap((s) => s.platforms.map((p) => p.ref)).filter(Boolean)).toEqual(['2']);
    expect(Object.keys(b.geometry.shapes)).toHaveLength(1); expect(issues.map((i) => i.message).join()).toContain('U1 is mapped in one direction only'); expect(validate(n).errors).toBe(0);
  });
  it('explains files that are something else', () => { expect(() => readOsm({ a: 1 })).toThrow(/not an Overpass answer/); expect(() => readOsm({ elements: [] })).toThrow(/No rail routes/); expect(osmQuery([10, 50])).toContain('49.865,9.790,50.135,10.210'); });
});
describe('portable JSON', () => {
  it('round-trips and refuses newer or broken files', () => {
    const b = bundleOf(cross()); expect(parseBundle(JSON.parse(JSON.stringify(b))).bundle).toEqual(b); expect(() => migrate({ network: { schemaVersion: 99 } })).toThrow(/schema 99/);
    const bad = JSON.parse(JSON.stringify(b)); bad.network.lines[0].color = 'blue'; expect(parseBundle(bad).issues[0].message).toContain('hex colour');
  });
});
describe('stop names from mappers', () => {
  it('takes platforms, directions and stop numbers out of names', () => {
    expect(splitStop('Camberwell Station, platform 1')).toEqual({ name: 'Camberwell Station', plat: '1' }); expect(splitStop('Atocha - Vía 8')).toEqual({ name: 'Atocha', plat: '8' }); expect(splitStop('Stop 57: Swan Street')).toEqual({ name: 'Swan Street', code: '57' });
    expect(splitStop('Museum District (northbound)').name).toBe('Museum District'); expect(splitStop('Sobieskiego 03')).toEqual({ name: 'Sobieskiego', plat: '3' }); for (const n of ['Platz der Republik', 'Gleisdreieck', 'Voie des Roses', 'Platform 8-9', 'Rue du 8 Mai']) expect(splitStop(n)).toEqual({ name: n });
  });
  it('joins numbered platforms but keeps numbered places', () => {
    const c = (name: string, x: number): { name: string; c: [number, number] } => ({ name, c: [x, 50] }), far = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]);
    expect(splitCalls([c('Richmond 4', 0), c('Richmond 7', 50)], far).map((x) => x.name)).toEqual(['Richmond', 'Richmond']); expect(splitCalls([c('Terminal 1', 0), c('Terminal 2', 50)], far).map((x) => x.name)).toEqual(['Terminal 1', 'Terminal 2']);
    expect(splitCalls([c('Lager 1', 0), c('Lager 2', 50)], far, [[0, 1]]).map((x) => x.name)).toEqual(['Lager 1', 'Lager 2']); expect(splitCalls([c('Nová Huť 2', 0)], far)[0].name).toBe('Nová Huť 2');
    expect(splitCalls([c('Plac Wilsona 12', 0), c('Plac Wilsona 13', 50)], far, [[0, 1]]).map((x) => x.name)).toEqual(['Plac Wilsona', 'Plac Wilsona']); expect(splitStop('Dywizjonu 303 04')).toEqual({ name: 'Dywizjonu 303', plat: '4' });
  });
});
