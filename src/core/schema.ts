/**
 * Nox Urban Rail network schema, version 2. Version 1 is Nox Metro's; migrate() reads it.
 *
 * Four concerns are kept apart on purpose:
 *   NetworkDoc   what exists: lines, stations, ordered services, transfers, provenance
 *   GeometryDoc  where the track runs on the ground
 *   LayoutDoc    how the schematic diagram is drawn
 *   routing      derived at run time from NetworkDoc only (see routing.ts)
 *
 * docs/DATA-MODEL.md documents every field. Bump SCHEMA_VERSION and add a step to migrate() on breaking changes.
 */
import { z } from 'zod';

export const SCHEMA_VERSION = 2;

export const id = z.string().min(1).max(120).regex(/^[A-Za-z0-9._:~-]+$/, 'Use letters, digits and . _ : ~ - only');
/** `local` is the name on the station signs; other keys are BCP 47 language codes. */
export const Names = z.object({ local: z.string() }).catchall(z.string());
export type Names = z.infer<typeof Names>;

export const Mode = z.enum(['metro', 'light_rail', 'tram', 'commuter', 'monorail', 'people_mover']);
export type Mode = z.infer<typeof Mode>;
export const Status = z.enum(['open', 'construction', 'planned', 'closed']);
export type Status = z.infer<typeof Status>;
export const Basis = z.enum(['published', 'estimated', 'manual']);
export type Basis = z.infer<typeof Basis>;
export const LonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
export type LonLat = z.infer<typeof LonLat>;
export const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a six-digit hex colour, for example #0f3f93');

export const Operator = z.object({ id, name: z.string(), url: z.string().optional() });

export const Line = z.object({
  id,
  /** Short public code, for example "4" or "U2". Falls back to the name when the operator uses none. */
  ref: z.string(),
  names: Names,
  mode: Mode,
  status: Status.default('open'),
  color: Color,
  /** True when the operator colour was unknown and one was assigned from the Nox palette. */
  colorAssigned: z.boolean().optional(),
  style: z.enum(['solid', 'cased', 'dashed']).default('solid'),
  operatorId: id.optional(),
  /** Heritage or seasonal service: shown on request. The planner takes it only when asked to, or when nothing else connects the two stations. */
  heritage: z.boolean().optional(),
  /** Runs at night only. Drawn on request, so that night routes do not clutter the daytime diagram. */
  night: z.boolean().optional(),
  /** What the operator calls it when the mode alone would mislead, for example "Stadtbahn" or "Tram-train". */
  kind: z.string().max(60).optional(),
  loop: z.boolean().optional(),
  openingHours: z.string().optional(),
  headwaySec: z.number().positive().optional(),
  headwayBasis: Basis.optional(),
  opened: z.string().optional(),
  sourceIds: z.array(z.string()).default([]),
  notes: z.string().optional(),
});
export type Line = z.infer<typeof Line>;

export const Entrance = z.object({
  coord: LonLat, ref: z.string().optional(), name: z.string().optional(), wheelchair: z.enum(['yes', 'limited', 'no']).optional(),
});
/** One place where trains stop inside a station: a tram stop per direction, or a numbered platform. */
export const Platform = z.object({ id, ref: z.string().optional(), coord: LonLat, wheelchair: z.enum(['yes', 'limited', 'no']).optional() });
export type Platform = z.infer<typeof Platform>;
export const Station = z.object({
  id,
  names: Names,
  altNames: z.array(z.string()).default([]),
  coord: LonLat,
  /** Set when nobody has confirmed the position: it was read off the diagram or placed between neighbours. */
  coordBasis: z.enum(['estimated']).optional(),
  status: Status.default('open'),
  opened: z.string().optional(),
  code: z.string().optional(),
  /** Step-free access. "unknown" is a real answer: the source does not say. */
  wheelchair: z.enum(['yes', 'limited', 'no', 'unknown']).default('unknown'),
  accessibilitySource: z.string().optional(),
  entrances: z.array(Entrance).default([]),
  platforms: z.array(Platform).default([]),
  /** Stations with the same group are one place to a rider, for example a tram stop outside a metro station. */
  group: id.optional(),
  /** Time to change between two lines that both call at this station. */
  interchangeSec: z.number().nonnegative().optional(),
  interchangeBasis: Basis.optional(),
  openingHours: z.string().optional(),
  address: z.string().optional(),
  website: z.string().optional(),
  wikidata: z.string().optional(),
  sourceIds: z.array(z.string()).default([]),
  notes: z.string().optional(),
});
export type Station = z.infer<typeof Station>;

