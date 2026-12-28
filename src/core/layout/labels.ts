/** Label placement: eight positions per station, wrapped or not, scored against lines, symbols and other labels. */
import { BOLD, RANGES, REGULAR } from './advances.ts';
import type { LayoutLabel, XY } from '../schema.ts';
import type { MapScene } from './render.ts';

export const FONT = 12.5, LEAD = 13.5;
export interface PlacedLabel { node: string; rows: { text: string; station: string }[]; x: number; y: number; anchor: 'start' | 'middle' | 'end'; box: Box; bold: boolean; clash: number }
interface Box { x0: number; y0: number; x1: number; y1: number }
export interface LabelInput { node: string; names: { station: string; text: string }[]; bold: boolean; pin?: LayoutLabel }

/** Drawn width of a name in map units. Letters outside the map face fall back to a system font, so theirs are typical values. */
export function textWidth(s: string, bold = false): number {
  const table = bold ? BOLD : REGULAR; let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!, r = RANGES.findIndex(([a, z]) => c >= a && c <= z);
    if (r >= 0) w += table[r][c - RANGES[r][0]] / 100;
    else if ((c >= 0x1100 && c <= 0x11ff) || (c >= 0x2e80 && c <= 0x9fff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xff60)) w += 1;
    else if (!/[\u0300-\u036f\u064b-\u065f\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/.test(ch)) w += 0.52;
  }
  return w * FONT;
}
/** Balanced line breaks at spaces, hyphens and slashes; East Asian names break anywhere. */
export function wrap(s: string, rows: number): string[] {
  if (rows < 2) return [s];
  const cjk = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(s) && !/\s/.test(s);
  const parts = cjk ? [...s] : s.split(/(?<=[\s\-–—/])/);
  if (parts.length < 2 || (cjk && s.length < 6)) return [s];
  const n = Math.min(rows, parts.length), w = parts.map((p) => textWidth(p));
  let best: string[] = [s], bw = Infinity;
  const rec = (i: number, left: number, acc: string[], mx: number) => {
    if (mx >= bw) return;
    if (left === 1) { const m = Math.max(mx, w.slice(i).reduce((a, b) => a + b, 0)); if (m < bw) { bw = m; best = [...acc, parts.slice(i).join('')]; } return; }
    let t = 0;
    for (let j = i; j < parts.length - left + 1; j++) { t += w[j]; rec(j + 1, left - 1, [...acc, parts.slice(i, j + 1).join('')], Math.max(mx, t)); }
  };
  rec(0, n, [], 0);
  return best.map((x) => x.trim()).filter(Boolean);
}

