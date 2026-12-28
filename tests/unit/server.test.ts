import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { brotliDecompressSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp, proxyHops } from '../../server/app.ts';
import { setUser } from '../../server/auth.ts';
import { backup, inspect, restore } from '../../server/backup.ts';
import { openDb, seed, type Db } from '../../server/db.ts';
import { updateLine } from '../../src/core/editor/ops.ts';
import type { Bundle } from '../../src/core/schema.ts';
import { bundleOf, cross } from './fixtures.ts';

const PW = 'only-for-this-test-run';
let db: Db, app: FastifyInstance, dir: string, b: Bundle;
const write = (x: Bundle) => { for (const [d, v] of [['networks', x.network], ['geometry', x.geometry], ['layouts', x.layout]] as const) { mkdirSync(join(dir, d), { recursive: true }); writeFileSync(join(dir, d, `${x.network.id}.json`), JSON.stringify(v)); } };
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nox-')); b = bundleOf(cross()); write(b); db = openDb(':memory:'); seed(db, dir); setUser(db, 'editor', PW); app = buildApp(db, { dist: false }); });
async function signIn() {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'editor', password: PW } }), c = r.cookies[0];
  return { r, c, headers: { cookie: `${c.name}=${c.value}`, 'x-nox-csrf': r.json().csrf as string } };
}
describe('server', () => {
  it('advertises only published public network pages in the sitemap', async () => {
    const sitemap = await app.inject({ url: '/sitemap.xml', headers: { host: 'untrusted.example' } });
    expect(sitemap.statusCode).toBe(200);
    expect(sitemap.headers['content-type']).toContain('application/xml');
    expect(sitemap.body).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    for (const path of ['/', '/coverage', '/coverage/updates', '/about', '/test']) expect(sitemap.body).toContain('<loc>http://localhost:8897' + path + '</loc>');
    expect(sitemap.body).not.toContain('untrusted.example');
    expect(sitemap.body).not.toContain('/admin');
    db.prepare("UPDATE networks SET state = 'archived' WHERE id = 'test'").run();
    expect((await app.inject('/sitemap.xml')).body).not.toContain('http://localhost:8897/test</loc>');
    const robots = await app.inject('/robots.txt');
    expect(robots.headers['content-type']).toContain('text/plain');
    expect(robots.body).toContain('Disallow: /');
    expect(robots.body).not.toContain('rail.noxtransit.com');
  });
  it('serves the catalogue and networks with validators for caching', async () => {
    const c = await app.inject('/api/catalog'); expect(c.json()).toHaveLength(1); expect(c.json()[0].counts).toEqual({ lines: 2, stations: 9, interchanges: 1, services: 4, heritage: 0, night: 0 });
    const n = await app.inject('/api/networks/test'); expect(n.json().network.id).toBe('test'); expect((await app.inject({ url: '/api/networks/test', headers: { 'if-none-match': n.headers.etag as string } })).statusCode).toBe(304);
    expect((await app.inject('/api/networks/none')).statusCode).toBe(404); expect((await app.inject('/api/search?q=g')).json().stations[0].station).toBe('g');
  });
  it('keeps visitors out of the editor', async () => {
    for (const [method, url] of [['GET', '/networks'], ['POST', '/networks'], ['GET', '/networks/test'], ['PUT', '/networks/test/draft'], ['POST', '/networks/test/publish'], ['POST', '/networks/test/archive'], ['DELETE', '/networks/test/draft'], ['GET', '/audit']] as const) expect((await app.inject({ method, url: `/api/admin${url}`, ...(method !== 'GET' && { payload: {} }) })).statusCode).toBe(401);
    const { headers } = await signIn(); expect((await app.inject({ method: 'POST', url: '/api/admin/networks/test/archive', headers: { cookie: headers.cookie }, payload: { archived: true } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/admin/networks', headers: { cookie: 'nox_session=forged' } })).statusCode).toBe(401);
  });
  it('signs in with a locked-down cookie, limits guessing and signs out', async () => {
    const { r, c, headers } = await signIn(); expect(c).toMatchObject({ httpOnly: true, sameSite: 'Strict' }); expect(r.json().username).toBe('editor'); expect(db.prepare('SELECT token FROM sessions').pluck().get()).not.toBe(c.value); expect(String(db.prepare('SELECT password FROM users').pluck().get())).toMatch(/^scrypt\$/);
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers }); expect((await app.inject({ url: '/api/auth/me', headers })).statusCode).toBe(401);
    let last = 0; for (let i = 0; i < 9; i++) last = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'editor', password: 'wrong' }, remoteAddress: '10.9.8.7' })).statusCode; expect(last).toBe(429);
    expect(() => setUser(db, 'x', PW)).toThrow(); expect(() => setUser(db, 'editor2', 'short')).toThrow(/12/);
  });
  it('drafts, publishes, compares and restores', async () => {
    const { headers } = await signIn(), put = (bundle: Bundle, version: number) => app.inject({ method: 'PUT', url: '/api/admin/networks/test/draft', headers, payload: { bundle, version } });
    const red = updateLine(b, '1', { color: '#ff0000' }); expect((await put(red, 0)).json().version).toBe(1); expect((await put(red, 0)).statusCode).toBe(409);
    expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#0f3f93');
    const p = await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1, message: 'Red line' } }); expect(p.statusCode).toBe(200); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#ff0000');
    const revs = (await app.inject({ url: '/api/admin/networks/test/revisions', headers })).json(); expect(revs.map((r: any) => [r.kind, r.live, r.message])).toEqual([['editor', true, 'Red line'], ['dataset', false, 'Imported dataset']]);
    const v = await app.inject({ method: 'POST', url: `/api/admin/networks/test/revisions/${revs[1].id}/restore`, headers, payload: {} }); expect(v.json().version).toBe(1); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#ff0000');
    await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1 } }); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#0f3f93');
    expect((await app.inject({ url: '/api/admin/audit', headers })).json().map((x: any) => x.action)).toEqual(['publish', 'restore', 'publish']);
  });
  it('refuses to publish broken networks', async () => {
    const { headers } = await signIn(), bad = structuredClone(b); bad.network.services[0].stations.push('ghost'); await app.inject({ method: 'PUT', url: '/api/admin/networks/test/draft', headers, payload: { bundle: bad, version: 0 } });
    const r = await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1 } }); expect(r.statusCode).toBe(422); expect(r.json().issues[0].code).toBe('missing-station');
  });
  it('creates, duplicates and archives', async () => {
    const { headers } = await signIn(), post = (url: string, payload: unknown) => app.inject({ method: 'POST', url: `/api/admin/networks${url}`, headers, payload: payload as object });
    expect((await post('', b)).statusCode).toBe(409); const c = await post('/test/duplicate', { id: 'copy' }); expect(c.statusCode).toBe(201); expect((await app.inject('/api/networks/copy')).statusCode).toBe(404);
    const again = structuredClone(b); again.network.id = 'coverage'; expect((await post('', again)).statusCode).toBe(400);
    await post('/copy/publish', { version: 1 }); expect((await app.inject('/api/networks/copy')).json().network.id).toBe('copy'); await post('/copy/archive', { archived: true }); expect((await app.inject('/api/networks/copy')).statusCode).toBe(404); await post('/copy/archive', { archived: false }); expect((await app.inject('/api/networks/copy')).statusCode).toBe(200);
  });
  it('archives a network that left the dataset and brings it back', async () => {
    write({ network: { ...b.network, id: 'other' }, geometry: { ...b.geometry, networkId: 'other' }, layout: { ...b.layout, networkId: 'other' } }); expect(seed(db, dir)).toMatchObject({ added: 1 });
    for (const d of ['networks', 'geometry', 'layouts']) rmSync(join(dir, d, 'test.json')); expect(seed(db, dir)).toMatchObject({ retired: 1, same: 1 }); expect((await app.inject('/api/networks/test')).statusCode).toBe(404); expect((await app.inject('/api/catalog')).json()).toHaveLength(1); expect(seed(db, dir)).toMatchObject({ retired: 0 });
    write(b); expect(seed(db, dir)).toMatchObject({ updated: 1 }); expect((await app.inject('/api/networks/test')).statusCode).toBe(200);
  });
  it('refreshes the dataset without touching edited networks', async () => {
    write(updateLine(b, '1', { color: '#00ff00' })); expect(seed(db, dir)).toMatchObject({ updated: 1 }); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#00ff00'); expect(seed(db, dir)).toMatchObject({ same: 1 });
    const { headers } = await signIn(); await app.inject({ method: 'PUT', url: '/api/admin/networks/test/draft', headers, payload: { bundle: updateLine(b, '1', { color: '#ff0000' }), version: 0 } }); await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1 } });
    write(updateLine(b, '1', { color: '#0000ff' })); expect(seed(db, dir)).toMatchObject({ held: 1, updated: 0 }); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#ff0000'); expect((await app.inject({ url: '/api/admin/networks/test/revisions', headers })).json()).toHaveLength(4);
  });
  it('sends compressed networks that hold the same data', async () => {
    const plain = (await app.inject('/api/networks/test')).json(), r = await app.inject({ url: '/api/networks/test', headers: { 'accept-encoding': 'gzip, br' } });
    expect(r.headers['content-encoding']).toBe('br'); expect(JSON.parse(brotliDecompressSync(r.rawPayload).toString())).toEqual(plain); expect(plain.revision).toBeGreaterThan(0);
  });
  it('reads large bodies only from signed-in editors', async () => {
    const payload = { filler: 'x'.repeat(200_000) }; expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload })).statusCode).toBe(413);
    expect((await app.inject({ method: 'POST', url: '/api/admin/networks', payload })).statusCode).toBe(401); const { headers } = await signIn();
    expect((await app.inject({ method: 'POST', url: '/api/admin/networks', payload, headers })).statusCode).toBe(422); expect((await app.inject({ method: 'POST', url: '/api/admin/networks/test/archive', payload, headers })).statusCode).toBe(413);
  });
  it('does not let a visitor make up an address behind a proxy', async () => {
    process.env.NOX_TRUST_PROXY = '1'; const p = buildApp(db, { dist: false }); delete process.env.NOX_TRUST_PROXY; let last = 0;
    for (let i = 0; i < 9; i++) last = (await p.inject({ method: 'POST', url: '/api/auth/login', payload: { username: `guess${i}`, password: 'wrong' }, headers: { 'x-forwarded-for': `1.2.3.${i}, 198.51.100.7` } })).statusCode;
    expect(last).toBe(429); expect(proxyHops('yes')).toBe(false); expect(proxyHops(undefined)).toBe(false);
    const s = await p.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'editor', password: PW }, headers: { 'x-forwarded-proto': 'https', 'x-forwarded-for': '198.51.100.8' } }); expect(s.cookies[0].secure).toBe(true); expect(s.headers['strict-transport-security']).toBeDefined();
  });
  it('slows down guessing one account from many addresses', async () => {
    let last = 0; for (let i = 0; i < 41; i++) last = (await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'nobody', password: 'x' }, remoteAddress: `10.1.0.${i}` })).statusCode; expect(last).toBe(429);
  });
  it('reports whether it is ready', async () => {
    expect((await app.inject('/api/health')).json()).toEqual({ ok: true, networks: 1 }); expect((await buildApp(openDb(':memory:'), { dist: false }).inject('/api/health')).statusCode).toBe(503);
  });
  it('keeps three dataset versions and everything a person published', async () => {
    for (const c of ['#000001', '#000002', '#000003', '#000004', '#000005']) { write(updateLine(b, '1', { color: c })); seed(db, dir); }
    expect(db.prepare('SELECT COUNT(*) FROM revisions').pluck().get()).toBe(3); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#000005');
    const { headers } = await signIn(); await app.inject({ method: 'PUT', url: '/api/admin/networks/test/draft', headers, payload: { bundle: updateLine(b, '1', { color: '#ff0000' }), version: 0 } }); await app.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1 } });
    for (const c of ['#000006', '#000007', '#000008', '#000009']) { write(updateLine(b, '1', { color: c })); seed(db, dir); }
    expect(db.prepare('SELECT kind, COUNT(*) AS n FROM revisions GROUP BY kind ORDER BY kind').all()).toEqual([{ kind: 'dataset', n: 3 }, { kind: 'editor', n: 1 }]); expect((await app.inject('/api/networks/test')).json().network.lines[0].color).toBe('#ff0000');
  });
  it('keeps edits after a restart, and brings them back from a backup', async () => {
    const file = join(dir, 'live.sqlite'), saves = join(dir, 'backups'), color = (d: Db) => buildApp(d, { dist: false }).inject('/api/networks/test').then((r) => r.json().network.lines[0].color as string);
    let live = openDb(file); seed(live, dir); const n = structuredClone(updateLine(b, '1', { color: '#ff0000' })); setUser(live, 'editor', PW); const a = buildApp(live, { dist: false }), s = await a.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'editor', password: PW } }), headers = { cookie: `${s.cookies[0].name}=${s.cookies[0].value}`, 'x-nox-csrf': s.json().csrf };
    await a.inject({ method: 'PUT', url: '/api/admin/networks/test/draft', headers, payload: { bundle: n, version: 0 } }); await a.inject({ method: 'POST', url: '/api/admin/networks/test/publish', headers, payload: { version: 1 } });
    const saved = backup(file, saves); live.close(); live = openDb(file); expect(seed(live, dir)).toMatchObject({ same: 1 }); expect(await color(live)).toBe('#ff0000');
    live.prepare("DELETE FROM drafts").run(); live.prepare("UPDATE networks SET state = 'archived'").run(); live.close();
    const old = restore(saved, file); live = openDb(file); expect(await color(live)).toBe('#ff0000'); expect(existsSync(old!)).toBe(true); live.close();
    for (let i = 1; i < 6; i++) backup(file, saves, 3, new Date(Date.UTC(2030, 0, i))); expect(readdirSync(saves)).toHaveLength(3);
    writeFileSync(join(dir, 'junk.sqlite'), 'not a database at all'); expect(() => inspect(join(dir, 'junk.sqlite'))).toThrow(/not a Nox/); expect(() => restore(join(dir, 'junk.sqlite'), file)).toThrow(); live = openDb(file); expect(await color(live)).toBe('#ff0000'); live.close();
  });
});
