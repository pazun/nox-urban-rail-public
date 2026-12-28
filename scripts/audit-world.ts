// Worldwide reproducible structural inventory and verification ledger.
// Run: node --import tsx scripts/audit-world.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { unpackNetwork } from '../src/core/pack.ts';
import type { CatalogEntry, GeometryDoc, LayoutDoc } from '../src/core/schema.ts';
import { shapeOf } from '../src/core/schema.ts';
import { buildScene } from '../src/core/layout/render.ts';
import { stationFeatures } from '../src/app/map/geodata.ts';
import { hiddenLines, readView } from '../src/app/lib/view.ts';
import { validate } from '../src/core/validate.ts';
import { buildCoverageUpdates } from './build-coverage-updates.ts';

const read = <T>(path: string): T => JSON.parse(readFileSync('data/' + path + '.json', 'utf8'));
const write = (path: string, text: string) => writeFileSync('data/' + path, text);
const catalog = read<CatalogEntry[]>('catalog');
const ledger = existsSync('data/catalog/world-audit-ledger.json')
  ? read<Record<string, Verification>>('catalog/world-audit-ledger') : {};
const baselinePath = 'catalog/world-inventory-baseline';
const baseline = existsSync('data/' + baselinePath + '.json') ? read<Record<string, Metrics>>(baselinePath) : {};

interface Metrics {
  lines: number; openLines: number; linesByMode: Record<string, number>;
  services: number; openServices: number;
  stationRecords: number; openStations: number; servedStations: number; complexes: number;
  lineStationInstances: number; geoStations: number; diagramStations: number;
  transfers: number; missingShapes: number; hiddenLines: number;
}
interface Verification {
  level: 'automated-inventory' | 'authoritative-sampled' | 'line-by-line-verified' | 'corrected' | 'blocked';
  status: 'inventoried' | 'sampled' | 'verified' | 'corrected' | 'blocked';
  date: string;
  sources: { title: string; url: string; retrieved: string; note?: string }[];
  notes: string;
  changes?: { before: Partial<Metrics>; after: Partial<Metrics>; detail: string };
}
interface Entry extends Metrics {
  id: string; country: string; city: string; modes: string[];
  catalog: { modes: string[]; lines: number; stations: number; services: number; interchanges: number; coverage: string; updated: string; timetable: boolean };
  hiddenByFlags: { night: number; heritage: number };
  failedChecks: string[]; checks: { id: string; ok: boolean; text: string }[];
  validation: { errors: number; warnings: number; warnCodes: Record<string, number>; errorCodes: Record<string, number> };
  gaps: string[];
  sources: { title: string; url: string; retrieved: string; license?: string }[];
  flags: string[];
  priority: number;
  baseline?: Metrics;
  verification: Verification;
}

const countryName = (cc: string) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(cc) ?? cc; } catch { return cc; } };

const entries: Entry[] = [];
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

