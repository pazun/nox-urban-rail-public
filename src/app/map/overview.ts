import { FONT, textWidth, type LabelInput, type PlacedLabel } from '@core/layout/labels.ts';
import type { MapScene } from '@core/layout/render.ts';

/** Zoom steps below which the full labels are too small to read, and a thinner set at readable size takes over. */
export const STEPS = [0.7, 0.5, 0.36, 0.25, 0.17, 0.11];
export const bucketOf = (k: number) => (k >= STEPS[0] ? -1 : STEPS.findIndex((_, i) => k >= (STEPS[i + 1] ?? 0)));
/** Text size in diagram units that looks about 11.5 px tall on screen within this step. */
export const overviewScale = (b: number) => 11.5 / FONT / Math.sqrt(STEPS[b] * (STEPS[b + 1] ?? STEPS[b] * 0.7));

/** What a chosen journey draws on top: its track and the pins at both ends. */
export interface Avoid { segs: { a: [number, number]; b: [number, number] }[]; pins: string[] }
/** Pick the most important names that fit without touching each other. */
export function overviewLabels(scene: MapScene, inputs: LabelInput[], b: number, must: Set<string>, avoid?: Avoid): PlacedLabel[] {
  const f = overviewScale(b), sym = new Map(scene.symbols.map((s) => [s.node, s])), out: PlacedLabel[] = [], C = 160 * f, grid = new Map<string, PlacedLabel['box'][]>();
  const rank = (i: LabelInput) => { const s = sym.get(i.node)!; return (must.has(i.node) ? 1000 : 0) + (s.kind === 'interchange' ? 10 + s.lines.length : s.kind === 'terminus' ? 9 : s.lines.length); };
  const cells = (x: PlacedLabel['box']) => { const r: string[] = []; for (let i = Math.floor(x.x0 / C); i <= Math.floor(x.x1 / C); i++) for (let j = Math.floor(x.y0 / C); j <= Math.floor(x.y1 / C); j++) r.push(`${i}|${j}`); return r; };
  const free = (x: PlacedLabel['box'], pad: number) => cells(x).every((c) => (grid.get(c) ?? []).every((o) => x.x1 + pad < o.x0 || x.x0 - pad > o.x1 || x.y1 + pad * 0.4 < o.y0 || x.y0 - pad * 0.4 > o.y1));
  for (const p of avoid?.pins ?? []) { const s = sym.get(p); if (!s) continue; const y = s.y - s.h / 2 + 2, box = { x0: s.x - 13 * f, x1: s.x + 13 * f, y0: y - 35 * f, y1: y - 11 * f }; cells(box).forEach((c) => grid.set(c, [...(grid.get(c) ?? []), box])); }
  for (const inp of inputs.filter((i) => sym.has(i.node)).sort((a, c) => rank(c) - rank(a))) {
    const s = sym.get(inp.node)!, forced = must.has(inp.node);
    if (!forced && rank(inp) < (b < 2 ? 1 : 9) && inputs.length > 40) continue;
    const text = inp.names[0].text, w = textWidth(text, true) * f, h = 13 * f, r = Math.max(s.w, s.h) / 2 + 4 * f;
    let best: PlacedLabel | null = null, bc = Infinity;
    for (const [dx, dy, anchor, base] of [[1, 0, 'start', 0], [-1, 0, 'end', 0.2], [0, 1, 'middle', 0.6], [0, -1, 'middle', forced ? 6 : 0.6]] as const) {
      const x = s.x + dx * r, y = s.y + dy * (r + h / 2), x0 = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2, box = { x0, y0: y - h / 2, x1: x0 + w, y1: y + h / 2 };
      if (!free(box, (forced ? 2 : inputs.length > 40 ? 14 : 4) * f)) continue;
      const c = base + scene.segs.reduce((t, g) => t + (crosses(g.a, g.b, box) ? 1 + g.w / 9 : 0), 0) + (avoid?.segs ?? []).reduce((t, g) => t + (crosses(g.a, g.b, box) ? 12 : 0), 0);
      if (c < bc) { bc = c; best = { node: inp.node, rows: [{ text, station: inp.names[0].station }], x, y, anchor, box, bold: true, clash: 0 }; }
    }
    // Names of small stops give way to the lines around them; hubs stay.
    if (!best || (!forced && bc > (s.kind === 'interchange' ? 5 : 2.4))) continue;
    cells(best.box).forEach((c) => grid.set(c, [...(grid.get(c) ?? []), best!.box]));
    out.push(best);
  }
  return out;
}
function crosses(a: [number, number], b: [number, number], x: PlacedLabel['box']): boolean {
  if (Math.max(a[0], b[0]) < x.x0 || Math.min(a[0], b[0]) > x.x1 || Math.max(a[1], b[1]) < x.y0 || Math.min(a[1], b[1]) > x.y1) return false;
  let t0 = 0, t1 = 1; const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - x.x0], [dx, x.x1 - a[0]], [-dy, a[1] - x.y0], [dy, x.y1 - a[1]]]) {
    if (p === 0) { if (q < 0) return false; } else { const t = q / p; if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t); }
  }
  return t0 < t1;
}
