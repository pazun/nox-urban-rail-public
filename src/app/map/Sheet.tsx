/** The drawn diagram as React SVG. Shared by the passenger map and the editor canvas. */
import { memo } from 'react';
import { onCanvas } from '@core/palette.ts';
import { ringOf, THEME } from '@core/layout/export.ts';
import { FONT, LEAD, type PlacedLabel } from '@core/layout/labels.ts';
import type { MapScene, Stroke, Symbol } from '@core/layout/render.ts';

const pal = (dark: boolean) => (dark ? THEME.dark : THEME.light);
export const Strokes = memo(function Strokes({ strokes, dark, grow = 1 }: { strokes: Stroke[]; dark: boolean; grow?: number }) {
  const t = pal(dark);
  return <g fill="none" strokeLinejoin="round">{strokes.map((s) => (
    <g key={s.key} data-lines={s.lines.join('|')}><path d={s.d} stroke={onCanvas(s.color, dark)} strokeWidth={s.w * grow} strokeLinecap={s.dashed ? 'butt' : 'round'} strokeDasharray={s.dashed ? '7 5' : undefined} />{s.core && <path d={s.d} stroke={t.bg} strokeWidth={s.core.w * grow} strokeDasharray={s.core.dash} strokeLinecap="round" />}</g>
  ))}</g>;
});
export const Links = memo(function Links({ links, dark }: { links: MapScene['connectors']; dark: boolean }) {
  return <g fill="none" stroke={pal(dark).link} strokeWidth={3} strokeDasharray="1 6" strokeLinecap="round">{links.map((c) => <path key={`${c.a}|${c.b}`} d={c.d} />)}</g>;
});
export const Symbols = memo(function Symbols({ symbols, dark }: { symbols: Symbol[]; dark: boolean }) {
  const t = pal(dark);
  return <g fill={t.stop}>{symbols.map((s) => <rect key={s.node} x={-s.w / 2} y={-s.h / 2} width={s.w} height={s.h} rx={s.h / 2} transform={`translate(${s.x} ${s.y}) rotate(${s.angle})`} stroke={s.kind === 'stop' ? onCanvas(s.color, dark) : t.ring} strokeWidth={ringOf(s)} />)}</g>;
});
export const Labels = memo(function Labels({ labels, dark, scale = 1 }: { labels: PlacedLabel[]; dark: boolean; scale?: number }) {
  const t = pal(dark);
  return <g fill={t.ink} stroke={t.bg} strokeWidth={3 * scale} strokeLinejoin="round" paintOrder="stroke" fontSize={FONT * scale}>{labels.map((l) => (
    <text key={l.node} x={l.x} textAnchor={l.anchor} fontWeight={l.bold ? 700 : 500}>{l.rows.map((r, i) => <tspan key={i} x={l.x} y={l.y + ((i - (l.rows.length - 1) / 2) * LEAD + FONT * 0.34) * scale}>{r.text}</tspan>)}</text>
  ))}</g>;
});
export const Badges = memo(function Badges({ items }: { items: { x: number; y: number; text: string; color: string; ink: string; w: number; small?: boolean }[] }) {
  return <g fontSize={13} fontWeight={800} textAnchor="middle">{items.map((b, i) => <g key={i} fontSize={b.small ? 9.5 : 13}><rect x={b.x - b.w / 2} y={b.y - (b.small ? 6.5 : 9)} width={b.w} height={b.small ? 13 : 18} rx={b.small ? 3.5 : 5} fill={b.color} /><text x={b.x} y={b.y + (b.small ? 3.4 : 4.6)} fill={b.ink}>{b.text}</text></g>)}</g>;
});