/**
 * Scheduled departures from the first stop on a typical weekday, Saturday and Sunday, in local time. Each day is a compact
 * list: minutes after midnight for the first departure, then the gaps, with repeats written as "gap x count". "300,10x6,8"
 * is 5:00, then every 10 minutes six times, then 8 minutes later. Values past 1440 belong to the night after. An empty
 * string means that the service does not run that day. See src/core/timetable.ts.
 */
const Departures = z.string().regex(/^(\d+(x\d+)?(,\d+(x\d+)?)*)?$/);
export const Timetable = z.object({ wk: Departures, sa: Departures, su: Departures, /** Friday from 21:00 and the night after, only where it differs from the other weekdays. */ fr: Departures.optional(), dates: z.record(z.string().regex(/^\d{8}$/), Departures).optional(), source: z.string(), /** Built from a published headway, so the exact minutes are not promised. */ headway: z.boolean().optional(),
  /** These trains take this many times the usual running time of the line, 1 when missing. */ pace: z.number().min(0.4).max(3).optional() });
export type Timetable = z.infer<typeof Timetable>;
/** One directed run of trains: the ordered stations a service calls at. Two directions are two services. */
export const Service = z.object({
  id,
  lineId: id,
  stations: z.array(id).min(2),
  status: Status.default('open'),
  headsign: z.string().optional(),
  /** A few trips a day, such as a first train that starts halfway. The planner uses it; the diagram and lists of termini do not. */
  minor: z.boolean().optional(),
  /** Platform or stop position for each call, '' where the source does not say. Same length as stations. */
  platforms: z.array(z.string()).optional(),
  /** Published departures. A service without a timetable is assumed to run at the line's usual frequency. */
  timetable: Timetable.optional(),
  sourceIds: z.array(z.string()).default([]),
});
export type Service = z.infer<typeof Service>;

/** Running time between two consecutive calls. Directed; when the reverse is missing the forward value is used. */
export const Segment = z.object({
  lineId: id, from: id, to: id,
  seconds: z.number().positive(),
  meters: z.number().nonnegative().optional(),
  basis: Basis,
  source: z.string().optional(),
});
export type Segment = z.infer<typeof Segment>;

/** A walk between two different stations. */
export const Transfer = z.object({
  from: id, to: id,
  seconds: z.number().nonnegative(),
  meters: z.number().nonnegative().optional(),
  basis: Basis,
  kind: z.enum(['in-station', 'street']).default('in-station'),
  /** "mapped": the source states the link. "inferred": same name and close by, so Nox Urban Rail proposed it. */
  evidence: z.enum(['mapped', 'inferred', 'manual']).default('mapped'),
  wheelchair: z.enum(['yes', 'limited', 'no', 'unknown']).default('unknown'),
  source: z.string().optional(),
});
export type Transfer = z.infer<typeof Transfer>;

export const Source = z.object({
  id: z.string(), title: z.string(), url: z.string().optional(), license: z.string().optional(),
  retrieved: z.string().optional(), note: z.string().optional(),
});
export type Source = z.infer<typeof Source>;

export const Coverage = z.object({
  /**
   * validated: stations and links agree with the operator's own timetable feed, an independent source.
   * checked:   every automatic check passes, but nothing independent of OpenStreetMap confirms the routes.
   * partial:   usable, with at least one failed check. missing: known to exist, no usable data.
   */
  status: z.enum(['validated', 'checked', 'partial', 'missing']),
  checks: z.array(z.object({ id: z.string(), ok: z.boolean(), text: z.string() })).default([]),
  gaps: z.array(z.string()).default([]),
  updated: z.string().optional(),
});
export type Coverage = z.infer<typeof Coverage>;

export const NetworkDoc = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id,
  city: Names,
  /** ISO 3166-1 alpha-2 */
  country: z.string().length(2),
  timezone: z.string().optional(),
  population: z.number().optional(),
  names: Names,
  aliases: z.array(z.string()).default([]),
  center: LonLat,
  website: z.string().optional(),
  opened: z.string().optional(),
  operators: z.array(Operator).default([]),
  lines: z.array(Line),
  stations: z.array(Station),
  services: z.array(Service),
  segments: z.array(Segment).default([]),
  transfers: z.array(Transfer).default([]),
  sources: z.array(Source).default([]),
  coverage: Coverage,
});
export type NetworkDoc = z.infer<typeof NetworkDoc>;

