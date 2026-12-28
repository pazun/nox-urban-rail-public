/**
 * Octilinear routing. Junctions sit on grid points and every chain becomes a cheapest path along horizontal, vertical
 * and diagonal grid edges (after Bast, Brosi and Storandt, "Metro Maps on Octilinear Grid Graphs", 2020). Costs punish
 * bends, detours from the warped geography, wrong headings at junctions, crossings and shared track. Afterwards each
 * junction is moved to nearby grid points as long as that lowers the total cost.
 */
import { closest } from '../geo.ts';
import type { XY } from '../schema.ts';
import type { Chain, DrawGraph } from './graph.ts';

const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1], LEN = [1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2];
const BEND = [0, 0.8, 2.2, 7, 1e9];
const angDiff = (a: number, b: number) => { const d = Math.abs(a - b) % 8; return d > 4 ? 8 - d : d; };
const dirOf = (a: XY, b: XY) => { const dx = Math.sign(b[0] - a[0]), dy = Math.sign(b[1] - a[1]); for (let d = 0; d < 8; d++) if (DX[d] === dx && DY[d] === dy) return d; return 0; };
const M = 5;

interface Routed { verts: number[]; cost: number }
export class Octi {
  private W: number; private H: number; private ox: number; private oy: number;
  private node: Int32Array; private pass: Int16Array; private used: Int16Array;
  private at = new Map<string, number>(); private idx = new Map<string, number>(); private names: string[] = [];
  readonly routed: (Routed | null)[];
  private inc = new Map<string, number[]>();
  private poly: XY[][]; private devCache: Map<number, number>[];
  private desired: [number, number][];
  private first: [string, string][];
  // Reused search buffers, versioned so that they never need clearing.
  private dist: Float32Array; private from: Int32Array; private ver: Int32Array; private gen = 0;
  private hk = new Float64Array(1 << 16); private hv = new Int32Array(1 << 16); private hn = 0;

