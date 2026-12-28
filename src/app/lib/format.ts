import type { CatalogEntry, Line, Mode, Names, NetworkDoc, Station } from '@core/schema.ts';
import { pickName } from '@core/text.ts';

export const mins = (sec: number) => Math.max(1, Math.round(sec / 60));
export function duration(sec: number): string { const m = mins(sec); return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`; }
export const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
export const MODE: Record<Mode, string> = { metro: 'Metro', light_rail: 'Light rail', tram: 'Tram', commuter: 'Suburban rail', monorail: 'Monorail', people_mover: 'People mover' };
/** "Line 4", "Circle line", "Piccadilly": the operator name when there is one, otherwise the code. */
export function lineName(l: Line, lang: string): string {
  const n = pickName(l.names, lang);
  if (!n || n === l.ref) return /^[\w\p{N}]{1,4}$/u.test(l.ref) ? `Line ${l.ref}` : l.ref;
  return n;
}
export const cityName = (e: { city: Names }, lang = 'en') => pickName(e.city, lang);
export const secondName = (n: Names, shown: string) => (n.local && n.local !== shown ? n.local : null);
export const systemSummary = (e: CatalogEntry) => `${plural(e.counts.lines, 'line')}, ${plural(e.counts.stations, 'station')}`;
export function date(s?: string): string { if (!s) return ''; const d = new Date(s.length === 4 ? `${s}-06-01` : s.length === 7 ? `${s}-15` : s); return Number.isNaN(+d) ? s : s.length === 4 ? s : d.toLocaleDateString('en-GB', { day: s.length > 7 ? 'numeric' : undefined, month: 'long', year: 'numeric' }); }
export const distance = (m: number) => (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

/** Languages with station names for at least a quarter of the network. */
export function labelLanguages(net: NetworkDoc): string[] {
  const c = new Map<string, number>();
  for (const s of net.stations) for (const k of Object.keys(s.names)) if (k !== 'local') c.set(k, (c.get(k) ?? 0) + 1);
  return [...c].filter(([k, n]) => k !== 'en' && k.length <= 3 && n >= net.stations.length / 4).map(([k]) => k).sort();
}
const ln = new Intl.DisplayNames(['en'], { type: 'language' });
export const languageName = (k: string) => { try { return ln.of(k) ?? k; } catch { return k; } };
export const termini = (net: NetworkDoc, lineId: string): string[] => {
  const deg = new Map<string, Set<string>>();
  for (const s of net.services) if (s.lineId === lineId) for (let i = 1; i < s.stations.length; i++) { const [a, b] = [s.stations[i - 1], s.stations[i]]; deg.set(a, (deg.get(a) ?? new Set()).add(b)); deg.set(b, (deg.get(b) ?? new Set()).add(a)); }
  const ends = new Set(net.services.filter((s) => !s.minor && s.lineId === lineId && s.stations[0] !== s.stations.at(-1)).flatMap((s) => [s.stations[0], s.stations.at(-1)!]));
  // Trams often turn on a loop, so the place where they turn can have two neighbours.
  const real = [...ends].filter((s) => deg.get(s)!.size === 1); return real.length > 1 ? real : [...ends].slice(0, 4);
};
/** Stations of a line in riding order: the longest service first, then what branches add. */
export function lineRuns(net: NetworkDoc, lineId: string): string[][] {
  const own = net.services.filter((s) => s.lineId === lineId).sort((a, b) => b.stations.length - a.stations.length), seen = new Set<string>(), out: string[][] = [];
  for (const s of own) {
    let run: string[] = [], added = false; const flush = () => { if (added && run.length > 1) out.push(run); run = []; added = false; };
    s.stations.forEach((id, i) => { if (!seen.has(id)) { if (!run.length && i) run.push(s.stations[i - 1]); run.push(id); added = true; } else if (added) { run.push(id); flush(); } });
    flush(); s.stations.forEach((x) => seen.add(x));
  }
  return out;
}
export const byRef = (a: Line, b: Line) => { const na = parseInt(a.ref), nb = parseInt(b.ref); return (Number.isNaN(na) ? 1e6 : na) - (Number.isNaN(nb) ? 1e6 : nb) || a.ref.localeCompare(b.ref, 'en', { numeric: true }); };
export const osmLink = (s: Station) => `https://www.openstreetmap.org/?mlat=${s.coord[1]}&mlon=${s.coord[0]}#map=17/${s.coord[1]}/${s.coord[0]}`;
