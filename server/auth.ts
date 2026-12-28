import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { now, type Db } from './db.ts';

const N = 2 ** 15, COOKIE = 'nox_rail_session', TTL = 12 * 3600_000;
export const MIN_PASSWORD = 12;
export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  return `scrypt$${N}$${salt.toString('base64')}$${scryptSync(pw, salt, 32, { N, maxmem: 128 * N * 8 * 2 }).toString('base64')}`;
}
/** Runs beside the event loop, so that other visitors do not wait for it. */
export function checkPassword(pw: string, stored: string): Promise<boolean> {
  const [, n, salt, hash] = stored.split('$'), want = Buffer.from(hash, 'base64');
  return new Promise((done, fail) => scrypt(pw, Buffer.from(salt, 'base64'), 32, { N: +n, maxmem: 128 * +n * 8 * 2 }, (e, got) => (e ? fail(e) : done(timingSafeEqual(got, want)))));
}
export function setUser(db: Db, username: string, pw: string) {
  if (!/^[\w.@-]{3,60}$/.test(username)) throw new Error('Use 3 to 60 letters, digits, dots, dashes or underscores for the username.');
  if (pw.length < MIN_PASSWORD) throw new Error(`Use a password with at least ${MIN_PASSWORD} characters.`);
  db.prepare('INSERT INTO users (username, password, created_at) VALUES (?, ?, ?) ON CONFLICT(username) DO UPDATE SET password = excluded.password').run(username, hashPassword(pw), now());
  db.prepare('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ?)').run(username);
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const DUMMY = hashPassword(randomBytes(12).toString('hex'));
/** Failed sign-ins of the last five minutes, by address and by account name. The account limit slows down guessing from many addresses. */
const tries = new Map<string, { n: number; until: number }>(), LIMIT = { ip: 8, name: 40 }, WAIT = 300_000;
const failed = (k: string) => { const t = tries.get(k); return t && t.until > Date.now() ? t.n : 0; };
const fail = (k: string) => { if (tries.size > 5000) for (const [x, t] of tries) if (t.until <= Date.now()) tries.delete(x); tries.set(k, { n: failed(k) + 1, until: Date.now() + WAIT }); };
let checking = 0;

export async function login(db: Db, req: FastifyRequest, reply: FastifyReply, username: string, pw: string) {
  const ip = `ip ${req.ip}`, name = `name ${username.toLowerCase()}`;
  if (failed(ip) >= LIMIT.ip || failed(name) >= LIMIT.name) return reply.code(429).send({ error: 'Too many attempts. Wait five minutes, then try again.' });
  if (checking >= 4) return reply.code(503).header('retry-after', '2').send({ error: 'The server is busy. Try again in a moment.' });
  const u = db.prepare('SELECT id, username, password FROM users WHERE username = ?').get(username) as { id: number; username: string; password: string } | undefined;
  // Count the attempt first, so that many at once cannot slip past the limit. Unknown names are hashed too, so that timing does not reveal which accounts exist.
  fail(ip); fail(name); checking++;
  let right = false; try { right = await checkPassword(pw, u?.password ?? DUMMY); } finally { checking--; }
  if (!right || !u) return reply.code(401).send({ error: 'The username or password is not correct.' });
  tries.delete(ip); tries.delete(name);
  const token = randomBytes(32).toString('base64url'), csrf = randomBytes(24).toString('base64url');
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(sha(token), u.id, csrf, Date.now() + TTL);
  reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'strict', secure: req.protocol === 'https', maxAge: TTL / 1000 });
  return { username: u.username, csrf };
}
export function session(db: Db, req: FastifyRequest): { username: string; csrf: string } | null {
  const token = req.cookies[COOKIE];
  if (!token) return null;
  return (db.prepare('SELECT u.username, s.csrf FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?').get(sha(token), Date.now()) as { username: string; csrf: string } | undefined) ?? null;
}
export function logout(db: Db, req: FastifyRequest, reply: FastifyReply) {
  const token = req.cookies[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(sha(token));
  reply.clearCookie(COOKIE, { path: '/' });
  return { ok: true };
}