  readonly g: DrawGraph; readonly ch: Chain[]; readonly pos: Map<string, XY>;
  constructor(g: DrawGraph, ch: Chain[], pos: Map<string, XY>) {
    this.g = g; this.ch = ch; this.pos = pos;
    const xs = [...pos.values()].map((p) => p[0]), ys = [...pos.values()].map((p) => p[1]);
    const lo = (a: number[]) => a.reduce((x, y) => Math.min(x, y), Infinity), hi = (a: number[]) => a.reduce((x, y) => Math.max(x, y), -Infinity);
    this.ox = Math.floor(lo(xs)) - M; this.oy = Math.floor(lo(ys)) - M;
    this.W = Math.ceil(hi(xs)) - this.ox + M + 1; this.H = Math.ceil(hi(ys)) - this.oy + M + 1;
    const N = this.W * this.H;
    this.node = new Int32Array(N).fill(-1); this.pass = new Int16Array(N); this.used = new Int16Array(N * 4);
    this.dist = new Float32Array(N * 8); this.from = new Int32Array(N * 8); this.ver = new Int32Array(N * 8);
    this.routed = ch.map(() => null);
    ch.forEach((c, i) => { for (const n of new Set([c.a, c.b])) { const l = this.inc.get(n); if (l) l.push(i); else this.inc.set(n, [i]); } });
    for (const n of this.inc.keys()) { this.idx.set(n, this.names.length); this.names.push(n); }
    this.poly = ch.map((c) => [c.a, ...c.mids, c.b].map((n) => pos.get(n)!));
    this.devCache = ch.map(() => new Map());
    const head = (p: XY[]): number => { let q = p[1], i = 1; while (i + 1 < p.length && Math.hypot(q[0] - p[0][0], q[1] - p[0][1]) < 1.4) q = p[++i]; return (Math.atan2(q[1] - p[0][1], q[0] - p[0][0]) / (Math.PI / 4) + 8) % 8; };
    this.desired = this.poly.map((p) => [head(p), head([...p].reverse())]);
    this.first = ch.map((c) => [c.mids[0] ?? c.b, c.mids.at(-1) ?? c.a]);
  }
  private xy(v: number): XY { return [(v % this.W) + this.ox, Math.floor(v / this.W) + this.oy]; }
  private vert(x: number, y: number) { return (y - this.oy) * this.W + (x - this.ox); }
  private edgeIx(v: number, d: number) { return d < 4 ? v * 4 + d : (v + DY[d] * this.W + DX[d]) * 4 + d - 4; }
  private dev(c: number, v: number): number {
    const m = this.devCache[c]; let r = m.get(v);
    if (r === undefined) {
      const p = this.xy(v), P = this.poly[c]; r = Infinity;
      for (let i = 1; i < P.length; i++) { const [q] = closest(p, P[i - 1], P[i]); r = Math.min(r, (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2); }
      r = Math.sqrt(r); r = r < 0.5 ? 0 : 0.45 * (r - 0.3) ** 1.35; m.set(v, r);
    }
    return r;
  }
  /** Port already taken by a chain at a settled junction, as a direction out of the junction. */
  private port(c: number, n: string): number {
    const r = this.routed[c]!, v = this.at.get(n)!, k = r.verts;
    const o = k[0] === v ? k[1] : k[k.length - 2], dx = (o % this.W) - (v % this.W), dy = Math.floor(o / this.W) - Math.floor(v / this.W);
    for (let d = 0; d < 8; d++) if (DX[d] === dx && DY[d] === dy) return d;
    return 0;
  }
  /** Cost of leaving junction n in each direction for chain c. */
  private ports(c: number, n: string, end: 0 | 1): Float32Array {
    const out = new Float32Array(8), want = this.desired[c][end], mine = this.first[c][end];
    const taken: [number, boolean, boolean][] = [];
    if (this.at.has(n)) for (const o of this.inc.get(n)!) if (o !== c && this.routed[o]) {
      const oe = this.ch[o].a === n ? 0 : 1, other = this.first[o][oe], k = mine < other ? `${mine}|${other}` : `${other}|${mine}`;
      let real = Math.abs(want - this.desired[o][oe]) % 8; if (real > 4) real = 8 - real;
      taken.push([this.port(o, n), !!this.g.through.get(n)?.has(k), real >= 2]);
    }
    for (let d = 0; d < 8; d++) {
      let a = Math.abs(d - want) % 8; if (a > 4) a = 8 - a;
      let cost = a <= 0.55 ? 0 : 1.1 * (a - 0.45) ** 1.7;
      for (const [t, thr, open] of taken) {
        const q = angDiff(d, t);
        if (q === 0) cost += 14; else if (q === 1) cost += thr ? (open ? 18 : 6) : 0.7; // a line that really runs on must not double back
        if (thr) cost += q === 4 ? 0 : q === 3 ? 0.7 : q === 2 ? (open ? 3.6 : 2.6) : 0;
      }
      out[d] = cost;
    }
    return out;
  }
  private cands(n: string): [number, number][] {
    const v = this.at.get(n);
    if (v !== undefined) return [[v, 0]];
    const [px, py] = this.pos.get(n)!, out: [number, number][] = [];
    for (const R of [2, 4, 8, 16]) {
      for (let x = Math.round(px) - R; x <= Math.round(px) + R; x++) for (let y = Math.round(py) - R; y <= Math.round(py) + R; y++) {
        if (x < this.ox || y < this.oy || x >= this.ox + this.W || y >= this.oy + this.H) continue;
        const u = this.vert(x, y);
        if (this.node[u] >= 0 || this.pass[u] > 0) continue;
        out.push([u, this.shift(n, u)]);
      }
      if (out.length) break;
    }
    return out;
  }
  private shift(n: string, v: number) { const p = this.xy(v), q = this.pos.get(n)!; return 0.75 * Math.hypot(p[0] - q[0], p[1] - q[1]) ** 1.4; }
  private push(k: number, v: number) {
    if (this.hn === this.hk.length) { const a = new Float64Array(this.hn * 2), b = new Int32Array(this.hn * 2); a.set(this.hk); b.set(this.hv); this.hk = a; this.hv = b; }
    let i = this.hn++;
    while (i > 0) { const p = (i - 1) >> 1; if (this.hk[p] <= k) break; this.hk[i] = this.hk[p]; this.hv[i] = this.hv[p]; i = p; }
    this.hk[i] = k; this.hv[i] = v;
  }
  private pop(): [number, number] {
    const k0 = this.hk[0], v0 = this.hv[0], k = this.hk[--this.hn], v = this.hv[this.hn];
    let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= this.hn) break; if (c + 1 < this.hn && this.hk[c + 1] < this.hk[c]) c++; if (this.hk[c] >= k) break; this.hk[i] = this.hk[c]; this.hv[i] = this.hv[c]; i = c; }
    this.hk[i] = k; this.hv[i] = v;
    return [k0, v0];
  }
  private route(c: number, limit = Infinity): boolean {
    const C = this.ch[c], S = this.cands(C.a), T = this.cands(C.b);
    const pa = this.ports(c, C.a, 0), pb = this.ports(c, C.b, 1);
    const goal = new Map(T);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const W = this.W, H = this.H;
    const grow = (x: number, y: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
    for (const [v] of [...S, ...T]) grow(v % W, Math.floor(v / W));
    for (const p of this.poly[c]) grow(Math.round(p[0]) - this.ox, Math.round(p[1]) - this.oy);
    x0 = Math.max(0, x0 - 4); y0 = Math.max(0, y0 - 4); x1 = Math.min(W - 1, x1 + 4); y1 = Math.min(H - 1, y1 + 4);
    this.gen++; this.hn = 0;
    const { dist, from, ver, gen } = this;
    const relax = (st: number, k: number, f: number) => { if (ver[st] !== gen || k < dist[st] - 1e-4) { ver[st] = gen; dist[st] = k; from[st] = f; this.push(k, st); } };
    const hop = (v: number, d: number): number => {
      const x = (v % W) + DX[d], y = Math.floor(v / W) + DY[d];
      if (x < x0 || x > x1 || y < y0 || y > y1) return -1;
      const u = y * W + x, isGoal = goal.has(u);
      // Names sit beside vertical and diagonal runs but collide along horizontal ones.
      let k = LEN[d] + (d % 4 === 0 && C.mids.length > 1 ? 0.16 : 0);
      if (this.node[u] >= 0 && !isGoal) k += 40;
      if (this.used[this.edgeIx(v, d)]) k += 16;
      if (!isGoal) { if (this.pass[u]) k += 4.5; k += this.dev(c, u); }
      if (d & 1) { // the other diagonal of the same cell
        const cx = Math.min(x, x - DX[d]), cy = Math.min(y, y - DY[d]);
        const o = d === 1 || d === 5 ? this.edgeIx(cy * W + cx + 1, 3) : this.edgeIx(cy * W + cx, 1);
        if (this.used[o]) k += 4.5;
      }
      return k;
    };
    for (const [v, k0] of S) for (let d = 0; d < 8; d++) { const k = hop(v, d); if (k >= 0) relax((v + DY[d] * W + DX[d]) * 8 + d, k0 + pa[d] + k, -1 - v); }
    let best = Infinity, end = -1;
    while (this.hn) {
      const [k, st] = this.pop();
      if (k >= best || k >= limit) break;
      if (ver[st] !== gen || k > dist[st] + 1e-4) continue;
      const v = st >> 3, d = st & 7;
      const g = goal.get(v);
      if (g !== undefined) { const t = k + g + pb[(d + 4) & 7]; if (t < best) { best = t; end = st; } if (this.node[v] >= 0) continue; }
      for (let e = 0; e < 8; e++) { const a = angDiff(d, e); if (a === 4) continue; const h = hop(v, e); if (h >= 0) relax((v + DY[e] * W + DX[e]) * 8 + e, k + BEND[a] + h, st); }
    }
    if (end < 0) return false;
    const verts: number[] = [];
    let s = end;
    while (s >= 0) { verts.push(s >> 3); s = from[s]; }
    verts.push(-1 - s); verts.reverse();
    this.settle(C.a, verts[0]); this.settle(C.b, verts.at(-1)!);
    this.routed[c] = { verts, cost: best + this.cramped(c, verts) };
    this.mark(verts, 1);
    return true;
  }
  /** Cost of a course too short for its stops, so that junctions and termini move apart to make room. */
  private cramped(c: number, verts: number[]): number {
    const k = this.ch[c].mids.length; if (!k) return 0;
    let L = 0; for (let i = 1; i < verts.length; i++) L += (verts[i] - verts[i - 1]) % this.W === 0 || Math.abs(verts[i] - verts[i - 1]) === 1 ? 1 : Math.SQRT2;
    return 8 * k * Math.max(0, 0.95 - L / (k + 1));
  }
  private settle(n: string, v: number) { if (this.at.has(n)) return; this.at.set(n, v); this.node[v] = this.idx.get(n)!; }
  private mark(verts: number[], s: 1 | -1) {
    for (let i = 1; i < verts.length; i++) {
      if (i < verts.length - 1) this.pass[verts[i]] += s;
      const dx = (verts[i] % this.W) - (verts[i - 1] % this.W), dy = Math.floor(verts[i] / this.W) - Math.floor(verts[i - 1] / this.W);
      for (let d = 0; d < 8; d++) if (DX[d] === dx && DY[d] === dy) this.used[this.edgeIx(verts[i - 1], d)] += s;
    }
  }
  private rip(c: number) { const r = this.routed[c]; if (r) { this.mark(r.verts, -1); this.routed[c] = null; } }

  run(passes = 3, deadline = Infinity, clock: () => number = Date.now): number {
    // Busiest junctions first, then outwards along the network.
    const weight = (n: string) => this.inc.get(n)!.reduce((s, c) => s + this.ch[c].lines.length, 0);
    const todo = new Set(this.ch.keys()), seen = new Set<string>();
    while (todo.size) {
      let pick = -1, bw = -1;
      for (const c of todo) { const { a, b } = this.ch[c]; const w = (seen.has(a) || seen.has(b) ? 1000 : 0) + (seen.has(a) && seen.has(b) ? 500 : 0) + Math.max(weight(a), weight(b)) - this.ch[c].mids.length * 0.05; if (w > bw) { bw = w; pick = c; } }
      todo.delete(pick); seen.add(this.ch[pick].a); seen.add(this.ch[pick].b);
      if (!this.route(pick)) throw new Error('No path for a chain; the grid is too small');
    }
    for (let p = 0; p < passes; p++) { const gain = this.improve(deadline, clock); if (gain < 0.5 || clock() > deadline) break; }
    return this.total();
  }
  total() { let s = 0; for (const r of this.routed) s += r!.cost; for (const [n, v] of this.at) s += this.shift(n, v); return s; }
  private improve(deadline: number, clock: () => number): number {
    let gain = 0;
    const order = [...this.inc.keys()].sort((a, b) => this.local(b) - this.local(a));
    for (const n of order) {
      if (clock() > deadline) break;
      const inc = this.inc.get(n)!, v0 = this.at.get(n)!, before = this.local(n), keep = inc.map((c) => this.routed[c]!);
      if (before < 1.5 + inc.reduce((s, c) => s + Math.max(1, this.routed[c]!.verts.length - 1), 0) * 1.05) continue;
      inc.forEach((c) => this.rip(c));
      this.node[v0] = -1; this.at.delete(n);
      let best = before - 0.05, bestR: Routed[] | null = null, bestV = v0;
      const x0 = v0 % this.W, y0 = Math.floor(v0 / this.W);
      const near: number[] = [];
      for (let x = -3; x <= 3; x++) for (let y = -3; y <= 3; y++) { if (Math.abs(x) + Math.abs(y) > 4) continue; const X = x0 + x, Y = y0 + y; if (X < 0 || Y < 0 || X >= this.W || Y >= this.H) continue; const u = Y * this.W + X; if (this.node[u] < 0 && (this.pass[u] === 0)) near.push(u); }
      near.sort((a, b) => this.shift(n, a) - this.shift(n, b));
      const ord = [...inc].sort((a, b) => this.ch[b].lines.length - this.ch[a].lines.length || this.ch[a].mids.length - this.ch[b].mids.length);
      for (const u of near) {
        let sum = this.shift(n, u);
        if (sum >= best) continue;
        this.settle(n, u);
        for (const c of ord) { if (!this.route(c, best - sum)) { sum = Infinity; break; } sum += this.routed[c]!.cost; if (sum >= best) break; }
        if (sum < best) { best = sum; bestR = inc.map((c) => this.routed[c]!); bestV = u; }
        inc.forEach((c) => this.rip(c)); this.node[u] = -1; this.at.delete(n);
      }
      this.settle(n, bestV);
      const res = bestR ?? keep;
      inc.forEach((c, i) => { this.routed[c] = res[i]; this.mark(res[i].verts, 1); });
      if (bestR) gain += before - best;
    }
    return gain;
  }
  private local(n: string) { return this.inc.get(n)!.reduce((s, c) => s + this.routed[c]!.cost, 0) + this.shift(n, this.at.get(n)!); }

  /** Readability measures used to compare variants. */
  quality() {
    let bends = 0, sharp = 0, length = 0, crossings = 0, back = 0;
    for (const [n, inc] of this.inc) for (let i = 0; i < inc.length; i++) for (let j = i + 1; j < inc.length; j++) {
      const a = inc[i], b = inc[j], ea = this.ch[a].a === n ? 0 : 1, eb = this.ch[b].a === n ? 0 : 1, p = this.first[a][ea], q = this.first[b][eb];
      if (!this.g.through.get(n)?.has(p < q ? `${p}|${q}` : `${q}|${p}`) || angDiff(this.port(a, n), this.port(b, n)) > 1) continue;
      let real = Math.abs(this.desired[a][ea] - this.desired[b][eb]) % 8; if (real > 4) real = 8 - real; if (real >= 2) back++;
    }
    for (const r of this.routed) {
      const p = r!.verts.map((v) => this.xy(v));
      for (let i = 1; i < p.length; i++) {
        length += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
        if (i > 1) { const d = angDiff(dirOf(p[i - 2], p[i - 1]), dirOf(p[i - 1], p[i])); if (d) bends += d; if (d > 2) sharp++; }
      }
    }
    for (let v = 0; v < this.pass.length; v++) {
      const n = this.pass[v]; if (n > 1) crossings += (n * (n - 1)) / 2;
      if (this.node[v] >= 0 && n > 0) crossings += 3 * n;
      if (this.used[v * 4 + 1] && v % this.W < this.W - 1 && this.used[(v + 1) * 4 + 3]) crossings += this.used[v * 4 + 1] * this.used[(v + 1) * 4 + 3];
      for (let d = 0; d < 4; d++) if (this.used[v * 4 + d] > 1) crossings += 4 * (this.used[v * 4 + d] - 1);
    }
    let off = 0; for (const [n, v] of this.at) { const p = this.xy(v), q = this.pos.get(n)!; off += Math.max(0, Math.hypot(p[0] - q[0], p[1] - q[1]) - 1); }
    // How far chains stray from the course they take in the city.
    let stray = 0; this.routed.forEach((r, c) => { for (const v of r!.verts) stray += this.dev(c, v); });
    return { bends, sharp, length, crossings, back, off, stray };
  }
  /** Final coordinates in grid units: junctions, evenly spaced intermediate stations and the bends between them. */
  result() {
    const nodes = new Map<string, XY>();
    for (const [n, v] of this.at) nodes.set(n, this.xy(v));
    const bends = new Map<string, XY[]>(), tight: { chain: number; ratio: number }[] = [];
    this.ch.forEach((c, ci) => {
      const v = this.routed[ci]!.verts, pts = v.map((x) => this.xy(x)), cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const L = cum.at(-1)!, k = c.mids.length + 1, gap = L / k;
      if (gap < 0.92) tight.push({ chain: ci, ratio: gap });
      const cross = v.slice(1, -1).map((x, i) => [x, cum[i + 1]] as const).filter(([x]) => this.pass[x] > 1).map(([, s]) => s);
      const at = (s: number): XY => { let i = 1; while (i < cum.length - 1 && cum[i] < s) i++; const t = (s - cum[i - 1]) / (cum[i] - cum[i - 1]); return [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])]; };
      const S = [0];
      for (let i = 1; i < k; i++) { let s = i * gap; for (const x of cross) if (Math.abs(s - x) < 0.34 * Math.min(1, gap)) s = x + (s >= x ? 1 : -1) * 0.38 * Math.min(1, gap); S.push(s); nodes.set(c.mids[i - 1], at(s)); }
      S.push(L);
      const names = [c.a, ...c.mids, c.b];
      for (let i = 1; i < names.length; i++) {
        const inner: XY[] = [];
        for (let j = 1; j < pts.length - 1; j++) {
          if (cum[j] <= S[i - 1] + 1e-6 || cum[j] >= S[i] - 1e-6) continue;
          const a = pts[j - 1], b = pts[j], d = pts[j + 1];
          if (Math.abs((b[0] - a[0]) * (d[1] - b[1]) - (b[1] - a[1]) * (d[0] - b[0])) > 1e-9) inner.push(b);
        }
        bends.set(`${names[i - 1]}>${names[i]}`, inner);
      }
    });
    return { nodes, bends, tight };
  }
}
