/**
 * Rehearses production in a container of its own: start, sign in, edit, publish, restart, back up, lose data, restore, roll back.
 * Uses the image nox-rail-public-preview:<tag> (default "latest") under a separate project name, port and volume, and removes them at the end.
 *   npx tsx scripts/container-drill.ts [tag]
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const tag = process.argv[2] ?? 'latest', port = process.env.DRILL_PORT ?? '8895', url = `http://127.0.0.1:${port}`, project = 'nox-rail-public-preview-drill', old = `${tag}-drill-old`;
const user = 'drill', password = randomBytes(18).toString('base64url');
const run = (cmd: string, args: string[], env: Record<string, string> = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } }).trim();
const compose = (args: string[], version = tag) => run('docker', ['compose', '-p', project, ...args], { NOX_VERSION: version, NOX_PORT: port, NOX_TRUST_PROXY: "1" });
const step = (text: string) => console.log(`ok  ${text}`);
const must = (ok: unknown, text: string) => { if (!ok) throw new Error(`FAILED: ${text}`); step(text); };

async function healthy(): Promise<number> {
  const t = Date.now();
  for (;;) {
    try { const r = await fetch(`${url}/api/health`); if (r.ok) return Date.now() - t; } catch { /* not up yet */ }
    if (Date.now() - t > 180_000) throw new Error(`Not healthy after 3 minutes:\n${compose(['logs', '--tail', '30'])}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}
let auth: Record<string, string> = {};
const https = { 'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.9' };
async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(`${url}/api${path}`, { method, headers: { ...https, ...auth, ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, cookie: r.headers.get('set-cookie') ?? '', body: (await r.json().catch(() => null)) as any };
}
async function signIn() {
  auth = {}; const r = await call('POST', '/auth/login', { username: user, password }); if (r.status !== 200) throw new Error(`Sign-in answered ${r.status}`);
  auth = { cookie: r.cookie.split(';')[0], 'x-nox-csrf': r.body.csrf }; return r.cookie;
}
const colour = async () => (await call('GET', '/admin/networks/aalborg')).body.bundle.network.lines[0].color as string;
async function publish(color: string) {
  const { bundle, draft } = (await call('GET', '/admin/networks/aalborg')).body; bundle.network.lines[0].color = color;
  const d = await call('PUT', '/admin/networks/aalborg/draft', { bundle, version: draft?.version ?? 0 }); if (d.status !== 200) throw new Error(`Draft: ${d.status} ${JSON.stringify(d.body).slice(0, 300)}`);
  const p = await call('POST', '/admin/networks/aalborg/publish', { version: d.body.version, message: 'Drill' }); if (p.status !== 200) throw new Error(`Publish: ${p.status} ${JSON.stringify(p.body).slice(0, 300)}`);
}

try {
  compose(['down', '-v', '--remove-orphans']);
  run('docker', ['tag', `nox-rail-public-preview:${tag}`, `nox-rail-public-preview:${old}`]);
  compose(['up', '-d', '--no-build'], old);
  step(`first start fills the database and answers after ${((await healthy()) / 1000).toFixed(1)} s`);
  const id = compose(['ps', '-q', 'app']);
  must(run('docker', ['exec', id, 'id', '-u']) !== '0', 'the process does not run as root');
  let wrote = true; try { run('docker', ['exec', id, 'touch', '/app/x']); } catch { wrote = false; }
  must(!wrote, 'the application folder is read-only');
  must(run('docker', ['port', id]).includes('127.0.0.1:'), 'the port is open to this machine only');

  for (const p of ['/', '/bordeaux', '/coverage', '/about', '/admin']) if ((await fetch(url + p)).status !== 200) throw new Error(`${p} does not open`);
  step('public pages open');
  must((await call('GET', '/networks/antwerp')).status === 200 && (await call('GET', '/search?q=aalborg')).status === 200, 'networks and search answer');
  must((await call('GET', '/admin/networks')).status === 401, 'the editor is closed without signing in');

  // The account comes from the environment of one short-lived command, as docs/DEPLOYMENT.md describes for servers without a terminal.
  compose(['stop'], old); compose(['run', '--rm', '-d', '--name', `${project}-setup`, '-e', `NOX_ADMIN_USER=${user}`, '-e', `NOX_ADMIN_PASSWORD=${password}`, 'app'], old);
  for (let i = 0; ; i++) { if (/healthy|listening|http/i.test(run('docker', ['logs', `${project}-setup`]))) break; if (i > 200) throw new Error('The setup container did not start'); await new Promise((r) => setTimeout(r, 300)); }
  run('docker', ['stop', `${project}-setup`]); compose(['up', '-d', '--no-build'], old); await healthy();
  const cookie = await signIn();
  must(/HttpOnly/i.test(cookie) && /Secure/i.test(cookie) && /SameSite=(Strict|Lax)/i.test(cookie), 'signing in works and the cookie is HttpOnly, Secure and SameSite');

  await publish('#123456'); must((await colour()) === '#123456', 'an edit is published');
  compose(['restart'], old); await healthy(); must((await colour()) === '#123456', 'edit, account and session survive a restart');
  const saved = compose(['exec', '-T', 'app', 'node', '--disable-warning=ExperimentalWarning', 'dist-server/backup.js', 'backup'], old);
  const file = /Saved (\S+\.sqlite)/.exec(saved)?.[1]; must(file, `a backup is written while the server runs`);

  await publish('#abcdef'); must((await colour()) === '#abcdef', 'a later edit changes the live data');
  compose(['stop'], old);
  compose(['run', '--rm', '--no-deps', '-T', 'app', 'node', '--disable-warning=ExperimentalWarning', 'dist-server/backup.js', 'restore', file!], old);
  compose(['up', '-d', '--no-build'], old); await healthy(); await signIn();
  must((await colour()) === '#123456', 'restoring the backup brings the earlier state back');

  compose(['up', '-d', '--no-build']); await healthy(); must((await colour()) === '#123456', 'an update to a new image keeps the edit');
  compose(['up', '-d', '--no-build'], old); await healthy(); must((await colour()) === '#123456', 'going back to the previous image keeps the edit');
  for (const c of ['aalborg', 'antwerp', 'bordeaux', 'cincinnati', 'gothenburg', 'rouen']) for (let i = 0; i < 5; i++) await call('GET', `/networks/${c}`);
  console.log(`    memory after 30 large networks: ${run('docker', ['stats', '--no-stream', '--format', '{{.MemUsage}}', compose(['ps', '-q', 'app'])])}`);
  const t = Date.now(); compose(['stop']); must(Date.now() - t < 12_000, `the server stops cleanly in ${((Date.now() - t) / 1000).toFixed(1)} s`);
  console.log('The drill passed.');
} catch (e) {
  console.error((e as Error).message); try { console.error(compose(['logs', '--tail', '20'])); } catch { /* nothing to show */ }
  process.exitCode = 1;
} finally {
  try { run('docker', ['rm', '-f', `${project}-setup`]); } catch { /* already gone */ }
  compose(['down', '-v', '--remove-orphans']); try { run('docker', ['rmi', `nox-rail-public-preview:${old}`]); } catch { /* never made */ }
}
