/** A conservative release gate for this snapshot, not a substitute for licence review. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { unpackNetwork } from '../src/core/pack.ts';
import type { CatalogEntry } from '../src/core/schema.ts';

const base = join(import.meta.dirname, '../data'), read = (f: string) => JSON.parse(readFileSync(join(base, f), 'utf8'));
const allow = new Map([
  ['osm', ['ODbL-1.0','https://www.openstreetmap.org/copyright']],
  ['geonames', ['CC-BY-4.0','https://www.geonames.org']],
  ['wikidata', ['CC0-1.0','https://www.wikidata.org']],
]);
const files = (folder: string) => readdirSync(join(base, folder)).sort();
const names = files('networks');
const fail = (m: string) => { throw new Error(m); };
const catalogue = read('catalog.json') as CatalogEntry[];
for (const dir of ['layouts','geometry']) if (JSON.stringify(files(dir)) !== JSON.stringify(names)) fail(`Unexpected files in ${dir}`);
if (JSON.stringify(catalogue.map(e => e.id + '.json').sort()) !== JSON.stringify(names)) fail('Catalogue/networks mismatch');
for (const f of names) {
  if (!f.endsWith('.json')) fail('Unexpected network file');
  const n = unpackNetwork(read('networks/' + f));
  if (n.sources.length !== 3 || new Set(n.sources.map(s => s.id)).size !== 3 || n.sources.some(s => {
    const a = allow.get(s.id); return !a || s.license !== a[0] || s.url !== a[1] || !s.retrieved;
  })) fail(`Non-allowlisted or incomplete source in ${f}`);
  if (n.segments.some(s => s.basis !== 'estimated' || s.source && s.source !== 'osm-duration') || n.services.some(s => s.timetable)) fail(`Non-OSM estimate or timetable in ${f}`);
  if ([...n.lines, ...n.stations, ...n.services].some(s => s.sourceIds.some(id => !id.startsWith('osm:')))) fail(`Non-OSM record source in ${f}`);
  if (n.coverage.gaps.some(g => g.includes("operator's timetable"))) fail(`Possible timetable-assisted names in ${f}`);
  if (!['checked','partial'].includes(n.coverage.status)) fail(`Uncleared external validation state in ${f}`);
}
for (const file of ['official-check','reference-summary']) if (read('catalog/' + file + '.json').length) fail(`Unreviewed external data in ${file}`);
if (Object.keys(read('catalog/world-audit-ledger.json')).length) fail('External audit ledger not allowed in this preview');
if (read('catalog/upcoming.json').systems.length) fail('External upcoming lists not allowed');
const allowedCatalogue = ['coverage-updates.json','official-check.json','reference-summary.json','upcoming.json','world-audit-ledger.json','world-audit.json','world-inventory-baseline.json'].sort();
if (JSON.stringify(files('catalog')) !== JSON.stringify(allowedCatalogue)) fail('Unexpected catalogue files');
if (catalogue.some(c=>c.timetable || c.publishedTimes)) fail('Unexpected catalogue timetable flags');
console.log(`Public subset gate: ${names.length} network bundles, documented open sources and no published timetables.`);
