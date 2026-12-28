/**
 * Builds the compact public Coverage & updates data from the audited ledger, baseline and release commits.
 * Run: npm run data:updates (also called by scripts/audit-world.ts).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CoverageUpdatesSchema, type CoverageUpdates } from '../src/core/coverage-updates.ts';
import { countryName } from '../src/core/places.ts';
import { pickName } from '../src/core/text.ts';

const ROOT = join(import.meta.dirname, '..'), DATA = join(ROOT, 'data'), OUT = join(DATA, 'catalog/coverage-updates.json');
const read = <T>(path: string): T => JSON.parse(readFileSync(join(DATA, path), 'utf8'));
const git = (args: string[]): string | null => {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
};
const canonical = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
const isoDate = (s: unknown, fallback: string) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback);
// The production repository and its commit history are not included.
const commitUrl = (hash: string) => { void hash; return 'https://rail.noxtransit.com/coverage/updates'; };

function publicUrl(raw: string): string {
  const u = new URL(raw);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`Unsupported source URL scheme: ${raw}`);
  if (u.username || u.password) throw new Error(`Source URL has credentials: ${raw}`);
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h === '0.0.0.0' || h === '[::1]' || h === '::1' || h.endsWith('.local') || /^(127|10)\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) throw new Error(`Source URL is not public: ${raw}`);
  return u.href;
}

/** A short, honest lead drawn from the full ledger note. The full note stays available beside it. */
function summarize(notes: string): string {
  const clean = notes.replace(/\s+/g, ' ').trim();
  let body = clean.replace(/^BLOCKED(?:\/GAP)?:\s*/i, '');
  const after = body.search(/\bAfter:\s*/i);
  if (/^Before:\s*/i.test(body) && after >= 0) body = body.slice(after).replace(/^After:\s*/i, '');
  body = body.replace(/^\w/, (c) => c.toUpperCase());
  const sentences = body.split(/(?<=[.!?])\s+(?=[A-Z0-9“"'(])/u).filter(Boolean);
  let out = '';
  for (const sentence of sentences) {
    if (out && out.length + 1 + sentence.length > 260) break;
    out = out ? `${out} ${sentence}` : sentence;
    if (out.length >= 110) break;
  }
  if (out.length > 250) {
    const cut = out.slice(0, 247);
    const stop = Math.max(cut.lastIndexOf('; '), cut.lastIndexOf(', '), cut.lastIndexOf(' '));
    out = `${cut.slice(0, stop > 160 ? stop : 247).replace(/[\s,;:.]+$/, '')}…`;
  }
  return out || clean.slice(0, 247);
}

interface Release { short: string; full: string; date: string; title: string; url: string; changed: string[] }

export function buildCoverageUpdates(): CoverageUpdates {
  const audit = read<any>('catalog/world-audit.json');
  const ledger = read<Record<string, any>>('catalog/world-audit-ledger.json');
  const baseline = read<Record<string, any>>('catalog/world-inventory-baseline.json');
  const catalog = read<any[]>('catalog.json');
  const references = read<any[]>('catalog/reference-summary.json');
  const catalogById = new Map(catalog.map((e) => [e.id, e]));
  const auditById = new Map(audit.networks.map((n: any) => [n.id, n]));
  const baselineCommit = String(audit.baselineCommit ?? 'public-preview');

  // Discover the release commits from the commit that introduced the verification ledger through HEAD.
  const ledgerCommits = git(['log', '--diff-filter=A', '--format=%H', '--', 'data/catalog/world-audit-ledger.json']);
  const first = ledgerCommits?.split(/\s+/).filter(Boolean).at(-1);
  const log = first ? git(['log', '--reverse', '--format=%H%x1f%h%x1f%ad%x1f%s', '--date=short', `${first}^..HEAD`]) : null;
  const releases: Release[] = [];
  if (log) {
    for (const line of log.split('\n').filter(Boolean)) {
      const [full, short, date, title] = line.split('\x1f');
      const files = (git(['diff-tree', '--no-commit-id', '--name-only', '-r', full]) ?? '').split('\n').filter(Boolean);
      const changed = new Set<string>();
      for (const file of files) { const m = /^data\/networks\/([a-z0-9-]+)\.json$/.exec(file); if (m) changed.add(m[1]); }
      const curRaw = git(['show', `${full}:data/catalog/world-audit-ledger.json`]);
      if (curRaw) {
        const cur = JSON.parse(curRaw) as Record<string, unknown>, prevRaw = git(['show', `${full}^:data/catalog/world-audit-ledger.json`]);
        const prev = prevRaw ? JSON.parse(prevRaw) as Record<string, unknown> : {};
        for (const id of new Set([...Object.keys(cur), ...Object.keys(prev)])) if (canonical(cur[id]) !== canonical(prev[id])) changed.add(id);
      }
      if (changed.size) releases.push({ short, full, date: isoDate(date, audit.generated), title, url: commitUrl(full), changed: [...changed].sort() });
    }
  }
  const pubRaw = git(['log', '-1', '--format=%H%x1f%h%x1f%ad%x1f%s', '--date=short', '--', 'data/catalog/world-audit.json', 'data/catalog/world-audit-ledger.json']);
  const legacyPublication = existsSync(OUT) ? read<any>('catalog/coverage-updates.json').audit?.publication : null;
  let publication: Release;
  if (pubRaw) {
    const [full, short, date, title] = pubRaw.split('\x1f');
    publication = { short, full, date: isoDate(date, audit.generated), title, url: commitUrl(full), changed: [] };
  } else publication = legacyPublication ?? { short: String(audit.commit ?? ''), full: String(audit.commit ?? ''), date: audit.generated, title: 'Public preview inventory', url: commitUrl(String(audit.commit ?? '')), changed: [] };

  const metricKeys = [
    ['openLines', 'Open lines'], ['openServices', 'Open services'], ['openStations', 'Open stations'],
    ['lineStationInstances', 'Line–station instances'], ['transfers', 'Transfers'], ['missingShapes', 'Missing shapes'],
  ] as const;
  const changes: CoverageUpdates['changes'] = [];
  for (const [id, v] of Object.entries(ledger)) {
    const net = auditById.get(id) as any, cat = catalogById.get(id);
    if (!net || !cat) throw new Error(`Ledger network ${id} is missing from the audit or catalogue`);
    const base = net.baseline ?? baseline[id];
    const commit = [...releases].reverse().find((r) => r.changed.includes(id)) ?? publication;
    const metricChanges = metricKeys.flatMap(([key, label]) => {
      const before = base?.[key], after = net[key];
      return typeof before === 'number' && typeof after === 'number' && before !== after ? [{ key, label, before, after }] : [];
    });
    const sources = (v.sources ?? []).map((s: any) => ({ title: String(s.title), url: publicUrl(String(s.url)), retrieved: isoDate(s.retrieved, audit.generated), ...(s.note ? { note: String(s.note) } : {}) }));
    if (!sources.length) throw new Error(`Ledger network ${id} has no sources`);
    changes.push({
      id, cityId: id, city: pickName(cat.city, 'en'), countryCode: String(cat.country), country: countryName(String(cat.country)),
      status: v.status, level: String(v.level), summary: summarize(String(v.notes ?? '')), notes: String(v.notes ?? ''),
      published: isoDate(commit.date, audit.generated), sourceChecked: isoDate(v.date, audit.generated), baselineCommit,
      commit: { short: commit.short, full: commit.full, date: commit.date, title: commit.title, url: commit.url },
      metricChanges, coverage: {
        status: net.catalog.coverage, errors: net.validation.errors, warnings: net.validation.warnings, failedChecks: net.failedChecks,
      },
      gaps: net.gaps ?? [], sources, mapUrl: `/${id}`,
    });
  }
  const rank: Record<string, number> = { corrected: 0, blocked: 1, sampled: 2 };
  changes.sort((a, b) => b.published.localeCompare(a.published) || rank[a.status] - rank[b.status] || a.city.localeCompare(b.city, 'en') || a.id.localeCompare(b.id));

  const networkGaps: { n: any; text: string }[] = audit.networks.map((n: any) => ({ n, text: (n.gaps as string[]).join('\n') }));
  const countGap = (re: RegExp) => networkGaps.filter(({ text }) => re.test(text)).length;
  const partials = (status: string) => audit.networks.filter((n: any) => n.catalog.coverage === status)
    .map((n: any) => ({
      id: n.id, city: pickName(catalogById.get(n.id)?.city ?? { local: n.city }, 'en'), countryCode: n.country, country: countryName(n.country),
      failedChecks: n.failedChecks, warnings: n.validation.warnings, errors: n.validation.errors, missingShapes: n.missingShapes,
    }))
    .sort((a: any, b: any) => a.city.localeCompare(b.city, 'en') || a.id.localeCompare(b.id));
  const totals = audit.totals;
  const missingCount = audit.networks.filter((n: any) => n.catalog.coverage === 'missing').length;
  if (totals.validated + totals.checked + totals.partial + missingCount !== totals.networks) throw new Error('Coverage status totals do not match the networks in the audit');

  const out: CoverageUpdates = {
    schemaVersion: 1,
    audit: {
      date: isoDate(audit.generated, '2026-12-28'), dataCommit: String(audit.commit ?? publication.short), baselineCommit, publication: {
        short: publication.short, full: publication.full, date: publication.date, title: publication.title, url: publication.url,
      },
      totals: {
        networks: totals.networks, countries: totals.countries, lines: totals.lines, linesAll: totals.linesAll,
        openStations: totals.openStations, stationRecords: totals.stationRecords, warnings: totals.warnings, errors: totals.errors,
        validated: totals.validated, checked: totals.checked, partial: totals.partial, missing: missingCount, verification: totals.verification,
      },
    },
    releases: releases.map(({ changed, ...r }) => ({ ...r, changed })),
    changes,
    gapSummary: {
      partialNetworks: partials('partial'), missingNetworks: partials('missing'),
      themes: {
        networksWithGaps: networkGaps.filter(({ n }) => n.gaps.length > 0).length,
        withoutTimetable: audit.networks.filter((n: any) => !n.catalog.timetable).length,
        estimatedTimes: countGap(/estimated from track length|of running times are estimated/i),
        noStepFree: countGap(/step-free access information/i),
        inferredTransfers: countGap(/transfer\(s\).*inferred/i),
        assignedColours: countGap(/no operator colour/i),
        missingNames: countGap(/no English or romanised name|have no name in the route/i),
        missingShapesNetworks: audit.networks.filter((n: any) => n.missingShapes > 0).length,
        missingShapes: totals.missingShapes, warnings: totals.warnings, errors: totals.errors,
        warningsNetworks: audit.networks.filter((n: any) => n.validation.warnings > 0).length,
        noIndependentCount: countGap(/No independent station count/i),
      },
      referenceLists: references.map((l) => ({
        title: l.title, url: publicUrl(l.url), license: l.license, retrieved: isoDate(l.retrieved, audit.generated), total: l.total, found: l.found,
        gaps: (l.gaps ?? []).map((g: any) => ({ country: g.country, city: g.city, name: g.name, ...(g.reason ? { reason: g.reason } : {}), ...(g.network ? { network: g.network } : {}), ...(g.result ? { result: g.result } : {}) })),
      })),
    },
  };
  const parsed = CoverageUpdatesSchema.parse(out);
  writeFileSync(OUT, `${JSON.stringify(parsed)}\n`);
  console.log(`data/catalog/coverage-updates.json: ${parsed.changes.length} changes from ${parsed.releases.length} release commits`);
  return parsed;
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) buildCoverageUpdates();