for (const c of [...catalog].sort((a, b) => a.id.localeCompare(b.id))) {
  const n = unpackNetwork(read<any>('networks/' + c.id));
  const geo = read<GeometryDoc>('geometry/' + c.id);
  const layout = read<LayoutDoc>('layouts/' + c.id);
  const view = readView(new URLSearchParams());
  const hide = hiddenLines(n, view, []);
  const symbols = buildScene(n, layout, { hide }).symbols;
  const features = stationFeatures(n, 'local', hide, 'all').features.filter((f) => f.properties?.open && f.properties.palette.length);
  const featuresAll = stationFeatures(n, 'local', new Set(), 'all').features.filter((f) => f.properties?.open);
  const stations = new Map(n.stations.map((s) => [s.id, s]));
  const openLines = n.lines.filter((l) => l.status === 'open');
  const regularLines = openLines.filter((l) => !l.heritage && !l.night);
  const mainLines = regularLines.length ? regularLines : openLines;
  const openLineIds = new Set(openLines.map((l) => l.id));
  const openServices = n.services.filter((s) => s.status === 'open');
  const services = openServices.filter((s) => openLineIds.has(s.lineId));
  const served = new Set(services.flatMap((s) => s.stations).filter((x) => stations.get(x)?.status === 'open'));
  const complexes = new Set([...served].map((x) => stations.get(x)?.group ? 'group:' + stations.get(x)!.group : 'id:' + x));
  let instances = 0;
  const linesByMode: Record<string, number> = {};
  for (const l of n.lines) if (l.status === 'open') linesByMode[l.mode] = (linesByMode[l.mode] ?? 0) + 1;
  const lineCalls: Record<string, number> = {};
  for (const l of n.lines) {
    const ids = new Set(services.filter((s) => s.lineId === l.id).flatMap((s) => s.stations).filter((x) => served.has(x)));
    lineCalls[l.id] = ids.size; instances += ids.size;
  }
  const missing = n.segments.filter((s) => !shapeOf(geo, s.lineId, s.from, s.to));
  const v = validate(n, layout);
  const warnCodes: Record<string, number> = {}, errorCodes: Record<string, number> = {};
  for (const i of v.issues) if (i.severity === 'warning') warnCodes[i.code] = (warnCodes[i.code] ?? 0) + 1;
  for (const i of v.issues) if (i.severity === 'error') errorCodes[i.code] = (errorCodes[i.code] ?? 0) + 1;

  const oneWay = openLines.filter((l) => { const own = services.filter((s) => s.lineId === l.id); return own.length === 1 && own[0].stations[0] !== own[0].stations.at(-1); });
  const hiddenNight = n.lines.filter((l) => l.night).length, hiddenHeritage = n.lines.filter((l) => l.heritage).length;
  const dates = n.sources.map((s) => s.retrieved).filter((x): x is string => !!x).sort();
  const failedChecks = n.coverage.checks.filter((x) => !x.ok).map((x) => x.id);
  const flags: string[] = [];
  const catalogMismatch: string[] = [];
  const catModes = Object.keys(c.byMode ?? {}).sort();
  const actualModes = [...new Set(mainLines.map((l) => l.mode))].sort();
  if (c.counts.stations !== n.stations.filter((s) => s.status === 'open').length) catalogMismatch.push(`stations ${c.counts.stations}!=${n.stations.filter((s) => s.status === 'open').length}`);
  if (c.counts.lines !== mainLines.length) catalogMismatch.push(`lines ${c.counts.lines}!=${mainLines.length}`);
  if (c.counts.services !== n.services.filter((s) => s.status === 'open').length) catalogMismatch.push(`services ${c.counts.services}!=${openServices.length}`);
  if (JSON.stringify(catModes) !== JSON.stringify(actualModes)) catalogMismatch.push(`modes ${catModes.join('/')}!=${actualModes.join('/')}`);
  if (n.city.en && c.city.en && n.city.en !== c.city.en) catalogMismatch.push(`city ${c.city.en}!=${n.city.en}`);
  if (c.country !== n.country) catalogMismatch.push(`country ${c.country}!=${n.country}`);
  if (v.errors) flags.push('validation_errors');
  if (v.warnings) flags.push('validation_warnings');
  if (n.coverage.status === 'partial') flags.push('partial');
  if (failedChecks.length) flags.push('failed_checks:' + failedChecks.join(','));
  if (missing.length) flags.push('missing_shapes');
  if (oneWay.length) flags.push('one_way_lines');
  if (catalogMismatch.length) flags.push('catalog_mismatch');
  if (warnCodes.disconnected) flags.push('disconnected');
  if (warnCodes['one-direction']) flags.push('one_direction_warning');
  if (warnCodes['duplicate-station']) flags.push('duplicate_station_warning');
  if (warnCodes['far-away']) flags.push('far_away_station');
  if (warnCodes['wide-group']) flags.push('wide_group');
  if (warnCodes['long-transfer']) flags.push('long_transfer');
  if (warnCodes['routing-failure']) flags.push('routing_failure');
  if (n.stations.some((s) => s.coordBasis === 'estimated')) flags.push('estimated_positions');
  if (hiddenNight) flags.push('has_night_lines');
  if (hiddenHeritage) flags.push('has_heritage_lines');
  if (!services.length) flags.push('no_open_service');
  { const mapped = new Set(featuresAll.map((f) => f.properties!.id)); if ([...served].some((x) => !mapped.has(x))) flags.push('geo_missing_served'); }
  { const closed = new Set(n.lines.filter((l) => l.status === 'closed').map((l) => l.id)); const symStations = new Set(buildScene(n, layout, { hide: closed }).symbols.flatMap((s) => s.stations)); if ([...served].some((x) => !symStations.has(x))) flags.push('diagram_missing_served'); }
  if (catalogMismatch.length) flags.push('catalog_detail:' + catalogMismatch.join(';'));
  if (!dates.length) flags.push('no_source_date');

  // Priority: broken or failed data first, then complex unvalidated networks.
  let priority = 0;
  if (v.errors) priority += 100;
  if (n.coverage.status === 'partial') priority += 40;
  priority += failedChecks.length * 12;
  priority += Math.min(30, missing.length * 5);
  priority += Math.min(20, v.warnings * 2);
  if (catalogMismatch.length) priority += 20;
  if (oneWay.length) priority += 10;
  if (n.coverage.status === 'checked') priority += 5;
  if (n.sources.every((s) => s.id.startsWith('osm'))) priority += 5;
  priority += Math.min(10, Math.round(Math.log2(1 + n.stations.length)));

  const m: Metrics = {
    lines: n.lines.length, openLines: mainLines.length, linesByMode,
    services: n.services.length, openServices: openServices.length,
    stationRecords: n.stations.length, openStations: n.stations.filter((s) => s.status === 'open').length,
    servedStations: served.size, complexes: complexes.size,
    lineStationInstances: instances, geoStations: features.length,
    diagramStations: symbols.filter((s) => s.stations.some((x) => served.has(x))).length,
    transfers: n.transfers.length, missingShapes: missing.length, hiddenLines: hide.size,
  };
  const verification: Verification = ledger[c.id] ?? {
    level: 'automated-inventory', status: 'inventoried', date: '2026-12-28', sources: [], notes: '',
  };
  const base = baseline[c.id];
  entries.push({
    id: c.id, country: n.country, city: [n.city.en, n.city.local].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(' / '),
    modes: actualModes.length ? actualModes : [...new Set(n.lines.map((l) => l.mode))].sort(),
    catalog: { modes: catModes, lines: c.counts.lines, stations: c.counts.stations, services: c.counts.services, interchanges: c.counts.interchanges, coverage: c.coverage.status, updated: c.coverage.updated ?? '', timetable: c.timetable },
    hiddenByFlags: { night: hiddenNight, heritage: hiddenHeritage },
    failedChecks, checks: n.coverage.checks, validation: { errors: v.errors, warnings: v.warnings, warnCodes, errorCodes },
    gaps: n.coverage.gaps,
    sources: n.sources.map((s) => ({ title: s.title, url: s.url ?? '', retrieved: s.retrieved ?? '', ...(s.license && { license: s.license }) })),
    flags, priority, baseline: base ? { ...m, ...base } : undefined, verification, ...m,
  });
}

