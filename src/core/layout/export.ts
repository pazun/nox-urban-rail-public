import { inkOn, onCanvas } from '../palette.ts';
import type { LayoutDoc, Line, NetworkDoc } from '../schema.ts';
import { fold, pickName } from '../text.ts';
import { FONT, LEAD, placeLabels, textWidth, type LabelInput, type PlacedLabel } from './labels.ts';
import { buildScene, quietLines, type MapScene } from './render.ts';

export const THEME = {
  light: { bg: '#ffffff', ink: '#262523', soft: '#62615b', stop: '#ffffff', ring: '#262523', link: '#98968d' },
  dark: { bg: '#191817', ink: '#f6f5f2', soft: '#b8b6ad', stop: '#191817', ring: '#f6f5f2', link: '#85837a' },
};
export function labelInputs(net: NetworkDoc, layout: LayoutDoc, scene: MapScene, lang: string): LabelInput[] {
  const st = new Map(net.stations.map((s) => [s.id, s])), kind = new Map(scene.symbols.map((s) => [s.node, s.kind]));
  return layout.nodes.map((n) => {
    // Stations joined in one symbol often differ only by "Station" or "(Ringbahn)". The shorter name stands for both.
    const same = new Map<string, { station: string; text: string }>();
    for (const id of n.stations) { const s = st.get(id); if (!s) continue; const text = pickName(s.names, lang), key = fold(text.replace(/\s*\([^)]*\)/g, '').replace(/\s+station$/i, '').replace(/^(s\+u|u\+s|s|u)\s+(?=\S{3})/i, '')).replace(/[\s-]+/g, '') || text, old = same.get(key); if (!old) same.set(key, { station: id, text }); else if (text.length < old.text.length) same.set(key, { station: old.station, text }); }
    // "Berlin Hauptbahnhof" next to "Hauptbahnhof" says nothing new.
    let names = [...same.values()]; names = names.filter((a) => !names.some((b) => b !== a && b.text.length > 4 && fold(a.text) !== fold(b.text) && (` ${fold(a.text)} `).includes(` ${fold(b.text)} `)));
    return { node: n.id, names, bold: kind.get(n.id) === 'interchange' || kind.get(n.id) === 'terminus', pin: layout.labels[n.id]?.pinned ? layout.labels[n.id] : undefined };
  }).filter((l) => l.names.length);
}
export const RING = { stop: 2, shared: 1.8, interchange: 2.6, terminus: 2.6 } as const;
/** Outline weight of a station symbol. */
export const ringOf = (s: { kind: keyof typeof RING; street?: boolean }) => +(RING[s.kind] * (s.street ? 0.78 : 1)).toFixed(2);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Line badges next to termini. */
export function badges(net: NetworkDoc, scene: MapScene, labels: PlacedLabel[]): { x: number; y: number; text: string; color: string; ink: string; w: number; small?: boolean }[] {
  const lines = new Map(net.lines.map((l) => [l.id, l])), node = new Map(scene.symbols.map((s) => [s.node, s])), out: ReturnType<typeof badges> = [];
  const at = new Map<string, Set<string>>();
  const drawn = new Set(scene.strokes.flatMap((s) => s.lines));
  for (const s of net.services) if (!s.minor && drawn.has(s.lineId) && s.stations[0] !== s.stations.at(-1)) for (const e of [s.stations[0], s.stations.at(-1)!]) at.set(e, (at.get(e) ?? new Set()).add(s.lineId));
  const lab = new Map(labels.map((l) => [l.node, l]));
  for (const s of scene.symbols) {
    if (s.kind !== 'terminus') continue;
    const ls = [...new Map([...new Set(s.stations.flatMap((x) => [...(at.get(x) ?? [])]))].map((l) => lines.get(l)!).filter(Boolean).map((l) => [`${l.ref}|${l.color}`, l])).values()].sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true })).slice(0, 4);
    const nb = scene.strokes.find((k) => k.a === s.node || k.b === s.node), o = nb && node.get(nb.a === s.node ? nb.b : nb.a);
    if (!o || !ls.length) continue;
    const d = Math.hypot(s.x - o.x, s.y - o.y) || 1, ux = (s.x - o.x) / d, uy = (s.y - o.y) / d;
    const ws = ls.map((l) => Math.max(20, textWidth(short(l.ref), true) * 0.95 + 10)), tot = ws.reduce((a, b) => a + b + 3, -3);
    // Beyond the end of the line if that is free, otherwise around the symbol. A badge that would cover a name is left out.
    const free = (cx: number, cy: number) => { const x0 = cx - tot / 2 - 2, x1 = cx + tot / 2 + 2, y0 = cy - 9, y1 = cy + 9; return !labels.some((l) => x1 > l.box.x0 && x0 < l.box.x1 && y1 > l.box.y0 + 1 && y0 < l.box.y1 - 1) && !out.some((o) => x1 > o.x - o.w / 2 && x0 < o.x + o.w / 2 && Math.abs(o.y - cy) < 18); };
    const own = lab.get(s.node)?.box, turns: [number, number][] = [[ux, uy], [ux - uy, uy + ux], [ux + uy, uy - ux], [-uy, ux], [uy, -ux]].map(([x, y]) => { const n = Math.hypot(x, y) || 1; return [x / n, y / n]; });
    let spot: [number, number] | null = null;
    for (const [dx, dy] of turns) { for (let i = 0; i < 4 && !spot; i++) { const x = s.x + dx * (18 + (Math.abs(dx) * tot) / 2 + i * 7), y = s.y + dy * (21 + i * 7); if (free(x, y)) spot = [x, y]; } if (spot) break; }
    // On the far side of the station's own name.
    if (!spot && own) for (const p of [[ux < 0 ? own.x0 - tot / 2 - 6 : own.x1 + tot / 2 + 6, (own.y0 + own.y1) / 2], [(own.x0 + own.x1) / 2, own.y0 - 11], [(own.x0 + own.x1) / 2, own.y1 + 11]] as [number, number][]) if (free(...p)) { spot = p; break; }
    if (!spot) continue;
    const [cx, cy] = spot;
    let x = cx - tot / 2;
    ls.forEach((l, i) => { out.push({ x: x + ws[i] / 2, y: cy, text: short(l.ref), color: l.color, ink: inkOn(l.color), w: ws[i] }); x += ws[i] + 3; });
  }
  return out;
}
export const short = (r: string) => (r.length > 12 ? r.slice(0, 11) + '…' : r);

