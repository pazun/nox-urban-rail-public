import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import statics from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { brotliCompressSync, constants, gunzipSync } from 'node:zlib';
import { z } from 'zod';
import { id as IdSchema, migrate as migrateDoc, type Bundle, type CatalogEntry, type Names } from '../src/core/schema.ts';
import { RESERVED_IDS } from '../src/core/places.ts';
import { fold, matchScore, searchKeys } from '../src/core/text.ts';
import { parseBundle, validate } from '../src/core/validate.ts';
import { login, logout, session } from './auth.ts';
import { addRevision, index, now, pack, unpack, type Db } from './db.ts';

declare module 'fastify' { interface FastifyRequest { user?: string } }
interface NetRow { id: string; state: string; owner: string; published_revision: number | null; updated_at: string }

/** How many proxies stand in front. Only their entries of X-Forwarded-For count, so a visitor cannot make up an address. */
export const proxyHops = (v?: string): false | ((address: string, hop: number) => boolean) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 10 ? (_, hop) => hop < n : false; };
/** Only the editor sends whole networks, and only after its session has been checked. */
const EDITOR_BODY = 48 * 1024 * 1024;
/** A small least-recently-used cache. */
class Recent<V> {
  private m = new Map<string, V>(); private max: number;
  constructor(max: number) { this.max = max; }
  get(k: string) { const v = this.m.get(k); if (v !== undefined) { this.m.delete(k); this.m.set(k, v); } return v; }
  set(k: string, v: V) { this.m.set(k, v); if (this.m.size > this.max) this.m.delete(this.m.keys().next().value!); return v; }
}

export function buildApp(db: Db, opts: { logger?: boolean; dist?: string | false } = {}): FastifyInstance {
  const root = Fastify({ logger: opts.logger ?? false, bodyLimit: 16 * 1024, trustProxy: proxyHops(process.env.NOX_TRUST_PROXY) });
  root.register(cookie);
  root.register(compress, { global: true, threshold: 1024, encodings: ['br', 'gzip'], brotliOptions: { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } } });
  root.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const code = err.statusCode ?? 500;
    if (code >= 500) root.log.error(err);
    reply.code(code).send({ error: code >= 500 ? 'The server could not finish this request. Try again.' : err.message });
  });
  // Routes register after the plugins above have loaded, so that compression applies to them.
  root.register(async (app) => { routes(app, db, opts); });
  return root;
}