// Freeze the very first inventory so later diffs have honest before/after numbers.
if (!Object.keys(baseline).length) {
  const b: Record<string, Metrics> = {};
  for (const e of entries) {
    b[e.id] = {
      lines: e.lines, openLines: e.openLines, linesByMode: e.linesByMode,
      services: e.services, openServices: e.openServices,
      stationRecords: e.stationRecords, openStations: e.openStations, servedStations: e.servedStations, complexes: e.complexes,
      lineStationInstances: e.lineStationInstances, geoStations: e.geoStations, diagramStations: e.diagramStations,
      transfers: e.transfers, missingShapes: e.missingShapes, hiddenLines: e.hiddenLines,
    };
  }
  write(baselinePath + '.json', JSON.stringify(b) + '\n');
  for (const e of entries) e.baseline = b[e.id];
}

// Summarise by country.
const byCountry = new Map<string, { country: string; name: string; networks: number; modes: string[]; lines: number; stations: number; served: number; partial: number; checked: number; validated: number; warnings: number; failedChecks: number; missingShapes: number; verified: number; corrected: number; sampled: number; blocked: number; inventoried: number; priorityMax: number }>();
for (const e of entries) {
  const y = byCountry.get(e.country) ?? { country: e.country, name: countryName(e.country), networks: 0, modes: [], lines: 0, stations: 0, served: 0, partial: 0, checked: 0, validated: 0, warnings: 0, failedChecks: 0, missingShapes: 0, verified: 0, corrected: 0, sampled: 0, blocked: 0, inventoried: 0, priorityMax: 0 };
  y.networks++; y.lines += e.openLines; y.stations += e.openStations; y.served += e.servedStations;
  for (const m of e.modes) if (!y.modes.includes(m)) y.modes.push(m);
  if (e.catalog.coverage === 'partial') y.partial++; else if (e.catalog.coverage === 'validated') y.validated++; else y.checked++;
  y.warnings += e.validation.warnings; y.failedChecks += e.failedChecks.length; y.missingShapes += e.missingShapes;
  if (e.verification.status === 'verified') y.verified++; else if (e.verification.status === 'corrected') y.corrected++; else if (e.verification.status === 'sampled') y.sampled++; else if (e.verification.status === 'blocked') y.blocked++; else y.inventoried++;
  y.priorityMax = Math.max(y.priorityMax, e.priority);
  byCountry.set(e.country, y);
}
const countryRows = [...byCountry.values()].sort((a, b) => b.networks - a.networks || a.country.localeCompare(b.country));
const totals = {
  networks: entries.length, countries: countryRows.length,
  lines: sum(entries.map((e) => e.openLines)), linesAll: sum(entries.map((e) => e.lines)),
  stationRecords: sum(entries.map((e) => e.stationRecords)), openStations: sum(entries.map((e) => e.openStations)),
  servedStations: sum(entries.map((e) => e.servedStations)), complexes: sum(entries.map((e) => e.complexes)),
  services: sum(entries.map((e) => e.services)), servicesOpen: sum(entries.map((e) => e.openServices)),
  lineStationInstances: sum(entries.map((e) => e.lineStationInstances)),
  geoStations: sum(entries.map((e) => e.geoStations)), diagramStations: sum(entries.map((e) => e.diagramStations)),
  transfers: sum(entries.map((e) => e.transfers)), missingShapes: sum(entries.map((e) => e.missingShapes)),
  warnings: sum(entries.map((e) => e.validation.warnings)), errors: sum(entries.map((e) => e.validation.errors)),
  validated: entries.filter((e) => e.catalog.coverage === 'validated').length,
  checked: entries.filter((e) => e.catalog.coverage === 'checked').length,
  partial: entries.filter((e) => e.catalog.coverage === 'partial').length,
  verification: {
    inventoried: entries.filter((e) => e.verification.status === 'inventoried').length,
    sampled: entries.filter((e) => e.verification.status === 'sampled').length,
    verified: entries.filter((e) => e.verification.status === 'verified').length,
    corrected: entries.filter((e) => e.verification.status === 'corrected').length,
    blocked: entries.filter((e) => e.verification.status === 'blocked').length,
  },
};
const commit = (() => { try { return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return 'public-preview'; } })();

