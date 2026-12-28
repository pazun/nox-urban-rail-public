import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { catalogEntry } from '../src/core/catalog.ts';
import { packBundle, unpackBundle, unpackNetwork, type PackedBundle } from '../src/core/pack.ts';
import type { Bundle } from '../src/core/schema.ts';
import { searchKeys } from '../src/core/text.ts';
import { Database } from './sqlite.ts';

const ROOT = resolve(import.meta.dirname, '..');
export type Db = Database;

export function openDb(file = process.env.NOX_DB ?? join(ROOT, 'var/nox-public-preview.sqlite')): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  migrate(db);
  return db;
}
/** Forward-only SQL migrations, applied in file-name order inside a transaction. */
export function migrate(db: Db) {
  db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const dir = join(import.meta.dirname, 'migrations'), done = new Set(db.prepare('SELECT name FROM migrations').pluck().all() as string[]);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    db.transaction(() => { db.exec(readFileSync(join(dir, f), 'utf8')); db.prepare('INSERT INTO migrations VALUES (?, ?)').run(f, now()); })();
  }
}
export const now = () => new Date().toISOString();
/** Bundles are stored in the compact form that data/ and the public API use. */
export const pack = (b: Bundle) => gzipSync(JSON.stringify(packBundle(b)), { level: 6 });
export const packed = (b: Uint8Array): PackedBundle => JSON.parse(gunzipSync(b).toString('utf8'));
export const unpack = (b: Uint8Array): Bundle => unpackBundle(packed(b));

/** Write the public read models for a published bundle: catalogue entry and station search index. */
export function index(db: Db, b: Bundle, updated: string) {
  const n = b.network;
  db.prepare('INSERT INTO catalog VALUES (?, ?) ON CONFLICT(network_id) DO UPDATE SET entry = excluded.entry').run(n.id, JSON.stringify(catalogEntry(b, updated)));
  db.prepare('DELETE FROM station_index WHERE network_id = ?').run(n.id);
  const ins = db.prepare('INSERT INTO station_index VALUES (?, ?, ?, ?, ?)'), color = new Map(n.lines.filter((l) => l.status === 'open').map((l) => [l.id, l.color])), at = new Map<string, Set<string>>();
  for (const s of n.services) if (color.has(s.lineId)) for (const x of s.stations) at.set(x, (at.get(x) ?? new Set()).add(color.get(s.lineId)!));
  for (const s of n.stations) if (at.has(s.id)) ins.run(n.id, s.id, JSON.stringify(s.names), searchKeys(s.names, s.altNames).join('\n'), [...at.get(s.id)!].join(','));
}
export function addRevision(db: Db, b: Bundle, kind: 'dataset' | 'editor', author: string, message: string): number {
  const c = { lines: b.network.lines.length, stations: b.network.stations.length, services: b.network.services.length };
  return Number(db.prepare('INSERT INTO revisions (network_id, kind, message, author, created_at, counts, bundle) VALUES (?,?,?,?,?,?,?)').run(b.network.id, kind, message, author, now(), JSON.stringify(c), pack(b)).lastInsertRowid);
}

/**
 * Bring data/ into the database. Unchanged networks are skipped by hash. A network that a person has published from
 * the editor keeps that version; the new dataset version is stored as a revision that can be compared and restored.
 * A network that left the dataset is archived, not deleted, unless a person has published or drafted it.
 */
export function seed(db: Db, dir = process.env.NOX_DATA ?? join(ROOT, 'data'), log: (m: string) => void = () => {}): { added: number; updated: number; held: number; same: number; retired: number } {
  const r = { added: 0, updated: 0, held: 0, same: 0, retired: 0 };
  if (!existsSync(join(dir, 'networks'))) { log(`No dataset in ${dir}`); return r; }
  const known = new Map((db.prepare('SELECT id, dataset_hash, owner FROM networks').all() as { id: string; dataset_hash: string | null; owner: string }[]).map((x) => [x.id, x]));
  for (const f of readdirSync(join(dir, 'networks')).filter((x) => x.endsWith('.json')).sort()) {
    const id = f.slice(0, -5), parts = ['networks', 'geometry', 'layouts'].map((d) => readFileSync(join(dir, d, f)));
    const hash = createHash('sha256').update(Buffer.concat(parts)).digest('hex').slice(0, 24), had = known.get(id);
    if (had?.dataset_hash === hash) { r.same++; continue; }
    const [network, geometry, layout] = parts.map((p) => JSON.parse(p.toString('utf8')));
    const b: Bundle = { network: unpackNetwork(network), geometry, layout };
    db.transaction(() => {
      if (!had) db.prepare("INSERT INTO networks (id, updated_at) VALUES (?, ?)").run(id, now());
      const rev = addRevision(db, b, 'dataset', 'data pipeline', had ? 'Dataset refresh' : 'Imported dataset');
      if (had?.owner === 'editor') { db.prepare('UPDATE networks SET dataset_hash = ? WHERE id = ?').run(hash, id); r.held++; return; }
      db.prepare("UPDATE networks SET dataset_hash = ?, published_revision = ?, updated_at = ?, state = CASE WHEN dataset_hash IS NULL THEN 'published' ELSE state END WHERE id = ?").run(hash, rev, now(), id);
      index(db, b, network.coverage?.updated ?? now().slice(0, 10));
      if (had) r.updated++; else r.added++;
    })();
  }
  const files = new Set(readdirSync(join(dir, 'networks')).map((f) => f.slice(0, -5)));
  for (const x of known.values()) if (files.size && x.dataset_hash && x.owner !== 'editor' && !files.has(x.id) && !db.prepare('SELECT 1 FROM drafts WHERE network_id = ?').get(x.id)) { db.prepare("UPDATE networks SET state = 'archived', dataset_hash = NULL, updated_at = ? WHERE id = ?").run(now(), x.id); r.retired++; }
  // Each refresh stores a full copy. Keep the newest three per network, whatever is live, and everything a person published.
  const old = db.prepare(`DELETE FROM revisions WHERE kind = 'dataset' AND id NOT IN (SELECT published_revision FROM networks WHERE published_revision IS NOT NULL)
    AND id NOT IN (SELECT base_revision FROM drafts WHERE base_revision IS NOT NULL)
    AND id NOT IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY network_id ORDER BY id DESC) AS n FROM revisions WHERE kind = 'dataset') WHERE n <= 3)`).run().changes;
  if (old) log(`Removed ${old} old dataset revision(s)`);
  log(`Dataset: ${r.added} added, ${r.updated} updated, ${r.same} unchanged, ${r.held} kept as edited, ${r.retired} no longer in it and archived`);
  return r;
}
