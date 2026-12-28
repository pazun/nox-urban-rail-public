import { useEffect, useRef, useState, type ReactNode } from 'react';

export type Snap = 'peek' | 'half' | 'full';
const PEEK = 196;
/** Mobile panel with three heights. Drag the handle, tap it, or use the arrow keys on it. */
export function BottomSheet({ snap, onSnap, head, children }: { snap: Snap; onSnap(s: Snap): void; head: ReactNode; children: ReactNode }) {
  const [drag, setDrag] = useState<number | null>(null), at = useRef({ y: 0, h: 0, moved: false, t: 0 }), body = useRef<HTMLDivElement>(null);
  const H = () => window.innerHeight, px = (s: Snap) => (s === 'peek' ? PEEK : s === 'half' ? Math.round(H() * 0.54) : H() - 60);
  const [, force] = useState(0);
  useEffect(() => { const f = () => force((x) => x + 1); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  useEffect(() => { if (snap === 'peek') body.current?.scrollTo(0, 0); }, [snap]);
  const order: Snap[] = ['peek', 'half', 'full'], step = (d: number) => onSnap(order[Math.max(0, Math.min(2, order.indexOf(snap) + d))]);
  const down = (e: React.PointerEvent) => { at.current = { y: e.clientY, h: px(snap), moved: false, t: e.timeStamp }; (e.currentTarget as Element).setPointerCapture(e.pointerId); };
  const move = (e: React.PointerEvent) => { if (!e.currentTarget.hasPointerCapture(e.pointerId)) return; const d = at.current.y - e.clientY; if (Math.abs(d) > 4) at.current.moved = true; if (at.current.moved) setDrag(Math.max(110, Math.min(px('full'), at.current.h + d))); };
  const up = (e: React.PointerEvent) => {
    if (!at.current.moved) { onSnap(snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'half'); setDrag(null); return; }
    // From the pointer itself: after a quick pull the last movement may not have been drawn yet.
    const d = at.current.y - e.clientY, h = Math.max(110, Math.min(px('full'), at.current.h + d)), v = d / Math.max(1, e.timeStamp - at.current.t), aim = h + v * 180;
    onSnap(order.reduce((a, b) => (Math.abs(px(b) - aim) < Math.abs(px(a) - aim) ? b : a))); setDrag(null);
  };
  return (
    <section className={`sheet${drag !== null ? ' dragging' : ''}`} style={{ height: drag ?? px(snap) }} aria-label="Journey planner">
      <button type="button" className="grip" aria-label={`Panel height: ${snap}. Use the up and down arrow keys to change it.`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}
        onKeyDown={(e) => { if (e.key === 'ArrowUp') step(1); else if (e.key === 'ArrowDown') step(-1); else if (e.key === 'Enter' || e.key === ' ') step(snap === 'full' ? -1 : 1); else return; e.preventDefault(); }}><i /></button>
      {head}
      <div className="sheet-body" ref={body}>{children}</div>
    </section>
  );
}
export const sheetInset = (s: Snap) => (s === 'peek' ? PEEK : Math.round(window.innerHeight * 0.54));
