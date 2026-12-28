/** Rebuild the database from data/. Drafts, editor revisions and accounts are lost, so it asks first. */
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { openDb, seed } from './db.ts';

try { process.loadEnvFile(); } catch { /* optional */ }
const file = process.env.NOX_DB ?? join(import.meta.dirname, '../var/nox-urban-rail.sqlite');
if (existsSync(file) && !process.argv.includes('--yes')) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(`This deletes ${file} with all drafts, revisions and editor accounts. Type "reset" to continue: `);
  rl.close();
  if (a.trim() !== 'reset') { console.log('Nothing was changed.'); process.exit(0); }
}
for (const x of ['', '-wal', '-shm']) rmSync(file + x, { force: true });
seed(openDb(file), undefined, console.log);