const DIRS: [number, number, 'start' | 'middle' | 'end', number][] = [
  [1, 0, 'start', 0], [-1, 0, 'end', 0.25], [0.75, -0.75, 'start', 1], [0.75, 0.75, 'start', 1], [-0.75, -0.75, 'end', 1.2], [-0.75, 0.75, 'end', 1.2], [0, 1, 'middle', 1.4], [0, -1, 'middle', 1.4],
  // Beside the stop, a little up or down: enough to clear a line that leaves at an angle.
  [1, -0.4, 'start', 0.9], [1, 0.4, 'start', 0.9], [-1, -0.4, 'end', 1.1], [-1, 0.4, 'end', 1.1],
];
export function placeLabels(scene: MapScene, inputs: LabelInput[]): PlacedLabel[] {
  const sym = new Map(scene.symbols.map((s) => [s.node, s]));
  const C = 40, key = (x: number, y: number) => x * 100003 + y;
  const segGrid = new Map<number, number[]>(), symGrid = new Map<number, string[]>(), labGrid = new Map<number, Set<number>>();
  const cells = (b: Box, fn: (k: number) => void) => { for (let x = Math.floor(b.x0 / C); x <= Math.floor(b.x1 / C); x++) for (let y = Math.floor(b.y0 / C); y <= Math.floor(b.y1 / C); y++) fn(key(x, y)); };
  scene.segs.forEach((s, i) => {
    const l = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]), n = Math.max(1, Math.ceil(l / (C / 2))), got = new Set<number>();
    for (let k = 0; k <= n; k++) { const x = s.a[0] + ((s.b[0] - s.a[0]) * k) / n, y = s.a[1] + ((s.b[1] - s.a[1]) * k) / n; cells({ x0: x - s.w / 2, y0: y - s.w / 2, x1: x + s.w / 2, y1: y + s.w / 2 }, (c) => got.add(c)); }
    got.forEach((c) => { const a = segGrid.get(c); if (a) a.push(i); else segGrid.set(c, [i]); });
  });
  for (const s of scene.symbols) { const r = Math.max(s.w, s.h) / 2; cells({ x0: s.x - r, y0: s.y - r, x1: s.x + r, y1: s.y + r }, (c) => { const a = symGrid.get(c); if (a) a.push(s.node); else symGrid.set(c, [s.node]); }); }

  interface Cand { rows: PlacedLabel['rows']; x: number; y: number; anchor: 'start' | 'middle' | 'end'; box: Box; base: number; side: number }
  const candidates = (inp: LabelInput, reach = 0): Cand[] => {
    const s = sym.get(inp.node)!, out: Cand[] = [];
    if (!s) return out;
    const a = (s.angle * Math.PI) / 180, hx = Math.abs(Math.cos(a)) * (s.w - s.h) / 2 + s.h / 2, hy = Math.abs(Math.sin(a)) * (s.w - s.h) / 2 + s.h / 2;
    const long = Math.max(...inp.names.map((n) => textWidth(n.text, inp.bold)));
    const variants = [1, 2, 3].filter((r) => r === 1 || long > (r === 2 ? 48 : 90)).map((r) => inp.names.flatMap((n) => wrap(n.text, r).map((text) => ({ text, station: n.station }))));
    const make = (rows: PlacedLabel['rows'], x: number, y: number, anchor: Cand['anchor'], base: number, side: number): Cand => {
      const w = Math.max(...rows.map((r) => textWidth(r.text, inp.bold))), h = rows.length * LEAD;
      const x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
      return { rows, x, y, anchor, box: { x0, y0: y - h / 2, x1: x0 + w, y1: y + h / 2 }, base, side };
    };
    if (inp.pin) { out.push(make(variants.find((v) => v.length === inp.pin!.lines) ?? variants[0], s.x + inp.pin.dx, s.y + inp.pin.dy, inp.pin.anchor, 0, 0)); return out; }
    variants.forEach((rows, vi) => {
      const h = rows.length * LEAD, extra = rows.length > inp.names.length ? 0.35 * vi : long > 95 ? 1.4 : 0;
      DIRS.forEach(([dx, dy, anchor, p], di) => {
        const x = s.x + (dx === 0 ? 0 : Math.sign(dx) * ((Math.abs(dx) === 1 ? hx + 5 : hx * 0.72 + 3) + reach)), y = s.y + (dy === 0 ? 0 : Math.sign(dy) * ((Math.abs(dy) === 1 ? hy + 2 + h / 2 : Math.abs(dy) === 0.4 ? 6 : hy * 0.6 + 1 + h / 2) + reach * 0.7));
        out.push(make(rows, x, y, anchor, p + extra + reach, di));
      });
    });
    return out;
  };
  const cands = inputs.map((inp) => candidates(inp));
  const fixed = (c: Cand, node: string): number => {
    let cost = c.base * 2; const b = { x0: c.box.x0 - 1, y0: c.box.y0 + 1.5, x1: c.box.x1 + 1, y1: c.box.y1 - 1.5 }, seenS = new Set<number>(), seenN = new Set<string>();
    cells(b, (k) => {
      for (const i of segGrid.get(k) ?? []) if (!seenS.has(i)) { seenS.add(i); const s = scene.segs[i], o = clip(s.a, s.b, b, s.w / 2); if (o > 0) cost += 14 + Math.min(40, o) * 0.8; }
      for (const n of symGrid.get(k) ?? []) if (n !== node && !seenN.has(n)) { seenN.add(n); const s = sym.get(n)!, r = s.h / 2 + 1; const ex = Math.abs(Math.cos((s.angle * Math.PI) / 180)) * (s.w - s.h) / 2, ey = Math.abs(Math.sin((s.angle * Math.PI) / 180)) * (s.w - s.h) / 2; if (s.x + r + ex > b.x0 && s.x - r - ex < b.x1 && s.y + r + ey > b.y0 && s.y - r - ey < b.y1) cost += 45; }
    });
    return cost;
  };
  const fc = cands.map((cs, i) => cs.map((c) => fixed(c, inputs[i].node)));
  const pick = new Int32Array(inputs.length).fill(-1);
  const over = (a: Box, b: Box) => { const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 3, h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0); return w > 0 && h > 0.5 ? 110 + w * h * 0.12 : 0; };
  const others = (c: Cand, me: number): number => { let s = 0; const seen = new Set<number>(); cells(c.box, (k) => { for (const j of labGrid.get(k) ?? []) if (j !== me && !seen.has(j)) { seen.add(j); s += over(c.box, cands[j][pick[j]].box); } }); return s; };
  const put = (i: number, on: boolean) => { if (pick[i] < 0) return; cells(cands[i][pick[i]].box, (k) => { let g = labGrid.get(k); if (!g) labGrid.set(k, (g = new Set())); if (on) g.add(i); else g.delete(i); }); };
  // Most constrained first, then a few sweeps of local improvement.
  const order = inputs.map((_, i) => i).filter((i) => cands[i].length).sort((a, b) => (inputs[a].pin ? -1e9 : 0) - (inputs[b].pin ? -1e9 : 0) || Math.min(...fc[b]) - Math.min(...fc[a]));
  for (let sweep = 0; sweep < 5; sweep++) {
    let changed = 0;
    for (const i of order) {
      put(i, false);
      const was = pick[i]; let best = Infinity, bi = 0;
      cands[i].forEach((c, k) => { if (fc[i][k] >= best) return; const t = fc[i][k] + others(c, i); if (t < best) { best = t; bi = k; } });
      pick[i] = bi; if (bi !== was) changed++;
      put(i, true);
    }
    if (!changed) break;
  }
  // Two labels can block each other so that neither improves alone. Move one and let those in its way choose again.
  const near = (c: Cand, me: number) => { const s = new Set<number>(); cells(c.box, (k) => { for (const j of labGrid.get(k) ?? []) if (j !== me && over(c.box, cands[j][pick[j]].box)) s.add(j); }); return [...s]; };
  const best = (i: number) => { let t = Infinity, b = pick[i]; cands[i].forEach((c, k) => { if (fc[i][k] >= t) return; const v = fc[i][k] + others(c, i); if (v < t) { t = v; b = k; } }); return b; };
  const cost = (is: number[]) => is.reduce((t, i) => t + fc[i][pick[i]] + others(cands[i][pick[i]], i), 0);
  const settle = (i: number) => {
    if (inputs[i].pin || !near(cands[i][pick[i]], i).length) return;
    for (let k = 0; k < cands[i].length; k++) {
      put(i, false); const hits = near(cands[i][k], i); put(i, true);
      const js = [...new Set([...hits, ...near(cands[i][pick[i]], i)])].filter((j) => !inputs[j].pin), all = [i, ...js], old = all.map((j) => pick[j]), before = cost(all);
      const move = (j: number, to: number) => { put(j, false); pick[j] = to; put(j, true); };
      move(i, k); for (const j of js) { put(j, false); const b = best(j); put(j, true); move(j, b); }
      if (cost(all) < before - 1) break;
      all.forEach((j, n) => move(j, old[n]));
    }
  };
  order.forEach(settle);
  // Whatever still collides may stand a little further from its symbol; a name on a line or on another stop too, but less far.
  for (const i of order) {
    if (inputs[i].pin) continue;
    const hit = near(cands[i][pick[i]], i).length > 0; if (!hit && fc[i][pick[i]] - cands[i][pick[i]].base * 2 < 14) continue;
    const more = (hit ? [6, 12, 20] : [4, 8, 12]).flatMap((r) => candidates(inputs[i], r)); cands[i].push(...more); fc[i].push(...more.map((c) => fixed(c, inputs[i].node)));
    put(i, false); const b = best(i); put(i, true); if (b !== pick[i]) { put(i, false); pick[i] = b; put(i, true); }
    settle(i);
  }
  order.forEach(settle);
  return order.map((i) => { const c = cands[i][pick[i]]; return { node: inputs[i].node, rows: c.rows, x: c.x, y: c.y, anchor: c.anchor, box: c.box, bold: inputs[i].bold, clash: Math.round(fc[i][pick[i]] - c.base * 2 + others(c, i)) }; });
}
/** Length of a thick segment inside a box (0 when they do not touch). */
function clip(a: XY, b: XY, box: Box, r: number): number {
  let t0 = 0, t1 = 1; const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - (box.x0 - r)], [dx, box.x1 + r - a[0]], [-dy, a[1] - (box.y0 - r)], [dy, box.y1 + r - a[1]]]) {
    if (p === 0) { if (q < 0) return 0; } else { const t = q / p; if (p < 0) { if (t > t1) return 0; t0 = Math.max(t0, t); } else { if (t < t0) return 0; t1 = Math.min(t1, t); } }
  }
  return Math.max(0.1, (t1 - t0) * Math.hypot(dx, dy));
}
