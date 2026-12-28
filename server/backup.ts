/** Database backups: npm run db:backup [folder], npm run db:restore <file>. A backup is one ordinary SQLite file. */
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { Database } from './sqlite.ts';

const NAME = /^nox-urban-rail-\d{8}T\d{6}Z\.sqlite$/;
/** Throws unless the file is a complete database of this application. */
export function inspect(file: string): { networks: number; revisions: number; drafts: number; users: number } {
  if (!existsSync(file)) throw new Error(`There is no file at ${file}.`);
  const db = new Database(file, true);
  try {
    const state = db.prepare('PRAGMA integrity_check').pluck().get(); if (state !== 'ok') throw new Error(`The file is damaged: ${String(state).slice(0, 200)}`);
    const n = (t: string) => db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get() as number;
    return { networks: n('networks'), revisions: n('revisions'), drafts: n('drafts'), users: n('users') };
  } catch (e) { throw new Error(/no such table|not a database/.test((e as Error).message) ? 'This file is not a Nox Urban Rail database.' : (e as Error).message, { cause: e }); } finally { db.close(); }
}
/** Copies the live database, which may be in use, checks the copy and then removes all but the newest `keep`. */
export function backup(file: string, dir: string, keep = 7, at = new Date()): string {
  if (!existsSync(file)) throw new Error(`There is no database at ${file}.`);
  mkdirSync(dir, { recursive: true });
  const to = join(dir, `nox-urban-rail-${at.toISOString().replace(/[-:]|\.\d+/g, '')}.sqlite`), part = `${to}.part`; rmSync(part, { force: true });
  const db = new Database(file); try { db.prepare('VACUUM INTO ?').run(part); } finally { db.close(); }
  inspect(part); renameSync(part, to);
  for (const f of readdirSync(dir).filter((x) => NAME.test(x)).sort().slice(0, -Math.max(1, keep))) rmSync(join(dir, f));
  return to;
}
/** Puts a checked backup in place. The database it replaces is kept next to it. Stop the server first. */
export function restore(from: string, file: string, at = new Date()): string | null {
  inspect(from); mkdirSync(dirname(file), { recursive: true });
  const next = `${file}.restoring`; copyFileSync(from, next); inspect(next);
  let old: string | null = null;
  if (existsSync(file)) {
    const db = new Database(file); try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } finally { db.close(); }
    old = `${file}.before-restore-${at.toISOString().replace(/[-:]|\.\d+/g, '')}`; renameSync(file, old);
  }
  for (const x of ['-wal', '-shm']) rmSync(file + x, { force: true });
  renameSync(next, file); return old;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try { process.loadEnvFile(); } catch { /* optional */ }
  const [what, arg] = process.argv.slice(2), root = resolve(import.meta.dirname, '..'), file = resolve(process.env.NOX_DB ?? join(root, 'var/nox-urban-rail.sqlite'));
  try {
    if (what === 'restore') { if (!arg) throw new Error('Name the backup file: npm run db:restore -- <file>'); const old = restore(resolve(arg), file); console.log(`Restored ${basename(arg)}.${old ? ` The previous database is kept as ${old}` : ''}`); }
    else { const to = backup(file, resolve(arg ?? process.env.NOX_BACKUPS ?? join(dirname(file), 'backups')), Number(process.env.NOX_BACKUPS_KEEP) || 7), n = inspect(to); console.log(`Saved ${to}: ${n.networks} networks, ${n.revisions} revisions, ${n.drafts} drafts, ${n.users} accounts.`); }
  } catch (e) { console.error((e as Error).message); process.exit(1); }
}
