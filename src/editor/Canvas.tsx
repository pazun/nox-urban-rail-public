import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { badges as makeBadges, labelInputs } from '@core/layout/export.ts';
import { placeLabels, type PlacedLabel } from '@core/layout/labels.ts';
import { buildScene } from '@core/layout/render.ts';
import { segDist } from '@core/geo.ts';
import { onCanvas } from '@core/palette.ts';
import type { Bundle, XY } from '@core/schema.ts';
import * as O from '@core/editor/ops.ts';
import { useDark, usePrefs } from '../app/lib/prefs.ts';
import { Badges, Labels, Links, Strokes, Symbols } from '../app/map/Sheet.tsx';
import { useViewport, type View } from '../app/map/useViewport.ts';
import { useActions } from './actions.ts';
import { useEditor } from './store.ts';

type Drag = { kind: 'nodes'; ids: string[]; lead: string; from: XY } | { kind: 'bend'; edge: string; i: number } | { kind: 'label'; node: string; from: XY; at: XY; l: PlacedLabel } | { kind: 'box'; from: XY; to: XY; add: string[] };
interface Guide { a: XY; b: XY }

export function Canvas({ bundle }: { bundle: Bundle }) {
  const box = useRef<HTMLDivElement>(null), g = useRef<SVGGElement>(null), { sel, tool, line, from, snap, reveal, select, set, commit } = useEditor(), act = useActions(), dark = useDark(), lang = usePrefs((s) => s.lang);
  // A drag works on a local copy, so the side panels stay still until it ends.
  const [live, setLive] = useState<Bundle | null>(null), [guides, setGuides] = useState<Guide[]>([]), [hover, setHover] = useState<XY | null>(null), [mark, setMark] = useState<{ a: XY; b: XY } | null>(null), [k, setK] = useState(1), drag = useRef<Drag | null>(null), started = useRef(false);
  const b = live ?? bundle, { network: net, layout } = b;
  const scene = useMemo(() => buildScene(net, layout, { all: true }), [net, layout]), sym = useMemo(() => new Map(scene.symbols.map((s) => [s.node, s])), [scene]);
  const still = useMemo(() => { const sc = buildScene(bundle.network, bundle.layout, { all: true }), l = placeLabels(sc, labelInputs(bundle.network, bundle.layout, sc, lang)); return { labels: l, tags: makeBadges(bundle.network, sc, l), at: new Map(sc.symbols.map((s) => [s.node, s])) }; }, [bundle, lang]);
  const labels = useMemo(() => { if (!live) return still.labels; const d = drag.current; return still.labels.map((l) => { const p = still.at.get(l.node), q = sym.get(l.node); let dx = p && q ? q.x - p.x : 0, dy = p && q ? q.y - p.y : 0; if (d?.kind === 'label' && d.node === l.node) { dx = d.at[0] - d.from[0]; dy = d.at[1] - d.from[1]; } return dx || dy ? { ...l, x: l.x + dx, y: l.y + dy } : l; }); }, [live, still, sym]);
  const paths = useMemo(() => { const pos = new Map(layout.nodes.map((n) => [n.id, [n.x, n.y] as XY])); return layout.edges.map((e) => ({ e, id: O.edgeId(e), pts: [pos.get(e.a)!, ...e.points, pos.get(e.b)!] })); }, [layout]);
  const chosen = sel?.type === 'nodes' ? sel.ids : [], edge = sel?.type === 'edge' ? paths.find((p) => p.id === sel.id) : undefined;

  const onView = useCallback((v: View) => { g.current?.setAttribute('transform', `translate(${v.x.toFixed(2)} ${v.y.toFixed(2)}) scale(${v.k.toFixed(4)})`); setK(+v.k.toPrecision(2)); }, []);
  const at = (p: XY): XY => { const v = vp.view.current; return [(p[0] - v.x) / v.k, (p[1] - v.y) / v.k]; };
  const hitNode = (q: XY, slack = 9): string | null => { let best: string | null = null, bd = slack / vp.view.current.k; for (const s of scene.symbols) { const d = Math.hypot(s.x - q[0], s.y - q[1]) - Math.max(s.w, s.h) / 2; if (d < bd) { bd = d; best = s.node; } } return best; };
  const hitEdge = (q: XY): string | null => { let best: string | null = null, bd = 8 / vp.view.current.k + 3; for (const p of paths) for (let i = 1; i < p.pts.length; i++) { const d = segDist(q, p.pts[i - 1], p.pts[i]) - p.e.lines.length * 3; if (d < bd) { bd = d; best = p.id; } } return best; };
  const hitLabel = (q: XY) => labels.find((l) => q[0] > l.box.x0 && q[0] < l.box.x1 && q[1] > l.box.y0 && q[1] < l.box.y1);
  const hitBend = (q: XY): number => (edge ? edge.e.points.findIndex((p) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 11 / vp.view.current.k) : -1);
  /** Snap a moving symbol to others in line with it, straight or at 45 degrees, and otherwise to the grid. */
  const magnet = (p: XY, skip: Set<string>, off: boolean): { p: XY; guides: Guide[] } => {
    if (off) return { p, guides: [] };
    const tol = 7 / vp.view.current.k, out: Guide[] = []; let [x, y] = p, fx = false, fy = false, bx = tol, by = tol, gx: XY | null = null, gy: XY | null = null;
    for (const n of layout.nodes) { if (skip.has(n.id)) continue; const near = Math.hypot(n.x - p[0], n.y - p[1]); if (near > 900) continue; if (Math.abs(n.x - p[0]) < bx) { bx = Math.abs(n.x - p[0]); gx = [n.x, n.y]; } if (Math.abs(n.y - p[1]) < by) { by = Math.abs(n.y - p[1]); gy = [n.x, n.y]; } }
    if (gx) { x = gx[0]; fx = true; } if (gy) { y = gy[1]; fy = true; }
    if (snap) { if (!fx) x = O.snap(x); if (!fy) y = O.snap(y); }
    if (!fx && !fy) { let bd = tol; for (const e of layout.edges) { const o = skip.has(e.a) && !skip.has(e.b) ? e.b : skip.has(e.b) && !skip.has(e.a) ? e.a : null, n = o && layout.nodes.find((q) => q.id === o); if (!n) continue; for (const s of [1, -1]) { const d = (p[1] - n.y - s * (p[0] - n.x)) / 2; if (Math.abs(d) < bd) { bd = Math.abs(d); x = p[0] + s * d; y = p[1] - d; out.length = 0; out.push({ a: [n.x, n.y], b: [x, y] }); } } } }
    if (gx) out.push({ a: gx, b: [x, y] }); if (gy) out.push({ a: gy, b: [x, y] });
    return { p: [Math.round(x * 10) / 10, Math.round(y * 10) / 10], guides: out };
  };
  const vp = useViewport(box, {
    bounds: scene.symbols.length ? scene.bounds : [-400, -300, 400, 300], min: 0.05, max: 5, quickZoom: false, onView,
    onHover: (p) => setHover(p ? at(p) : null),
    onDragStart: (p, e) => {
      if (tool !== 'select' || e.button) return false;
      const q = at(p), bend = hitBend(q); started.current = false;
      if (bend >= 0) { drag.current = { kind: 'bend', edge: edge!.id, i: bend }; return true; }
      const n = hitNode(q);
      if (n) { if (e.shiftKey) return false; drag.current = { kind: 'nodes', ids: chosen.includes(n) ? chosen : [n], lead: n, from: q }; return true; }
      const l = hitLabel(q); if (l && chosen.includes(l.node)) { drag.current = { kind: 'label', node: l.node, from: q, at: q, l }; return true; }
      if (e.shiftKey) { drag.current = { kind: 'box', from: q, to: q, add: chosen }; return true; }
      return false;
    },
    onDrag: (p, e) => {
      const d = drag.current, q = at(p); if (!d) return;
      if (!started.current && d.kind !== 'bend' && Math.hypot(q[0] - d.from[0], q[1] - d.from[1]) * vp.view.current.k < 4) return; started.current = true;
      if (d.kind === 'nodes') { const n = bundle.layout.nodes.find((x) => x.id === d.lead)!, m = magnet([n.x + q[0] - d.from[0], n.y + q[1] - d.from[1]], new Set(d.ids), e.altKey); setGuides(m.guides); setLive(O.moveNodes(bundle, d.ids, m.p[0] - n.x, m.p[1] - n.y)); }
      else if (d.kind === 'bend') { const m = magnet(q, new Set(), e.altKey); setGuides(m.guides); setLive(O.moveBend(bundle, d.edge, d.i, m.p)); }
      else if (d.kind === 'label') { d.at = q; setLive({ ...bundle }); }
      else { d.to = q; setMark({ a: d.from, b: q }); }
    },
    onDragEnd: (p, _e, moved) => {
      const d = drag.current; drag.current = null; setGuides([]); setMark(null);
      if (!d || !moved || !started.current) { setLive(null); return; }
      if (d.kind === 'box') { const [x0, x1] = [d.from[0], d.to[0]].sort((u, v) => u - v), [y0, y1] = [d.from[1], d.to[1]].sort((u, v) => u - v); const ids = layout.nodes.filter((n) => n.x > x0 && n.x < x1 && n.y > y0 && n.y < y1).map((n) => n.id); select({ type: 'nodes', ids: [...new Set([...d.add, ...ids])] }); return; }
      if (d.kind === 'label') { const s = still.at.get(d.node)!, q = at(p), x = d.l.x + q[0] - d.from[0], y = d.l.y + q[1] - d.from[1]; commit('move a name', O.setLabel(bundle, d.node, { dx: Math.round((x - s.x) * 10) / 10, dy: Math.round((y - s.y) * 10) / 10, anchor: d.l.anchor, lines: d.l.rows.length })); }
      else if (live) commit(d.kind === 'nodes' ? (d.ids.length > 1 ? `move ${d.ids.length} symbols` : 'move a symbol') : 'move a bend', live, d.kind === 'nodes' ? { sel: { type: 'nodes', ids: d.ids } } : {});
      setLive(null);
    },
    onTap: (p, e) => {
      const q = at(p), n = hitNode(q, e.pointerType === 'touch' ? 18 : 9);
      if (tool === 'station') { const ed = n ? null : hitEdge(q); if (n) select({ type: 'nodes', ids: [n] }); else act.addStation({ xy: snap && !e.altKey ? [O.snap(q[0]), O.snap(q[1])] : q, edge: ed ?? undefined }); return; }
      if (tool === 'connect') { if (n) act.connectTo(layout.nodes.find((x) => x.id === n)!.stations); else set({ from: null }); return; }
      if (edge && hitBend(q) >= 0 && e.altKey) { commit('remove a bend', O.removeBend(bundle, edge.id, hitBend(q))); return; }
      const l = n ? null : hitLabel(q), node = n ?? l?.node;
      if (node) { select(e.shiftKey ? { type: 'nodes', ids: chosen.includes(node) ? chosen.filter((x) => x !== node) : [...chosen, node] } : { type: 'nodes', ids: [node] }); return; }
      const ed = hitEdge(q); select(ed ? { type: 'edge', id: ed } : null);
    },
  });
  const fitAll = useCallback((ms = 300) => { const s = scene.symbols; if (!s.length) { const r = box.current!.getBoundingClientRect(); vp.set({ k: 1, x: r.width / 2, y: r.height / 2 }); return; } vp.fit(scene.bounds, { top: 60, bottom: 60, left: 70, right: 70 }, { max: 1.4 }, ms); }, [scene, vp]);
  const first = useRef(false); useEffect(() => { if (!first.current) { first.current = true; fitAll(0); } }, [fitAll]);
  const near = useCallback((x: number, y: number) => { const r = box.current!.getBoundingClientRect(), z = Math.max(vp.view.current.k, 0.9); vp.animate({ k: z, x: r.width / 2 - x * z, y: r.height / 2 - y * z }, 300); }, [vp]);
  useEffect(() => { const n = reveal && useEditor.getState().bundle && O.nodeOf(useEditor.getState().bundle!.layout, reveal.station); if (n) near(n.x, n.y); }, [reveal, near]);

  const key = (e: React.KeyboardEvent) => {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (dir && chosen.length) { e.preventDefault(); const s = O.GRID * (e.shiftKey ? 4 : 1); commit('move symbols', O.moveNodes(bundle, chosen, dir[0] * s, dir[1] * s), { key: `nudge ${chosen.join()}` }); }
  };
  const col = (id: string | null) => { const l = net.lines.find((x) => x.id === id); return l ? onCanvas(l.color, dark) : '#3f9c14'; }, start = from && O.nodeOf(layout, from), step = O.GRID * 4, z = 1 / k, ring = (s: { x: number; y: number; w: number; h: number; angle: number }, c = '#3f9c14', key?: string) => <rect key={key} x={-s.w / 2 - 5} y={-s.h / 2 - 5} width={s.w + 10} height={s.h + 10} rx={s.h / 2 + 5} transform={`translate(${s.x} ${s.y}) rotate(${s.angle})`} fill="none" stroke={c} strokeWidth={Math.max(2.5, 2 * z)} />;
  const lineSel = sel?.type === 'line' ? sel.id : null, H = useMemo(() => (lineSel ? scene.strokes.filter((s) => s.lines.includes(lineSel)) : null), [scene, lineSel]);
  return (
    <div ref={box} className={`diagram ed-canvas tool-${tool}`} data-testid="schematic" tabIndex={0} role="application" aria-label="Diagram canvas. Choose stations in the Stations tab, then use the arrow keys here to move them." onKeyDown={key}>
      <svg className="map-font" aria-hidden="true" width="100%" height="100%">
        <defs><pattern id="grid" width={step} height={step} patternUnits="userSpaceOnUse"><path d={`M${step} 0H0V${step}`} fill="none" stroke="var(--rule)" strokeWidth={Math.min(1, z)} opacity={0.55} /></pattern></defs>
        <g ref={g}>
          {snap && k > 0.25 && <rect x={scene.bounds[0] - 6000} y={scene.bounds[1] - 6000} width={scene.bounds[2] - scene.bounds[0] + 12000} height={scene.bounds[3] - scene.bounds[1] + 12000} fill="url(#grid)" transform="translate(0 0)" />}
          <Links links={scene.connectors} dark={dark} /><g opacity={H ? 0.2 : 1}><Strokes strokes={scene.strokes} dark={dark} /></g>{H && <Strokes strokes={H} dark={dark} />}
          <Symbols symbols={scene.symbols} dark={dark} /><Labels labels={labels} dark={dark} />{!live && <Badges items={still.tags} />}
          {guides.map((u, i) => <line key={i} x1={u.a[0]} y1={u.a[1]} x2={u.b[0]} y2={u.b[1]} stroke="#e8590c" strokeWidth={1.3 * z} strokeDasharray={`${5 * z} ${4 * z}`} />)}
          {edge && <g><path d={`M${edge.pts.map((p) => p.join(' ')).join('L')}`} fill="none" stroke="#3f9c14" strokeWidth={2.4 * z} strokeDasharray={`${6 * z} ${4 * z}`} />{edge.e.points.map((p, i) => <rect key={i} x={p[0] - 6 * z} y={p[1] - 6 * z} width={12 * z} height={12 * z} rx={2 * z} fill="#fff" stroke="#3f9c14" strokeWidth={2.4 * z} />)}</g>}
          {chosen.map((i) => { const s = sym.get(i); return s && ring(s, '#3f9c14', i); })}
          {tool === 'connect' && start && sym.get(start.id) && <>{ring(sym.get(start.id)!, col(line))}{hover && <line x1={start.x} y1={start.y} x2={hover[0]} y2={hover[1]} stroke={col(line)} strokeWidth={4} strokeDasharray="8 6" strokeLinecap="round" />}</>}
          {tool === 'station' && hover && <circle cx={snap ? O.snap(hover[0]) : hover[0]} cy={snap ? O.snap(hover[1]) : hover[1]} r={5} fill="var(--sheet)" stroke={col(line)} strokeWidth={2.4} />}
          {mark && <rect x={Math.min(mark.a[0], mark.b[0])} y={Math.min(mark.a[1], mark.b[1])} width={Math.abs(mark.a[0] - mark.b[0])} height={Math.abs(mark.a[1] - mark.b[1])} fill="#3f9c1422" stroke="#3f9c14" strokeWidth={z} />}
        </g>
      </svg>
      <div className="map-tools" data-map-ui style={{ bottom: 16 }}>
        <button type="button" onClick={() => vp.zoomBy(1.4)} aria-label="Zoom in" title="Zoom in"><svg viewBox="0 0 20 20"><path d="M10 4v12M4 10h12" /></svg></button>
        <button type="button" onClick={() => vp.zoomBy(1 / 1.4)} aria-label="Zoom out" title="Zoom out"><svg viewBox="0 0 20 20"><path d="M4 10h12" /></svg></button>
        <button type="button" onClick={() => fitAll()} aria-label="Show the whole network" title="Show the whole network"><svg viewBox="0 0 20 20"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" /></svg></button>
      </div>
    </div>
  );
}
