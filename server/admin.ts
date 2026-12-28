/** Create an editor account or reset its password: npm run admin:create -- [username] */
import { createInterface } from 'node:readline';
import { MIN_PASSWORD, setUser } from './auth.ts';
import { openDb } from './db.ts';

try { process.loadEnvFile(); } catch { /* optional */ }
const ask = (q: string, hidden = false) => new Promise<string>((done) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
  if (hidden && process.stdin.isTTY) (rl as any)._writeToOutput = (s: string) => { if (s.includes(q)) process.stdout.write(q); };
  rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); done(a.trim()); });
});
const user = process.argv[2] ?? process.env.NOX_ADMIN_USER ?? (await ask('Username: '));
const pw = process.env.NOX_ADMIN_PASSWORD ?? (await ask(`Password (at least ${MIN_PASSWORD} characters): `, true));
try { setUser(openDb(), user, pw); console.log(`Saved. Sign in at /admin as "${user}".`); } catch (e) { console.error((e as Error).message); process.exit(1); }
