/**
 * Spreadsheet import: one row per stop, in riding order. Columns are matched by name and can be remapped by the user.
 * docs/EDITOR.md describes the format, and samples/ holds a working file.
 */
import { emptyBundle } from '../editor/ops.ts';
import { contrast } from '../palette.ts';
import type { Bundle, Line, LonLat, Names, NetworkDoc, Service, Station } from '../schema.ts';
import { fold } from '../text.ts';
import { assignedColor, centerOf, fillTimes, inferTransfers, modeOf, slug, uniqueId, type ImportIssue, type ImportResult } from './build.ts';
import { parseCsv } from './csv.ts';

export const FIELDS = {
  line: { label: 'Line code', need: true, like: ['line', 'line_ref', 'route', 'line code', 'ref'] }, station: { label: 'Station name', need: true, like: ['station', 'station_name', 'name', 'stop', 'stop_name'] },
  lat: { label: 'Latitude', need: true, like: ['lat', 'latitude', 'stop_lat', 'y'] }, lon: { label: 'Longitude', need: true, like: ['lon', 'lng', 'long', 'longitude', 'stop_lon', 'x'] },
  order: { label: 'Order on the line', need: false, like: ['order', 'sequence', 'seq', 'position', 'index'] }, service: { label: 'Branch or service', need: false, like: ['service', 'branch', 'pattern'] },
  station_id: { label: 'Station id', need: false, like: ['station_id', 'stop_id', 'id'] }, name_en: { label: 'English name', need: false, like: ['name_en', 'english', 'station_en', 'en'] },
  line_name: { label: 'Line name', need: false, like: ['line_name', 'route_name'] }, color: { label: 'Line colour', need: false, like: ['color', 'colour', 'line_color', 'hex'] }, mode: { label: 'Type', need: false, like: ['mode', 'type'] },
  minutes: { label: 'Minutes to next stop', need: false, like: ['minutes', 'minutes_to_next', 'time_to_next', 'run_min'] }, oneway: { label: 'One direction only', need: false, like: ['oneway', 'one_way'] }, wheelchair: { label: 'Step-free access', need: false, like: ['wheelchair', 'step_free', 'accessible'] },
} as const;
export type Field = keyof typeof FIELDS;
export type Mapping = Partial<Record<Field, string>>;
export function guessMapping(columns: string[]): Mapping {
  const m: Mapping = {}, left = new Set(columns);
  for (const [f, d] of Object.entries(FIELDS)) for (const l of d.like) { const c = [...left].find((x) => fold(x) === fold(l)); if (c) { m[f as Field] = c; left.delete(c); break; } }
  return m;
}
export function readTable(text: string): { columns: string[]; rows: Record<string, string>[] } { const rows = parseCsv(text); return { columns: rows.length ? Object.keys(rows[0]) : [], rows }; }