const out = {
  generated: new Date().toISOString().slice(0, 10),
  commit,
  method: 'Packed network records before display filters. Served = distinct open station IDs on open services of open lines. Complexes collapse explicit station groups only. Instances sum distinct served IDs per open line. Geo/diagram counts exclude hidden night/heritage/closed lines. Missing shapes = segments without any stored geometry. Validation = src/core/validate.ts on the published bundle.',
  baselineCommit: 'public-preview',
  baselineFile: 'data/catalog/world-inventory-baseline.json',
  ledgerFile: 'data/catalog/world-audit-ledger.json',
  totals, countries: countryRows, networks: entries,
};
write('catalog/world-audit.json', JSON.stringify(out) + '\n');

// Compact human-readable ledger. The JSON has the full queue; this file highlights verification and top anomalies.
const verified = entries.filter((e) => e.verification.status !== 'inventoried');
const high = [...entries].filter((e) => e.priority >= 30).sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
const L: string[] = [];
L.push('# Worldwide rail audit', '',
  `Generated by \`node --import tsx scripts/audit-world.ts\` on ${out.generated} from \`${commit || 'working tree'}\` (baseline \`public-preview\`). Machine-readable queue: \`data/catalog/world-audit.json\`; frozen baseline metrics: \`data/catalog/world-inventory-baseline.json\`; curated evidence: \`data/catalog/world-audit-ledger.json\`.`, '',
  '## Method and definitions', '',
  out.method, '',
  'Automated inventory checks every published network. External verification is recorded only in the ledger and distinguishes sampled checks from line-by-line reviews. OSM data is dated 2026-12-25; a recent import date is not external verification of every stop.', '',
  '## Totals', '',
  `- Networks: **${totals.networks}** in **${totals.countries}** countries/territories`,
  `- Lines (open, regular daytime; excludes night/heritage): **${totals.lines}** of ${totals.linesAll} line records`,
  `- Station records: ${totals.stationRecords}; open: ${totals.openStations}; served: ${totals.servedStations}; explicit-group complexes: ${totals.complexes}`,
  `- Services: ${totals.services} (${totals.servicesOpen} open); line-station instances: ${totals.lineStationInstances}`,
  `- Geographic open station features: ${totals.geoStations}; schematic symbols: ${totals.diagramStations}; transfer records: ${totals.transfers}; segments without shape: ${totals.missingShapes}`,
  `- Validation: ${totals.errors} errors, ${totals.warnings} warnings; ${totals.validated} validated, ${totals.checked} checked, ${totals.partial} partial`,
  `- Verification status: ${totals.verification.inventoried} inventory-only, ${totals.verification.sampled} sampled, ${totals.verification.verified} verified, ${totals.verification.corrected} corrected, ${totals.verification.blocked} blocked`, '',
  '## Verification ledger', '');