/**
 * Physical track between two neighbouring stations, encoded with the precision-5 polyline algorithm. `*|from|to` (from < to)
 * is track that every line on that hop shares; `lineId|from|to` overrides it where a line runs somewhere else. Look up with shapeOf().
 */
export const GeometryDoc = z.object({ schemaVersion: z.literal(SCHEMA_VERSION), networkId: id, shapes: z.record(z.string(), z.string()) });
export type GeometryDoc = z.infer<typeof GeometryDoc>;

export const XY = z.tuple([z.number(), z.number()]);
export type XY = z.infer<typeof XY>;
export const LayoutNode = z.object({ id, stations: z.array(id).min(1), x: z.number(), y: z.number(), pinned: z.boolean().optional() });
export type LayoutNode = z.infer<typeof LayoutNode>;
/** `lines` are the ids drawn along the edge; `points` are bends strictly between the two nodes. */
export const LayoutEdge = z.object({ a: id, b: id, lines: z.array(id).min(1), points: z.array(XY).default([]), curved: z.boolean().optional(),
  /** Bends were placed by hand, so moving a station leaves them alone. */ manual: z.boolean().optional() });
export type LayoutEdge = z.infer<typeof LayoutEdge>;
export const LayoutLabel = z.object({
  dx: z.number(), dy: z.number(), anchor: z.enum(['start', 'middle', 'end']), lines: z.number().int().min(1).optional(), pinned: z.boolean().optional(),
});
export type LayoutLabel = z.infer<typeof LayoutLabel>;
export const LayoutDoc = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION), networkId: id,
  origin: z.enum(['generated', 'refined']).default('generated'),
  nodes: z.array(LayoutNode), edges: z.array(LayoutEdge), labels: z.record(z.string(), LayoutLabel).default({}),
});
export type LayoutDoc = z.infer<typeof LayoutDoc>;

/** Everything needed to show, route and edit one network. This is also the portable export format. */
export const Bundle = z.object({ network: NetworkDoc, geometry: GeometryDoc, layout: LayoutDoc });
export type Bundle = z.infer<typeof Bundle>;

export interface ModeCount { lines: number; stations: number }
export interface CatalogEntry {
  id: string; city: Names; country: string; names: Names; aliases: string[]; center: LonLat; population?: number;
  modes: Mode[]; colors: string[]; operators: string[]; opened?: string;
  counts: { lines: number; stations: number; interchanges: number; services: number; heritage: number; night: number };
  byMode: Partial<Record<Mode, ModeCount>>;
  coverage: Coverage; publishedTimes: number; timetable: boolean; updated: string;
}

export const segKey = (lineId: string, a: string, b: string) => (a < b ? `${lineId}|${a}|${b}` : `${lineId}|${b}|${a}`);
export const shapeOf = (g: Pick<GeometryDoc, 'shapes'> | null | undefined, lineId: string, a: string, b: string): string | undefined => g?.shapes[segKey(lineId, a, b)] ?? g?.shapes[segKey('*', a, b)];

/** Bring an older export, including one from Nox Metro, up to the current schema. */
export function migrate(raw: unknown): unknown {
  const v = raw as { schemaVersion?: number; network?: Record<string, unknown>; geometry?: Record<string, unknown>; layout?: Record<string, unknown> } | null;
  const n = (v?.network?.schemaVersion as number | undefined) ?? v?.schemaVersion;
  if (n !== undefined && n > SCHEMA_VERSION) throw new Error(`This file uses schema ${n}, but this version of Nox Urban Rail reads up to ${SCHEMA_VERSION}. Update Nox Urban Rail first.`);
  if (n !== 1) return raw;
  const up = (d: Record<string, unknown>) => {
    const c = d.coverage as { status?: string } | undefined;
    return { ...d, schemaVersion: SCHEMA_VERSION, ...(c && { coverage: { ...c, status: c.status === 'verified' ? 'checked' : c.status } }) };
  };
  return v!.network ? { ...v, network: up(v!.network), ...(v!.geometry && { geometry: up(v!.geometry) }), ...(v!.layout && { layout: up(v!.layout) }) } : up(v as Record<string, unknown>);
}
