/** Data gate for CI: every committed network must parse, pass validation without errors and match the catalogue. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unpackNetwork } from '../src/core/pack.ts';
import type { CatalogEntry } from '../src/core/schema.ts';
import { parseBundle, validate } from '../src/core/validate.ts';
import { CoverageUpdatesSchema } from '../src/core/coverage-updates.ts';

const D = join(import.meta.dirname, '../data'), read = (p: string) => JSON.parse(readFileSync(join(D, p), 'utf8'));
const catalog = new Map((read('catalog.json') as CatalogEntry[]).map((e) => [e.id, e]));
let failed = 0, warnings = 0, n = 0;
const fail = (id: string, m: string) => { failed++; console.error(`${id}: ${m}`); };
for (const f of readdirSync(join(D, 'networks')).filter((x) => x.endsWith('.json'))) {
  const id = f.slice(0, -5); n++;
  const { bundle, issues } = parseBundle({ network: unpackNetwork(read(`networks/${f}`)), geometry: read(`geometry/${f}`), layout: read(`layouts/${f}`) });
  if (!bundle) { fail(id, issues.slice(0, 3).map((i) => i.message).join('; ')); continue; }
  const r = validate(bundle.network, bundle.layout), e = catalog.get(id);
  warnings += r.warnings;
  for (const i of r.issues.filter((x) => x.severity === 'error').slice(0, 5)) fail(id, i.message);
  if (bundle.network.id !== id || bundle.layout.networkId !== id || bundle.geometry.networkId !== id) fail(id, 'file name and network id differ');
  if (!bundle.network.sources.length) fail(id, 'no sources listed');
  for (const s of bundle.network.sources) if (!s.license) fail(id, `source ${s.id} has no licence`);
  if (!e) fail(id, 'missing from data/catalog.json'); else if (e.counts.stations !== bundle.network.stations.filter((s) => s.status === 'open').length) fail(id, 'catalogue counts are out of date; run the assemble step');
  catalog.delete(id);
}
for (const id of catalog.keys()) fail(id, 'listed in the catalogue but has no network file');
// Public updates data is generated from the audit and verification ledger, never typed in by hand.
try {
  const raw = read('catalog/coverage-updates.json'), parsed = CoverageUpdatesSchema.safeParse(raw);
  if (!parsed.success) fail('coverage-updates', parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  else {
    const u = parsed.data, audit = read('catalog/world-audit.json'), ledger = read('catalog/world-audit-ledger.json') as Record<string, any>;
    const t = audit.totals, missing = audit.networks.filter((x: any) => x.catalog.coverage === 'missing').length;
    for (const [label, a, b] of [
      ['networks', u.audit.totals.networks, t.networks], ['countries', u.audit.totals.countries, t.countries], ['lines', u.audit.totals.lines, t.lines],
      ['open stations', u.audit.totals.openStations, t.openStations], ['errors', u.audit.totals.errors, t.errors], ['warnings', u.audit.totals.warnings, t.warnings],
      ['validated', u.audit.totals.validated, t.validated], ['checked', u.audit.totals.checked, t.checked], ['partial', u.audit.totals.partial, t.partial],
      ['missing', u.audit.totals.missing, missing], ['inventoried', u.audit.totals.verification.inventoried, t.verification.inventoried],
      ['sampled', u.audit.totals.verification.sampled, t.verification.sampled], ['verified', u.audit.totals.verification.verified, t.verification.verified],
      ['corrected', u.audit.totals.verification.corrected, t.verification.corrected], ['blocked', u.audit.totals.verification.blocked, t.verification.blocked],
      ['audit date', u.audit.date, audit.generated], ['data commit', u.audit.dataCommit, audit.commit], ['baseline commit', u.audit.baselineCommit, audit.baselineCommit],
    ] as const) if (a !== b) fail('coverage-updates', `${label} ${String(a)} does not match audit ${String(b)}`);
    const ids = new Set<string>(), catalogIds = new Set(Array.from((read('catalog.json') as CatalogEntry[]), (e) => e.id));
    for (const c of u.changes) {
      if (ids.has(c.id)) fail('coverage-updates', `duplicate change ${c.id}`);
      ids.add(c.id);
      if (!catalogIds.has(c.cityId) || c.mapUrl !== `/${c.cityId}`) fail('coverage-updates', `invalid city link for ${c.id}`);
      const v = ledger[c.id];
      if (!v) fail('coverage-updates', `change ${c.id} is not in the verification ledger`);
      else {
        if (c.status !== v.status || c.notes !== v.notes || c.sourceChecked !== v.date) fail('coverage-updates', `change ${c.id} differs from the ledger`);
        if (c.sources.length !== (v.sources ?? []).length) fail('coverage-updates', `source count differs for ${c.id}`);
      }
    }
    for (const id of Object.keys(ledger)) if (!ids.has(id)) fail('coverage-updates', `ledger entry ${id} is missing from updates`);
    if (/(?:\/Users\/|\/home\/|\/private\/|\/var\/|\/tmp\/|file:\/\/|localhost|127\.0\.0\.1|\.sqlite|NOX_ADMIN|password|secret)/i.test(JSON.stringify(raw))) fail('coverage-updates', 'contains private or sensitive path/credential text');
    console.log(`coverage updates: ${u.changes.length} changes, ${u.releases.length} release commits`);
  }
} catch (e) { fail('coverage-updates', e instanceof Error ? e.message : String(e)); }
console.log(`${n} networks checked, ${failed} errors, ${warnings} warnings`);
process.exit(failed ? 1 : 0);
