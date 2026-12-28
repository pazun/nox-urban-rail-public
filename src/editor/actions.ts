/** What the canvases and panels have in common: adding, connecting, deleting and arranging. */
import { useMemo } from 'react';
import * as O from '@core/editor/ops.ts';
import type { LonLat, XY } from '@core/schema.ts';
import { useEditor } from './store.ts';
import { work } from './work.ts';

const label = (id: string) => { const s = useEditor.getState().bundle?.network.stations.find((x) => x.id === id); return s?.names.en ?? s?.names.local ?? id; };
const actions = {
  /** `edge` puts the station into the connection that was clicked. */
  addStation(o: { xy?: XY; coord?: LonLat; edge?: string }) {
    const s = useEditor.getState(), b = s.bundle!; let name = 'New station'; for (let i = 2; b.network.stations.some((x) => x.names.local === name); i++) name = `New station ${i}`;
    const r = O.addStation(b, { ...o, name }); let next = r.bundle;
    const e = o.edge && b.layout.edges.find((x) => O.edgeId(x) === o.edge);
    if (e) { const A = b.layout.nodes.find((n) => n.id === e.a)!.stations, Z = b.layout.nodes.find((n) => n.id === e.b)!.stations; for (const p of A) for (const q of Z) next = O.insertStation(next, e.lines, p, q, r.id); }
    const node = O.nodeOf(next.layout, r.id)!; s.commit('add a station', next, { sel: { type: 'nodes', ids: [node.id] } });
  },
  connectTo(stations: string[]) {
    const s = useEditor.getState(), b = s.bundle!, l = b.network.lines.find((x) => x.id === s.line);
    if (!l) { s.say('Add or choose a line first. The Lines tab is on the left.', true); s.set({ tab: 'lines' }); return; }
    const on = new Set(b.network.services.filter((x) => x.lineId === l.id).flatMap((x) => x.stations)), to = stations.find((x) => on.has(x)) ?? stations[0];
    if (!s.from || s.from === to) { s.set({ from: s.from === to ? null : to }); return; }
    const r = O.connect(b, l.id, s.from, to), a = label(s.from), z = label(to);
    if (r.how === 'exists') s.say(`Line ${l.ref} already runs between ${a} and ${z}.`);
    else { s.commit(`connect ${a} and ${z}`, r.bundle); s.say({ started: `Line ${l.ref} starts with ${a} and ${z}.`, extended: `Line ${l.ref} now reaches ${on.has(to) ? a : z}.`, joined: `Two parts of line ${l.ref} are joined.`, closed: `Line ${l.ref} is now a loop.`, branch: `Added a branch from ${on.has(to) && !on.has(s.from) ? z : a}. Open the line to let its trains run through.` }[r.how]); }
    s.set({ from: to });
  },
  remove() {
    const s = useEditor.getState(), b = s.bundle, x = s.sel; if (!b || !x) return;
    if (x.type === 'nodes') { const st = x.station ? [x.station] : x.ids.flatMap((i) => b.layout.nodes.find((n) => n.id === i)?.stations ?? []); s.commit(st.length > 1 ? `delete ${st.length} stations` : `delete ${label(st[0])}`, st.reduce((q, i) => O.removeStation(q, i), b), { sel: null }); s.say(`${st.length > 1 ? `Deleted ${st.length} stations` : `Deleted ${label(st[0])}`}. Undo brings ${st.length > 1 ? 'them' : 'it'} back.`); }
    else if (x.type === 'edge') { const e = b.layout.edges.find((q) => O.edgeId(q) === x.id); if (!e) return; const A = b.layout.nodes.find((n) => n.id === e.a)!.stations, Z = b.layout.nodes.find((n) => n.id === e.b)!.stations; let next = b; for (const l of e.lines) for (const p of A) for (const q of Z) next = O.disconnect(next, l, p, q); s.commit('remove a connection', next, { sel: null }); }
    else if (x.type === 'line') { const l = b.network.lines.find((q) => q.id === x.id); if (!l) return; const next = O.removeLine(b, x.id); s.commit(`delete line ${l.ref}`, next, { sel: null }); s.set({ line: next.network.lines[0]?.id ?? null }); s.say(`Deleted line ${l.ref}. Undo brings it back.`); }
    else s.commit('remove a transfer', O.removeTransfer(b, x.a, x.z), { sel: null });
  },
  async arrange(keep: boolean) {
    const s = useEditor.getState(), b = s.bundle!; if (!b.network.services.length) { s.say('Connect some stations first. There is nothing to arrange yet.', true); return; }
    s.say('Drawing a new diagram…');
    try {
      const l = await work('layout', b), now = useEditor.getState(); if (now.id !== s.id || !now.bundle) return;
      // Work done while the diagram was being drawn is kept: bring the new layout in line with it.
      const next = O.applyLayout({ ...b, network: b.network }, l, keep); now.commit(keep ? 'arrange the diagram' : 'reset the diagram', now.bundle === b ? next : O.sync(b, { ...now.bundle, layout: next.layout })); now.say(keep ? 'Arranged. Symbols you placed by hand stayed where they were.' : 'The diagram is back to the generated layout.');
    } catch (e) { useEditor.getState().say((e as Error).message, true); }
  },
  goTo(ref?: { type: string; id: string }) {
    const s = useEditor.getState(), b = s.bundle; if (!ref || !b) return;
    if (ref.type === 'station') { const n = O.nodeOf(b.layout, ref.id); if (n) s.select({ type: 'nodes', ids: [n.id], station: ref.id }); s.show(ref.id); }
    else if (ref.type === 'node') { const n = b.layout.nodes.find((x) => x.id === ref.id); if (n) { s.select({ type: 'nodes', ids: [n.id] }); s.show(n.stations[0]); } }
    else if (ref.type === 'line') { s.select({ type: 'line', id: ref.id }); s.set({ line: ref.id }); }
    else if (ref.type === 'service') { const v = b.network.services.find((x) => x.id === ref.id); if (v) s.select({ type: 'line', id: v.lineId }); }
    else if (ref.type === 'transfer') { const [a, z] = ref.id.split('|'); if (z) { s.select({ type: 'transfer', a, z }); s.show(a); } }
    else if (ref.type === 'segment') { const [l] = ref.id.split('|'); if (b.network.lines.some((x) => x.id === l)) s.select({ type: 'line', id: l }); }
    else s.set({ tab: 'network' });
  },
};
export const useActions = () => useMemo(() => actions, []);
export { label as stationLabel };