function routes(app: FastifyInstance, db: Db, opts: { dist?: string | false }) {
  app.addHook('onSend', async (req, reply) => {
    if (req.protocol === 'https') reply.header('strict-transport-security', 'max-age=15552000');
    reply.header('x-content-type-options', 'nosniff').header('referrer-policy', 'strict-origin-when-cross-origin').header('x-frame-options', 'DENY');
    reply.header('content-security-policy', "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tiles.openfreemap.org; font-src 'self' data:; connect-src 'self' https://tiles.openfreemap.org; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  });
  // ---------- public, read only ----------
  let catalogCache: { key: string; body: string } | null = null, cityCache: { key: string; rows: { id: string; keys: string[]; stations: number }[] } | null = null;
  const answers = new Recent<object>(300), bodies = new Recent<Buffer>(40);
  const stamp = () => String(db.prepare("SELECT COALESCE(MAX(updated_at), '') || COUNT(*) || COALESCE(SUM(state = 'published'), 0) FROM networks").pluck().get());
  const catalog = (): string => {
    const key = stamp();
    if (catalogCache?.key !== key) catalogCache = { key, body: `[${(db.prepare("SELECT c.entry FROM catalog c JOIN networks n ON n.id = c.network_id WHERE n.state = 'published' ORDER BY n.id").pluck().all() as string[]).join(',')}]` };
    return catalogCache.body;
  };
  const cached = (req: FastifyRequest, reply: FastifyReply, tag: string, body: () => string | object | Buffer) => {
    const etag = `W/"${tag}"`;
    reply.header('etag', etag).header('cache-control', 'public, max-age=0, must-revalidate').type('application/json');
    return req.headers['if-none-match'] === etag ? reply.code(304).send() : body();
  };
  /** Ready only when the database answers and holds networks to show. */
  app.get('/api/health', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    try { const n = db.prepare("SELECT COUNT(*) FROM networks WHERE state = 'published'").pluck().get() as number; return reply.code(n ? 200 : 503).send({ ok: n > 0, networks: n }); } catch { return reply.code(503).send({ ok: false, networks: 0 }); }
  });
  // Search engines see only the public catalogue, never drafts, archived networks or editor routes.
  app.get('/sitemap.xml', async (_req, reply) => {
    const ids = db.prepare("SELECT n.id FROM networks n JOIN catalog c ON c.network_id = n.id WHERE n.state = 'published' AND n.published_revision IS NOT NULL ORDER BY n.id").pluck().all() as string[];
    const paths = ['/', '/coverage', '/coverage/updates', '/about', ...ids.map((id) => '/' + encodeURIComponent(id))];
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + paths.map((path) => '  <url><loc>http://localhost:8897' + path + '</loc></url>').join('\n') + '\n</urlset>\n';
    return reply.type('application/xml; charset=utf-8').header('cache-control', 'public, max-age=300').send(xml);
  });
  app.get('/robots.txt', async (_req, reply) => reply.type('text/plain; charset=utf-8').header('cache-control', 'public, max-age=300').send('User-agent: *\nDisallow: /\n'));
  app.get('/api/catalog', async (req, reply) => cached(req, reply, `c${Buffer.from(stamp()).toString('base64url')}`, catalog));
  app.get<{ Params: { id: string } }>('/api/networks/:id', async (req, reply) => {
    const n = db.prepare("SELECT n.published_revision AS rev, r.bundle FROM networks n JOIN revisions r ON r.id = n.published_revision WHERE n.id = ? AND n.state = 'published'").get(req.params.id) as { rev: number; bundle: Uint8Array } | undefined;
    if (!n) return reply.code(404).send({ error: 'There is no published network with this address.' });
    const key = `n${req.params.id}-${n.rev}`;
    // The stored text goes out as it is; parsing it here would only cost time.
    const body = () => `{"revision":${n.rev},${gunzipSync(n.bundle).toString('utf8').slice(1)}`;
    reply.header('vary', 'accept-encoding');
    return cached(req, reply, key, () => {
      if (!/\bbr\b/.test(String(req.headers['accept-encoding'] ?? ''))) return body();
      reply.header('content-encoding', 'br'); return bodies.get(key) ?? bodies.set(key, brotliCompressSync(body(), { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } }));
    });
  });
  app.get<{ Querystring: { q?: string; limit?: string } }>('/api/search', async (req) => {
    const q = fold(String(req.query.q ?? '').slice(0, 80)), limit = Math.min(40, Math.max(1, Math.floor(Number(req.query.limit)) || 20));
    if (!q) return { cities: [], stations: [] };
    const key = stamp(), ask = `${key}|${limit}|${q}`, had = answers.get(ask); if (had) return had;
    if (cityCache?.key !== key) cityCache = { key, rows: (JSON.parse(catalog()) as CatalogEntry[]).map((e) => ({ id: e.id, keys: searchKeys(e.city, [...Object.values(e.names), ...e.aliases]), stations: e.counts.stations })) };
    const cities = cityCache.rows.map((e) => ({ e, s: matchScore(e.keys, q) })).filter((x) => x.s).sort((a, b) => b.s - a.s || b.e.stations - a.e.stations).slice(0, 8).map((x) => x.e.id);
    // SQLite finds the best few hundred by the same steps as matchScore (whole name, start of name, start of word, anywhere); the exact order is settled here.
    const found = db.prepare(`WITH a(q) AS (SELECT ?) SELECT s.network_id AS network, s.station_id AS station, s.names, s.keys, s.colors, LENGTH(s.colors) AS n,
        CASE WHEN INSTR(CHAR(10) || s.keys || CHAR(10), CHAR(10) || a.q || CHAR(10)) THEN 3 WHEN INSTR(CHAR(10) || s.keys, CHAR(10) || a.q) THEN 2 WHEN INSTR(s.keys, ' ' || a.q) THEN 1 ELSE 0 END AS tier
      FROM a, station_index s JOIN networks n ON n.id = s.network_id WHERE n.state = 'published' AND INSTR(s.keys, a.q) ORDER BY tier DESC, n DESC LIMIT 400`).all(q) as { network: string; station: string; names: string; keys: string; colors: string; n: number }[];
    const stations = found.map((r) => ({ r, s: matchScore(r.keys.split('\n'), q) })).filter((x) => x.s >= 40).sort((a, b) => b.s - a.s || b.r.n - a.r.n).slice(0, limit).map(({ r }) => ({ network: r.network, station: r.station, names: JSON.parse(r.names) as Names, colors: r.colors.split(',') }));
    return answers.set(ask, { cities, stations });
  });

  // ---------- session ----------
  app.post('/api/auth/login', async (req, reply) => {
    const b = z.object({ username: z.string().max(100), password: z.string().max(400) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: 'Enter a username and a password.' });
    return login(db, req, reply, b.data.username, b.data.password);
  });
  app.get('/api/auth/me', async (req, reply) => session(db, req) ?? reply.code(401).send({ error: 'Not signed in.', setup: db.prepare('SELECT COUNT(*) FROM users').pluck().get() === 0 }));
  app.post('/api/auth/logout', async (req, reply) => logout(db, req, reply));

  // ---------- editor: everything below needs a session, and writes need the CSRF token ----------
  app.register(async (a) => {
    // Runs before the body is read, so that strangers cannot send large files.
    a.addHook('onRequest', async (req, reply) => {
      const s = session(db, req);
      if (!s) return reply.code(401).send({ error: 'Sign in to use the editor.' });
      if (req.method !== 'GET' && req.headers['x-nox-csrf'] !== s.csrf) return reply.code(403).send({ error: 'This page is out of date. Reload it and try again.' });
      req.user = s.username;
    });
    a.addHook('onSend', async (_r, reply) => { reply.header('cache-control', 'no-store'); });
    const net = (id: string) => db.prepare('SELECT * FROM networks WHERE id = ?').get(id) as NetRow | undefined;
    const audit = (req: FastifyRequest, action: string, id: string | null, detail = '') => db.prepare('INSERT INTO audit (at, username, action, network_id, detail) VALUES (?,?,?,?,?)').run(now(), req.user, action, id, detail);
    const gone = (reply: FastifyReply) => reply.code(404).send({ error: 'This network does not exist.' });

    a.get('/networks', async () => (db.prepare('SELECT n.*, d.updated_at AS draft_at, d.author AS draft_by, c.entry, r.counts, r.kind FROM networks n LEFT JOIN drafts d ON d.network_id = n.id LEFT JOIN catalog c ON c.network_id = n.id LEFT JOIN revisions r ON r.id = n.published_revision ORDER BY COALESCE(d.updated_at, n.updated_at) DESC').all() as any[])
      .map((x) => { const e = x.entry ? JSON.parse(x.entry) : null, d = !e && x.draft_at ? unpack(db.prepare('SELECT bundle FROM drafts WHERE network_id = ?').pluck().get(x.id) as Uint8Array).network : null; return { id: x.id, state: x.state, owner: x.owner, updated: x.updated_at, draftAt: x.draft_at, draftBy: x.draft_by, city: e?.city ?? d?.city ?? { local: x.id }, names: e?.names ?? d?.names ?? { local: x.id }, country: e?.country ?? d?.country ?? 'XX', colors: e?.colors ?? [], counts: e?.counts ?? { lines: d?.lines.length ?? 0, stations: d?.stations.length ?? 0 }, coverage: e?.coverage?.status }; }));

    /** Create a network from a complete bundle: a blank one, an import or a duplicate. It starts as a draft. */
    a.post('/networks', { bodyLimit: EDITOR_BODY }, async (req, reply) => {
      const { bundle, issues } = parseBundle(migrateDoc(req.body));
      if (!bundle) return reply.code(422).send({ error: 'This network file is not valid.', issues });
      const id = bundle.network.id;
      if (RESERVED_IDS.includes(id)) return reply.code(400).send({ error: `"${id}" is the address of another page. Choose a different one.` });
      if (net(id)) return reply.code(409).send({ error: `A network with the address "${id}" already exists. Choose another one.` });
      db.transaction(() => {
        db.prepare("INSERT INTO networks (id, state, owner, updated_at) VALUES (?, 'unpublished', 'editor', ?)").run(id, now());
        db.prepare('INSERT INTO drafts VALUES (?, 1, NULL, ?, ?, ?)').run(id, req.user, now(), pack(bundle));
        audit(req, 'create', id);
      })();
      return reply.code(201).send({ id, version: 1 });
    });
    a.get<{ Params: { id: string } }>('/networks/:id', async (req, reply) => {
      const n = net(req.params.id); if (!n) return gone(reply);
      const d = db.prepare('SELECT * FROM drafts WHERE network_id = ?').get(n.id) as { version: number; bundle: Uint8Array; updated_at: string; author: string; base_revision: number | null } | undefined;
      const pub = n.published_revision ? (db.prepare('SELECT bundle FROM revisions WHERE id = ?').pluck().get(n.published_revision) as Uint8Array) : null;
      const b = d ? d.bundle : pub; if (!b) return gone(reply);
      return { state: n.state, owner: n.owner, publishedRevision: n.published_revision, draft: d ? { version: d.version, updated: d.updated_at, author: d.author, base: d.base_revision } : null, bundle: unpack(b) };
    });
    a.put<{ Params: { id: string }; Body: { version: number; bundle: unknown } }>('/networks/:id/draft', { bodyLimit: EDITOR_BODY }, async (req, reply) => {
      const n = net(req.params.id); if (!n) return gone(reply);
      const { bundle, issues } = parseBundle(req.body?.bundle);
      if (!bundle) return reply.code(422).send({ error: 'The draft could not be saved because some fields are not valid.', issues });
      if (bundle.network.id !== n.id) return reply.code(400).send({ error: 'The address of an existing network cannot change. Duplicate it instead.' });
      const have = (db.prepare('SELECT version FROM drafts WHERE network_id = ?').pluck().get(n.id) as number | undefined) ?? 0;
      if (have !== req.body.version) return reply.code(409).send({ error: 'Someone saved a newer draft. Reload to continue from it.', version: have });
      db.prepare('INSERT INTO drafts VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(network_id) DO UPDATE SET version = excluded.version, author = excluded.author, updated_at = excluded.updated_at, bundle = excluded.bundle').run(n.id, have + 1, n.published_revision, req.user, now(), pack(bundle));
      return { version: have + 1, updated: now() };
    });
    a.delete<{ Params: { id: string } }>('/networks/:id/draft', async (req, reply) => {
      const n = net(req.params.id); if (!n) return gone(reply);
      if (!n.published_revision) return reply.code(409).send({ error: 'This network has never been published, so its draft is the only copy. Archive it instead.' });
      db.prepare('DELETE FROM drafts WHERE network_id = ?').run(n.id); audit(req, 'discard-draft', n.id);
      return { ok: true };
    });
    a.post<{ Params: { id: string }; Body: { message?: string; version: number } }>('/networks/:id/publish', async (req, reply) => {
      const n = net(req.params.id); if (!n) return gone(reply);
      const d = db.prepare('SELECT version, bundle FROM drafts WHERE network_id = ?').get(n.id) as { version: number; bundle: Uint8Array } | undefined;
      if (!d) return reply.code(409).send({ error: 'There is no draft to publish.' });
      if (d.version !== req.body?.version) return reply.code(409).send({ error: 'Someone saved a newer draft. Reload to continue from it.', version: d.version });
      const b = unpack(d.bundle), report = validate(b.network, b.layout);
      if (!report.ok) return reply.code(422).send({ error: `Fix ${report.errors} error(s) before publishing.`, issues: report.issues });
      const t = now(); b.network.coverage.updated = t.slice(0, 10);
      const rev = db.transaction(() => {
        const r = addRevision(db, b, 'editor', req.user!, (req.body.message ?? '').trim().slice(0, 300) || 'Published from the editor');
        db.prepare("UPDATE networks SET state = 'published', owner = 'editor', published_revision = ?, updated_at = ? WHERE id = ?").run(r, t, n.id);
        db.prepare('DELETE FROM drafts WHERE network_id = ?').run(n.id);
        index(db, b, t.slice(0, 10)); audit(req, 'publish', n.id, `revision ${r}`);
        return r;
      })();
      return { revision: rev, warnings: report.warnings };
    });
    a.get<{ Params: { id: string } }>('/networks/:id/revisions', async (req, reply) => {
      const n = net(req.params.id); if (!n) return gone(reply);
      return (db.prepare('SELECT id, kind, message, author, created_at AS created, counts FROM revisions WHERE network_id = ? ORDER BY id DESC').all(n.id) as any[]).map((r) => ({ ...r, counts: JSON.parse(r.counts), live: r.id === n.published_revision }));
    });
    const rev = (id: string, r: string) => db.prepare('SELECT bundle FROM revisions WHERE network_id = ? AND id = ?').pluck().get(id, Number(r)) as Uint8Array | undefined;
    a.get<{ Params: { id: string; rev: string } }>('/networks/:id/revisions/:rev', async (req, reply) => { const b = rev(req.params.id, req.params.rev); return b ? unpack(b) : reply.code(404).send({ error: 'This revision does not exist.' }); });
    /** Restoring makes the old version the current draft. It goes live only after the usual checks and Publish. */
    a.post<{ Params: { id: string; rev: string } }>('/networks/:id/revisions/:rev/restore', async (req, reply) => {
      const n = net(req.params.id), b = rev(req.params.id, req.params.rev);
      if (!n || !b) return reply.code(404).send({ error: 'This revision does not exist.' });
      const v = ((db.prepare('SELECT version FROM drafts WHERE network_id = ?').pluck().get(n.id) as number | undefined) ?? 0) + 1;
      db.prepare('INSERT INTO drafts VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(network_id) DO UPDATE SET version = excluded.version, author = excluded.author, updated_at = excluded.updated_at, bundle = excluded.bundle').run(n.id, v, n.published_revision, req.user, now(), b);
      audit(req, 'restore', n.id, `revision ${req.params.rev}`);
      return { version: v };
    });
    a.post<{ Params: { id: string }; Body: { id: string } }>('/networks/:id/duplicate', async (req, reply) => {
      const n = net(req.params.id); if (!n) return gone(reply);
      const nid = IdSchema.safeParse(req.body?.id); if (!nid.success) return reply.code(400).send({ error: 'Use letters, digits and dashes for the new address.' });
      if (RESERVED_IDS.includes(nid.data)) return reply.code(400).send({ error: `"${nid.data}" is the address of another page. Choose a different one.` });
      if (net(nid.data)) return reply.code(409).send({ error: `A network with the address "${nid.data}" already exists. Choose another one.` });
      const src = (db.prepare('SELECT bundle FROM drafts WHERE network_id = ?').pluck().get(n.id) ?? db.prepare('SELECT bundle FROM revisions WHERE id = ?').pluck().get(n.published_revision)) as Uint8Array, b: Bundle = unpack(src);
      b.network.id = b.geometry.networkId = b.layout.networkId = nid.data;
      for (const k of Object.keys(b.network.names)) b.network.names[k] += ' (copy)';
      db.transaction(() => { db.prepare("INSERT INTO networks (id, state, owner, updated_at) VALUES (?, 'unpublished', 'editor', ?)").run(nid.data, now()); db.prepare('INSERT INTO drafts VALUES (?, 1, NULL, ?, ?, ?)').run(nid.data, req.user, now(), pack(b)); audit(req, 'duplicate', nid.data, `from ${n.id}`); })();
      return reply.code(201).send({ id: nid.data, version: 1 });
    });
    a.post<{ Params: { id: string }; Body: { archived: boolean } }>('/networks/:id/archive', async (req, reply) => {
      const n = net(req.params.id); if (!n) return gone(reply);
      const state = req.body?.archived ? 'archived' : n.published_revision ? 'published' : 'unpublished';
      db.prepare('UPDATE networks SET state = ?, updated_at = ? WHERE id = ?').run(state, now(), n.id); audit(req, req.body?.archived ? 'archive' : 'unarchive', n.id);
      return { state };
    });
    a.get('/audit', async () => db.prepare('SELECT at, username, action, network_id AS network, detail FROM audit ORDER BY id DESC LIMIT 200').all());
  }, { prefix: '/api/admin' });

  const dist = opts.dist === false ? null : resolve(opts.dist ?? join(import.meta.dirname, '../dist'));
  if (dist && existsSync(dist)) {
    app.register(statics, { root: dist, setHeaders: (res, p) => { res.header('cache-control', /\/assets\//.test(p) ? 'public, max-age=31536000, immutable' : 'no-cache'); } });
    app.setNotFoundHandler((req, reply) => (req.url.startsWith('/api/') || req.method !== 'GET' ? reply.code(404).send({ error: 'Nothing here.' }) : reply.sendFile('index.html')));
  } else app.setNotFoundHandler((_r, reply) => reply.code(404).send({ error: 'Nothing here.' }));
}