export function importTable(rows: Record<string, string>[], map: Mapping, o: { id: string; city: Names; country: string; source?: string; sourceUrl?: string }): ImportResult {
  const issues: ImportIssue[] = [], get = (r: Record<string, string>, f: Field) => (map[f] ? (r[map[f]!] ?? '').trim() : '');
  const missing = (Object.keys(FIELDS) as Field[]).filter((f) => FIELDS[f].need && !map[f]);
  if (missing.length) issues.push({ severity: 'error', message: `Choose a column for: ${missing.map((f) => FIELDS[f].label).join(', ')}.` });
  const stations: (Station & { bare?: boolean })[] = [], byKey = new Map<string, Station>(), sid = new Set<string>(), lid = new Set<string>(), lines = new Map<string, Line>(), runs = new Map<string, { line: string; oneway: boolean; stops: { id: string; order: number; min: number }[] }>();
  rows.forEach((r, i) => {
    const row = i + 2, ref = get(r, 'line'), name = get(r, 'station'); if (!ref || !name) { issues.push({ severity: 'error', row, message: `Row ${row} has no ${ref ? 'station name' : 'line code'} and was skipped.` }); return; }
    let l = lines.get(ref);
    if (!l) {
      let c = get(r, 'color'); if (/^[0-9a-f]{6}$/i.test(c)) c = `#${c}`; const ok = /^#[0-9a-f]{6}$/i.test(c);
      if (c && !ok) issues.push({ severity: 'warning', row, message: `Row ${row}: "${c}" is not a hex colour like #0f3f93, so line ${ref} got a stand-in colour.` });
      if (ok && contrast(c, '#ffffff') < 1.2) issues.push({ severity: 'warning', row, message: `Line ${ref} is almost white. It is drawn darker on paper.` });
      l = { id: uniqueId(slug(ref) || 'line', lid), ref, names: { local: get(r, 'line_name') || ref }, mode: modeOf(get(r, 'mode')), status: 'open', style: 'solid', color: ok ? c.toLowerCase() : assignedColor(lines.size), ...(!ok && { colorAssigned: true }), sourceIds: ['import'] }; lines.set(ref, l);
    }
    const num = (s: string) => (s === '' ? NaN : Number(s.replace(',', '.'))), lat = num(get(r, 'lat')), lon = num(get(r, 'lon')), good = Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
    const key = get(r, 'station_id') || fold(name); let s = byKey.get(key);
    if (!s) {
      s = { id: uniqueId(slug(get(r, 'station_id') || get(r, 'name_en') || name) || 'st', sid), names: { local: name, ...(get(r, 'name_en') && { en: get(r, 'name_en') }) }, altNames: [], coord: good ? [lon, lat] : [0, 0], ...(!good && { coordBasis: 'estimated' as const }), status: 'open', wheelchair: /^(yes|1|true)$/i.test(get(r, 'wheelchair')) ? 'yes' : /^(no|0|false)$/i.test(get(r, 'wheelchair')) ? 'no' : /^limited$/i.test(get(r, 'wheelchair')) ? 'limited' : 'unknown', entrances: [], platforms: [], sourceIds: ['import'] };
      byKey.set(key, s); stations.push(s); if (!good) issues.push({ severity: 'warning', row, message: `Row ${row}: ${name} has no usable coordinates. It is placed between its neighbours until you set them.` });
    } else if (good && s.coordBasis) { s.coord = [lon, lat]; delete s.coordBasis; }
    const k = `${ref}|${get(r, 'service')}`, run = runs.get(k) ?? { line: l.id, oneway: false, stops: [] }; run.oneway ||= /^(yes|1|true)$/i.test(get(r, 'oneway'));
    const order = num(get(r, 'order')), min = num(get(r, 'minutes')); run.stops.push({ id: s.id, order: Number.isFinite(order) ? order : run.stops.length + 1, min: min > 0 ? min : NaN }); runs.set(k, run);
  });
  const services: Service[] = [], segments: NetworkDoc['segments'] = [], seen = new Set<string>(), st = new Map(stations.map((s) => [s.id, s]));
  for (const run of runs.values()) {
    const stops = [...run.stops].sort((a, b) => a.order - b.order).filter((s, i, a) => !i || a[i - 1].id !== s.id), ids = stops.map((s) => s.id), ref = [...lines.values()].find((l) => l.id === run.line)!.ref;
    if (ids.length < 2) { issues.push({ severity: 'error', message: `Line ${ref} has a service with only one stop. It was left out.` }); continue; }
    const base = services.filter((s) => s.lineId === run.line).length; services.push({ id: `${run.line}:${base + 1}`, lineId: run.line, stations: ids, status: 'open', sourceIds: ['import'] });
    if (!run.oneway) services.push({ id: `${run.line}:${base + 2}`, lineId: run.line, stations: [...ids].reverse(), status: 'open', sourceIds: ['import'] });
    for (let i = 1; i < stops.length; i++) if (stops[i - 1].min) for (const [a, b] of run.oneway ? [[ids[i - 1], ids[i]]] : [[ids[i - 1], ids[i]], [ids[i], ids[i - 1]]]) { const k = `${run.line}|${a}|${b}`; if (!seen.has(k)) { seen.add(k); segments.push({ lineId: run.line, from: a, to: b, seconds: Math.round(stops[i - 1].min * 60), basis: o.source ? 'published' : 'manual', source: o.source ? 'import' : undefined }); } }
    // Stations without coordinates go between the nearest neighbours that have them.
    ids.forEach((id, i) => { const s = st.get(id)!; if (s.coordBasis !== 'estimated') return; const f = (d: number) => { for (let k = i + d; k >= 0 && k < ids.length; k += d) if (!st.get(ids[k])!.coordBasis) return [k, st.get(ids[k])!.coord] as [number, LonLat]; return null; }, p = f(-1), q = f(1); if (p && q) { const t = (i - p[0]) / (q[0] - p[0]); s.coord = [+(p[1][0] + (q[1][0] - p[1][0]) * t).toFixed(6), +(p[1][1] + (q[1][1] - p[1][1]) * t).toFixed(6)]; } else if (p || q) { const [k, c] = (p ?? q)!; s.coord = [+(c[0] + 0.006 * (i - k)).toFixed(6), c[1]]; } });
  }
  const b: Bundle = emptyBundle({ id: o.id, city: o.city, country: o.country, center: centerOf(stations.filter((s) => !s.coordBasis)) });
  b.network = fillTimes({ ...b.network, lines: [...lines.values()], stations, services, segments, transfers: inferTransfers(stations, []), sources: [{ id: 'import', title: o.source || 'Spreadsheet import', url: o.sourceUrl || undefined, license: 'Set the licence of this source', retrieved: new Date().toISOString().slice(0, 10) }] });
  return { bundle: b, issues, stats: { lines: lines.size, stations: stations.length, services: services.length, publishedTimes: segments.length } };
}