/**
 * Line numbers beside the track, as printed tram maps have them. Every stretch that carries a different set of lines gets
 * its own row, repeated along long stretches. This tells lines of similar colours apart without relying on colour.
 */
export function trackBadges(net: NetworkDoc, scene: MapScene, labels: PlacedLabel[], ends: { x: number; y: number; w: number }[]): ReturnType<typeof badges> {
  const line = new Map(net.lines.map((l) => [l.id, l])), out: ReturnType<typeof badges> = [], H = 13, rows: { sig: string; x: number; y: number }[] = [], C = 120, grid = new Map<string, [number, number, number, number][]>();
  const cells = (b: [number, number, number, number]) => { const r: string[] = []; for (let i = Math.floor(b[0] / C); i <= Math.floor(b[2] / C); i++) for (let j = Math.floor(b[1] / C); j <= Math.floor(b[3] / C); j++) r.push(`${i}|${j}`); return r; };
  const block = (b: [number, number, number, number]) => cells(b).forEach((c) => { const g = grid.get(c); if (g) g.push(b); else grid.set(c, [b]); });
  const free = (b: [number, number, number, number]) => cells(b).every((c) => (grid.get(c) ?? []).every((o) => b[2] <= o[0] || b[0] >= o[2] || b[3] <= o[1] || b[1] >= o[3]));
  for (const l of labels) block([l.box.x0, l.box.y0, l.box.x1, l.box.y1]);
  for (const s of scene.symbols) { const r = Math.max(s.w, s.h) / 2 + 1; block([s.x - r, s.y - r, s.x + r, s.y + r]); }
  for (const e of ends) block([e.x - e.w / 2, e.y - 9, e.x + e.w / 2, e.y + 9]);
  // Track is an obstacle too, sampled along its length.
  for (const g of scene.segs) { const L = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]), n = Math.max(1, Math.ceil(L / 9)); for (let i = 0; i <= n; i++) { const x = g.a[0] + ((g.b[0] - g.a[0]) * i) / n, y = g.a[1] + ((g.b[1] - g.a[1]) * i) / n, r = g.w / 2 + 0.5; block([x - r, y - r, x + r, y + r]); } }
  const corridors = new Map<string, { lines: Set<string>; segs: MapScene['segs'] }>();
  for (const s of scene.strokes) { if (s.via) continue; const k = s.key.split('|')[0], c = corridors.get(k) ?? { lines: new Set<string>(), segs: scene.segs.filter((g) => g.edge === +k) }; s.lines.forEach((l) => c.lines.add(l)); corridors.set(k, c); }
  const jobs = [...corridors.values()].map((c) => { const refs = [...new Map([...c.lines].map((l) => line.get(l)!).filter((l) => l.ref.length < 6).map((l) => [`${l.ref}|${l.color}`, l])).values()].sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true })); return { refs, sig: refs.map((l) => l.ref).join(','), seg: c.segs.map((g) => ({ g, L: Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]) })).sort((a, b) => b.L - a.L)[0] }; })
    .filter((j) => j.refs.length && j.seg && j.seg.L > 24).sort((a, b) => b.seg.L - a.seg.L);
  for (const j of jobs) {
    const { g, L } = j.seg, mx = (g.a[0] + g.b[0]) / 2, my = (g.a[1] + g.b[1]) / 2; if (rows.some((r) => r.sig === j.sig && Math.hypot(r.x - mx, r.y - my) < 520)) continue;
    const per = j.refs.length > 6 ? Math.ceil(j.refs.length / 2) : j.refs.length, lay: Line[][] = []; for (let i = 0; i < j.refs.length; i += per) lay.push(j.refs.slice(i, i + per)); if (lay.length > 3) continue;
    const ws = lay.map((r) => r.map((l) => Math.max(13, textWidth(l.ref, true) * 0.72 + 6))), W = Math.max(...ws.map((r) => r.reduce((a, b) => a + b + 2, -2))), HH = lay.length * (H + 1.5) - 1.5, nx = -(g.b[1] - g.a[1]) / L, ny = (g.b[0] - g.a[0]) / L;
    let spot: [number, number] | null = null;
    for (const t of [0, 0.18, -0.18]) { for (const side of [1, -1]) { const reach = g.w / 2 + 4 + Math.abs(nx) * (W / 2) + Math.abs(ny) * (HH / 2), x = mx + (g.b[0] - g.a[0]) * t + nx * side * reach, y = my + (g.b[1] - g.a[1]) * t + ny * side * reach; if (free([x - W / 2 - 1, y - HH / 2 - 1, x + W / 2 + 1, y + HH / 2 + 1])) { spot = [x, y]; break; } } if (spot) break; }
    if (!spot) continue;
    rows.push({ sig: j.sig, x: mx, y: my }); block([spot[0] - W / 2, spot[1] - HH / 2, spot[0] + W / 2, spot[1] + HH / 2]);
    lay.forEach((r, i) => { let x = spot![0] - ws[i].reduce((a, b) => a + b + 2, -2) / 2; const y = spot![1] - HH / 2 + H / 2 + i * (H + 1.5); r.forEach((l, k) => { out.push({ x: x + ws[i][k] / 2, y, text: l.ref, color: l.color, ink: inkOn(l.color), w: ws[i][k], small: true }); x += ws[i][k] + 2; }); });
  }
  return out;
}

