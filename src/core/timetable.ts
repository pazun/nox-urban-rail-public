/** Compact departure lists and the calendar they belong to. */
import type { Service, Timetable } from './schema.ts';

export type DayKind = 'wk' | 'sa' | 'su';

export function encodeDepartures(min: number[]): string {
  const t = [...new Set(min)].sort((a, b) => a - b), out: string[] = [];
  if (!t.length) return '';
  out.push(String(t[0]));
  for (let i = 1; i < t.length;) { const g = t[i] - t[i - 1]; let n = 1; while (i + n < t.length && t[i + n] - t[i + n - 1] === g) n++; out.push(n > 1 ? `${g}x${n}` : String(g)); i += n; }
  return out.join(',');
}
const memo = new Map<string, number[]>();
export function decodeDepartures(s: string): number[] {
  if (!s) return [];
  const had = memo.get(s); if (had) return had;
  const out: number[] = []; let t = 0;
  s.split(',').forEach((p, i) => { const [g, n] = p.split('x').map(Number); if (!i) { t = g; out.push(t); } else for (let k = 0; k < (n || 1); k++) out.push((t += g)); });
  if (memo.size > 4000) memo.clear();
  memo.set(s, out);
  return out;
}
/** The day after or before, in terms of the three day kinds the timetables know. Public holidays are not known. */
export const dayKind = (dow: number): DayKind => (dow === 6 ? 'sa' : dow === 0 ? 'su' : 'wk');

/** Local wall-clock time in a city: day of week, minutes after midnight, date. */
export function localTime(tz: string | undefined, at = new Date()): { dow: number; min: number; date: string } {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz ?? 'UTC', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value]));
    return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), min: +p.hour * 60 + +p.minute, date: `${p.year}-${p.month}-${p.day}` };
  } catch { return localTime('UTC', at); }
}
/** From this minute on, Friday can have a timetable of its own: many cities run trains all night before Saturday. */
export const FRIDAY_NIGHT = 1260;
/** All departures of the service day `dow`. */
const dayOf = (t: Timetable, dow: number): number[] => { const d = decodeDepartures(t[dayKind(dow)]); return dow === 5 && t.fr !== undefined ? [...d.filter((x) => x < FRIDAY_NIGHT), ...decodeDepartures(t.fr)] : d; };
/** Departures that matter for a trip starting on day `dow`: yesterday's night service, today, and tomorrow morning. */
export function departuresAround(t: Timetable, dow: number, date?: string, lookback = 0): number[] {
  // A dated feed is authoritative, including empty days. Shift civil dates in UTC
  // so a daylight saving transition cannot move the lookup to the wrong day.
  const day = (offset: number) => {
    if (!date || !t.dates) return dayOf(t, (dow + offset + 7) % 7);
    const d = new Date(date + 'T00:00:00Z');
    if (!Number.isFinite(d.getTime())) return [];
    d.setUTCDate(d.getUTCDate() + offset);
    return decodeDepartures(t.dates[d.toISOString().slice(0, 10).replace(/-/g, '')] ?? '');
  };
  const yesterday = day(-1).filter((x) => x >= 1440 - lookback).map((x) => x - 1440);
  const tomorrow = day(1).filter((x) => x < 720).map((x) => x + 1440);
  return [...new Set([...yesterday, ...day(0), ...tomorrow])].sort((a, b) => a - b);
}
/** First and last departure and the usual daytime gap, for station and line pages. */
export function summary(s: Service, k: DayKind): { first: number; last: number; trips: number; gap: number | null } | null {
  const d = s.timetable ? decodeDepartures(s.timetable[k]) : []; if (!d.length) return null;
  const mid = d.filter((x) => x >= 600 && x < 960);
  return { first: d[0], last: d.at(-1)!, trips: d.length, gap: mid.length > 3 ? Math.round((mid.at(-1)! - mid[0]) / (mid.length - 1)) : null };
}
export const clock = (min: number): string => `${String(Math.floor((min / 60) % 24)).padStart(2, '0')}:${String(Math.floor(min % 60)).padStart(2, '0')}`;