if (!verified.length) L.push('No external verification entries yet.');
for (const e of verified.sort((a, b) => a.country.localeCompare(b.country) || a.id.localeCompare(b.id))) {
  L.push(`### ${e.id} — ${e.country} / ${e.city}`, '',
    `- Level: **${e.verification.level}** (${e.verification.status}), ${e.verification.date}`,
    `- Current counts: ${e.openLines} regular open lines, ${e.openStations} open records, ${e.servedStations} served, ${e.lineStationInstances} line-station instances, ${e.transfers} transfers, ${e.missingShapes} missing shapes`,
    ...(e.baseline ? [`- Baseline public-preview → now: lines ${e.baseline.openLines} → ${e.openLines}; open records ${e.baseline.openStations} → ${e.openStations}; served ${e.baseline.servedStations} → ${e.servedStations}; line-station instances ${e.baseline.lineStationInstances} → ${e.lineStationInstances}; transfers ${e.baseline.transfers} → ${e.transfers}; missing shapes ${e.baseline.missingShapes} → ${e.missingShapes}`] : []),
    e.verification.notes ? `- Notes: ${e.verification.notes}` : '',
    ...(e.verification.changes ? [`- Change: ${e.verification.changes.detail}`, `- Before → after: ${JSON.stringify(e.verification.changes.before)} → ${JSON.stringify(e.verification.changes.after)}`] : []),
    ...e.verification.sources.map((s) => `- Source: [${s.title}](${s.url}) (retrieved ${s.retrieved}${s.note ? '; ' + s.note : ''})`), '');
}
L.push('## Highest-priority structural anomalies', '',
  'Priority combines partial status, failed coverage checks, missing shapes, validation warnings, catalogue mismatches and complexity. It is a work queue, not a measure of factual accuracy.', '',
  'Priority | Network | Country | Modes | Flags | Warnings | Missing shapes', '---:|---|---|---|---|---:|---:|');
for (const e of high.slice(0, 100)) L.push(`${e.priority} | [${e.id}](${e.id}) | ${e.country} | ${e.modes.join(', ')} | ${e.flags.filter((f) => !f.startsWith('has_')).join(', ') || '—'} | ${e.validation.warnings} | ${e.missingShapes}`);
L.push('', '## Country coverage table', '',
  'Country | Networks | Modes | Open lines | Open stations | Validated / Checked / Partial | Warnings | Failed checks | Missing shapes | Inventoried / Sampled / Verified / Corrected / Blocked', '---|---|---|---:|---:|---|---:|---:|---:|---|');
for (const y of countryRows) L.push(`${y.country} ${y.name} | ${y.networks} | ${y.modes.join(', ')} | ${y.lines} | ${y.stations} | ${y.validated} / ${y.checked} / ${y.partial} | ${y.warnings} | ${y.failedChecks} | ${y.missingShapes} | ${y.inventoried} / ${y.sampled} / ${y.verified} / ${y.corrected} / ${y.blocked}`);
L.push('', '## Full network queue', '',
  'Network | Country | Modes | Lines | Records | Served | Complexes | Instances | Geo | Diagram | Transfers | No shape | Warnings | Failed checks | Priority | Status', '---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---|');
for (const e of [...entries].sort((a, b) => a.country.localeCompare(b.country) || a.id.localeCompare(b.id)))
  L.push(`[${e.id}](${e.id}) | ${e.country} | ${e.modes.join(', ')} | ${e.openLines} | ${e.openStations} | ${e.servedStations} | ${e.complexes} | ${e.lineStationInstances} | ${e.geoStations} | ${e.diagramStations} | ${e.transfers} | ${e.missingShapes} | ${e.validation.warnings} | ${e.failedChecks.join(', ') || '—'} | ${e.priority} | ${e.verification.status}`);
L.push('');
writeFileSync('docs/WORLD-AUDIT.md', L.join('\n').replace(/\n{3,}/g, '\n\n'));
buildCoverageUpdates();
console.log(JSON.stringify({ totals, highPriority: high.length, verified: verified.length }, null, 2));