/** A standalone SVG document of the diagram. Used for downloads, PNG export and visual tests. */
export function sceneToSvg(net: NetworkDoc, layout: LayoutDoc, o: { lang: string; dark: boolean; hide?: ReadonlySet<string>; title?: string; credit?: string }): string {
  const t = o.dark ? THEME.dark : THEME.light, sc = buildScene(net, layout, { hide: o.hide ?? quietLines(net) }), labels = placeLabels(sc, labelInputs(net, layout, sc, o.lang)), ends = badges(net, sc, labels), bd = [...ends, ...trackBadges(net, sc, labels, ends)];
  let [x0, y0, x1, y1] = sc.bounds;
  for (const l of labels) { x0 = Math.min(x0, l.box.x0); y0 = Math.min(y0, l.box.y0); x1 = Math.max(x1, l.box.x1); y1 = Math.max(y1, l.box.y1); }
  const P = 60, head = o.title ? 50 : 0, foot = o.credit ? 30 : 0; x0 -= P; y0 -= P + head; x1 += P; y1 += P + foot;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" width="${Math.round(x1 - x0)}" height="${Math.round(y1 - y0)}" font-family="'Sofia Sans Semi Condensed','Sofia Sans','Noto Sans','PingFang SC','Hiragino Sans',sans-serif" font-size="${FONT}">`, `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" fill="${t.bg}"/>`];
  for (const c of sc.connectors) out.push(`<path d="${c.d}" fill="none" stroke="${t.link}" stroke-width="3" stroke-dasharray="1 6" stroke-linecap="round"/>`);
  for (const s of sc.strokes) { const c = onCanvas(s.color, o.dark); out.push(`<path d="${s.d}" fill="none" stroke="${c}" stroke-width="${s.w}" stroke-linecap="${s.dashed ? 'butt' : 'round'}" stroke-linejoin="round"${s.dashed ? ' stroke-dasharray="7 5"' : ''}/>`); if (s.core) out.push(`<path d="${s.d}" fill="none" stroke="${t.bg}" stroke-width="${s.core.w}" stroke-linecap="round"${s.core.dash ? ` stroke-dasharray="${s.core.dash}"` : ''}/>`); }
  for (const s of sc.symbols) out.push(`<rect x="${(-s.w / 2).toFixed(1)}" y="${-s.h / 2}" width="${s.w.toFixed(1)}" height="${s.h}" rx="${s.h / 2}" transform="translate(${s.x} ${s.y}) rotate(${s.angle})" fill="${t.stop}" stroke="${s.kind === 'stop' ? onCanvas(s.color, o.dark) : t.ring}" stroke-width="${ringOf(s)}"/>`);
  for (const l of labels) l.rows.forEach((r, i) => out.push(`<text x="${l.x.toFixed(1)}" y="${(l.y + (i - (l.rows.length - 1) / 2) * LEAD + FONT * 0.34).toFixed(1)}" text-anchor="${l.anchor}" fill="${t.ink}" font-weight="${l.bold ? 700 : 500}" stroke="${t.bg}" stroke-width="3" paint-order="stroke" stroke-linejoin="round">${esc(r.text)}</text>`));
  for (const b of bd) out.push(`<rect x="${(b.x - b.w / 2).toFixed(1)}" y="${(b.y - (b.small ? 6.5 : 9)).toFixed(1)}" width="${b.w.toFixed(1)}" height="${b.small ? 13 : 18}" rx="${b.small ? 3.5 : 5}" fill="${b.color}"/><text x="${b.x.toFixed(1)}" y="${(b.y + (b.small ? 3.4 : 4.6)).toFixed(1)}" text-anchor="middle" fill="${b.ink}" font-weight="800" font-size="${b.small ? 9.5 : 13}">${esc(b.text)}</text>`);
  if (o.title) out.push(`<text x="${x0 + P}" y="${y0 + 52}" font-size="30" font-weight="800" fill="${t.ink}">${esc(o.title)}</text>`);
  if (o.credit) out.push(`<text x="${x0 + P}" y="${y1 - 24}" font-size="12" fill="${t.soft}">${esc(o.credit)}</text>`);
  return out.join('\n') + '</svg>';
}
