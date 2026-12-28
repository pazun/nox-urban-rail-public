import { useCallback, useEffect, useRef } from 'react';
import { reducedMotion } from '../lib/prefs.ts';

export interface View { x: number; y: number; k: number }
export interface Insets { top: number; right: number; bottom: number; left: number }
interface Opts {
  bounds: [number, number, number, number]; min?: number; max?: number;
  /** Double click to zoom. The editor turns it off, because quick clicks place stations there. */
  quickZoom?: boolean;
  onView(v: View): void;
  onTap?(p: [number, number], e: PointerEvent): void;
  onHover?(p: [number, number] | null): void;
  /** Return true to take over the drag (the editor moves a station instead of the sheet). */
  onDragStart?(p: [number, number], e: PointerEvent): boolean;
  onDrag?(p: [number, number], e: PointerEvent): void;
  onDragEnd?(p: [number, number], e: PointerEvent, moved: boolean): void;
}
/** Pan, pinch, wheel and animated moves for an SVG sheet. The view lives in a ref, so moving never re-renders React. */
export function useViewport(el: React.RefObject<HTMLElement | SVGSVGElement | null>, opts: Opts) {
  const view = useRef<View>({ x: 0, y: 0, k: 1 }), o = useRef(opts), raf = useRef(0);
  o.current = opts;
  const set = useCallback((v: View) => {
    const { bounds: b, min = 0.05, max = 4 } = o.current, r = el.current?.getBoundingClientRect();
    const k = Math.min(max, Math.max(min, v.k)); let { x, y } = v;
    // Keep part of the sheet on screen.
    if (r) { const m = 90; x = Math.min(r.width - m - b[0] * k, Math.max(m - b[2] * k, x)); y = Math.min(r.height - m - b[1] * k, Math.max(m - b[3] * k, y)); }
    view.current = { x, y, k }; o.current.onView(view.current);
  }, [el]);
  const stop = useCallback(() => cancelAnimationFrame(raf.current), []);
  const animate = useCallback((to: View, ms = 420) => {
    stop();
    if (reducedMotion() || ms === 0 || document.hidden) { set(to); return; }
    const r = el.current!.getBoundingClientRect(), a = view.current, t0 = performance.now(), cx = r.width / 2, cy = r.height / 2;
    const A = [(cx - a.x) / a.k, (cy - a.y) / a.k], B = [(cx - to.x) / to.k, (cy - to.y) / to.k];
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / ms), e = 1 - (1 - p) ** 3, k = a.k * (to.k / a.k) ** e;
      // Move the centre in step with the zoom, so the motion follows a straight line on screen.
      const w = Math.abs(to.k - a.k) < 1e-6 ? e : (1 / k - 1 / a.k) / (1 / to.k - 1 / a.k), qx = A[0] + (B[0] - A[0]) * w, qy = A[1] + (B[1] - A[1]) * w;
      set({ k, x: cx - qx * k, y: cy - qy * k });
      if (p < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, [el, set, stop]);
  const zoomBy = useCallback((f: number, at?: [number, number], ms = 180) => {
    const r = el.current!.getBoundingClientRect(), v = view.current, { min = 0.05, max = 4 } = o.current, [cx, cy] = at ?? [r.width / 2, r.height / 2];
    const k = Math.min(max, Math.max(min, v.k * f)); const to = { k, x: cx - ((cx - v.x) / v.k) * k, y: cy - ((cy - v.y) / v.k) * k };
    if (ms) animate(to, ms); else { stop(); set(to); }
  }, [animate, el, set, stop]);
  const fit = useCallback((b: [number, number, number, number], ins: Insets, lim: { min?: number; max?: number } = {}, ms = 420) => {
    const r = el.current!.getBoundingClientRect(), w = Math.max(60, r.width - ins.left - ins.right), h = Math.max(60, r.height - ins.top - ins.bottom);
    const k = Math.max(lim.min ?? 0, Math.min(lim.max ?? 1.6, w / Math.max(1, b[2] - b[0]), h / Math.max(1, b[3] - b[1])));
    animate({ k, x: ins.left + w / 2 - ((b[0] + b[2]) / 2) * k, y: ins.top + h / 2 - ((b[1] + b[3]) / 2) * k }, ms);
  }, [animate, el]);

  useEffect(() => {
    const n = el.current; if (!n) return;
    const pts = new Map<number, [number, number]>(); let moved = 0, grabbed = false, vel: [number, number, number][] = [], last = 0;
    const loc = (e: PointerEvent | WheelEvent): [number, number] => { const r = n.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const down = (e: PointerEvent) => {
      if (e.button > 1 || (e.target as Element).closest('[data-map-ui]')) return;
      stop(); const p = loc(e);
      if (!pts.size) { moved = 0; vel = []; grabbed = !!o.current.onDragStart?.(p, e); }
      pts.set(e.pointerId, p); (n as Element).setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const p = loc(e), q = pts.get(e.pointerId);
      if (!q) { if (e.pointerType === 'mouse') o.current.onHover?.(p); return; }
      if (pts.size === 1) {
        moved += Math.hypot(p[0] - q[0], p[1] - q[1]); pts.set(e.pointerId, p);
        if (grabbed) { o.current.onDrag?.(p, e); return; }
        if (moved < 5) { pts.set(e.pointerId, q); moved = Math.hypot(p[0] - q[0], p[1] - q[1]); return; }
        set({ ...view.current, x: view.current.x + p[0] - q[0], y: view.current.y + p[1] - q[1] });
        vel.push([p[0] - q[0], p[1] - q[1], e.timeStamp]); if (vel.length > 6) vel.shift();
      } else if (pts.size === 2 && !grabbed) {
        const other = [...pts].find(([i]) => i !== e.pointerId)![1], d0 = Math.hypot(q[0] - other[0], q[1] - other[1]), d1 = Math.hypot(p[0] - other[0], p[1] - other[1]);
        pts.set(e.pointerId, p); moved = 99;
        const v = view.current, m0 = [(q[0] + other[0]) / 2, (q[1] + other[1]) / 2], m1 = [(p[0] + other[0]) / 2, (p[1] + other[1]) / 2], { min = 0.05, max = 4 } = o.current;
        const k = Math.min(max, Math.max(min, (v.k * d1) / Math.max(10, d0)));
        set({ k, x: m1[0] - ((m0[0] - v.x) / v.k) * k, y: m1[1] - ((m0[1] - v.y) / v.k) * k });
      }
    };
    const up = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return;
      const p = loc(e);
      if (grabbed) { if (!pts.size) { grabbed = false; o.current.onDragEnd?.(p, e, moved > 3); if (moved <= 3) o.current.onTap?.(p, e); } return; }
      if (pts.size) return;
      if (moved < 5 && e.type === 'pointerup') {
        if (o.current.quickZoom !== false && e.timeStamp - last < 300) { last = 0; zoomBy(1.8, p, 240); return; }
        last = e.timeStamp; o.current.onTap?.(p, e); return;
      }
      const f = vel.filter((x) => e.timeStamp - x[2] < 90);
      if (f.length > 2 && !reducedMotion()) {
        let vx = f.reduce((s, x) => s + x[0], 0) / f.length, vy = f.reduce((s, x) => s + x[1], 0) / f.length;
        const glide = () => { vx *= 0.93; vy *= 0.93; set({ ...view.current, x: view.current.x + vx, y: view.current.y + vy }); if (Math.hypot(vx, vy) > 0.4) raf.current = requestAnimationFrame(glide); };
        raf.current = requestAnimationFrame(glide);
      }
    };
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('[data-map-ui]')) return;
      e.preventDefault(); const d = e.deltaY * (e.deltaMode === 1 ? 18 : 1);
      zoomBy(Math.exp(-Math.max(-120, Math.min(120, d)) * (e.ctrlKey ? 0.01 : 0.0026)), loc(e), 0);
    };
    const leave = () => o.current.onHover?.(null);
    const H = n as HTMLElement;
    H.addEventListener('pointerdown', down); H.addEventListener('pointermove', move); H.addEventListener('pointerup', up); H.addEventListener('pointercancel', up); H.addEventListener('pointerleave', leave); H.addEventListener('wheel', wheel, { passive: false });
    return () => { stop(); H.removeEventListener('pointerdown', down); H.removeEventListener('pointermove', move); H.removeEventListener('pointerup', up); H.removeEventListener('pointercancel', up); H.removeEventListener('pointerleave', leave); H.removeEventListener('wheel', wheel); };
  }, [el, set, stop, zoomBy]);
  return { view, set, animate, zoomBy, fit, stop };
}
