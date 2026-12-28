import type { Bundle, CatalogEntry, Mode, ModeCount, NetworkDoc } from './schema.ts';

/** Interchanges: places where a rider can change lines, counted once per connected group of stations. */
export function countInterchanges(net: NetworkDoc): number {
  const lines = new Map<string, Set<string>>();
  const open = new Set(net.lines.filter((l) => l.status === 'open' && !l.heritage && !l.night).map((l) => l.id));
  for (const s of net.services) if (open.has(s.lineId)) for (const x of s.stations) lines.set(x, (lines.get(x) ?? new Set()).add(s.lineId));
  const p = new Map([...lines.keys()].map((k) => [k, k])), find = (k: string): string => (p.get(k) === k ? k : find(p.get(k)!));
  for (const t of net.transfers) if (p.has(t.from) && p.has(t.to)) p.set(find(t.from), find(t.to));
  const g = new Map<string, Set<string>>();
  for (const [k, l] of lines) { const r = find(k), s = g.get(r) ?? new Set(); l.forEach((x) => s.add(x)); g.set(r, s); }
  return [...g.values()].filter((s) => s.size > 1).length;
}
const ORDER: Mode[] = ['metro', 'light_rail', 'tram', 'commuter', 'monorail', 'people_mover'];
/** Lines count once each. Heritage and night lines are counted apart, so that the headline figure is the daytime network. */
export function catalogEntry(b: Pick<Bundle, 'network'>, updated: string): CatalogEntry {
  const n = b.network, open = n.lines.filter((l) => l.status === 'open'), regular = open.filter((l) => !l.heritage && !l.night), main = regular.length ? regular : open, mode = new Map(main.map((l) => [l.id, l.mode]));
  const at = new Map<Mode, Set<string>>(); for (const s of n.services) { const m = mode.get(s.lineId); if (m) { const x = at.get(m) ?? new Set(); s.stations.forEach((y) => x.add(y)); at.set(m, x); } }
  const modes = ORDER.filter((m) => main.some((l) => l.mode === m)), byMode: Partial<Record<Mode, ModeCount>> = {};
  for (const m of modes) byMode[m] = { lines: main.filter((l) => l.mode === m).length, stations: at.get(m)?.size ?? 0 };
  return {
    id: n.id, city: n.city, country: n.country, names: n.names, aliases: n.aliases, center: n.center, ...(n.population && { population: n.population }),
    modes, colors: [...new Set(main.map((l) => l.color))].slice(0, 24), operators: n.operators.map((o) => o.name).slice(0, 12), ...(n.opened && { opened: n.opened }),
    counts: { lines: main.length, stations: n.stations.filter((s) => s.status === 'open').length, interchanges: countInterchanges(n), services: n.services.length, heritage: open.filter((l) => l.heritage).length, night: open.filter((l) => l.night).length },
    byMode, coverage: n.coverage, publishedTimes: n.segments.length ? +(n.segments.filter((s) => s.basis === 'published').length / n.segments.length).toFixed(3) : 0,
    timetable: n.services.some((s) => s.timetable && (s.timetable.wk || s.timetable.sa || s.timetable.su)), updated,
  };
}
