import { create } from 'zustand';
import { api, ApiError, forget } from '../app/lib/api.ts';
import type { Bundle } from '@core/schema.ts';
import type { Report } from '@core/validate.ts';

export type Sel = { type: 'nodes'; ids: string[]; station?: string } | { type: 'edge'; id: string } | { type: 'line'; id: string } | { type: 'transfer'; a: string; z: string } | null;
export type Tool = 'select' | 'station' | 'connect';
export type Tab = 'lines' | 'stations' | 'transfers' | 'network' | 'checks' | 'history';
export type Pane = 'schematic' | 'map' | 'both' | 'preview';
interface Step { label: string; bundle: Bundle; sel: Sel; key?: string; at: number }
interface State {
  id: string; bundle: Bundle | null; error: string | null; netState: string; published: number | null; hasDraft: boolean; version: number;
  save: 'saved' | 'dirty' | 'saving' | 'failed' | 'conflict'; saveError: string | null; theirs: number;
  past: Step[]; future: Step[]; sel: Sel; tool: Tool; line: string | null; from: string | null; tab: Tab; pane: Pane; snap: boolean;
  report: Report | null; note: { text: string; bad?: boolean; n: number } | null; reveal: { station: string; n: number } | null;
  load(id: string): Promise<void>;
  /** Apply a change. Changes with the same key in quick succession become one undo step. */
  commit(label: string, next: Bundle, o?: { key?: string; sel?: Sel }): void;
  undo(): void; redo(): void; flush(force?: boolean): Promise<boolean>; select(s: Sel): void; set(p: Partial<Pick<State, 'tool' | 'line' | 'from' | 'tab' | 'pane' | 'snap' | 'report'>>): void;
  say(text: string, bad?: boolean): void; show(station: string): void;
}
let timer = 0, n = 0;
export const useEditor = create<State>()((set, get) => {
  const touch = () => { clearTimeout(timer); timer = window.setTimeout(() => void get().flush(), 2000); };
  const swap = (from: 'past' | 'future', to: 'past' | 'future') => () => {
    const s = get(), step = s[from].at(-1); if (!step || !s.bundle) return;
    set({ [from]: s[from].slice(0, -1), [to]: [...s[to], { ...step, bundle: s.bundle, sel: s.sel, key: undefined }], bundle: step.bundle, sel: step.sel, from: null, save: s.save === 'conflict' ? 'conflict' : 'dirty' } as Partial<State>);
    get().say(`${from === 'past' ? 'Undid' : 'Redid'}: ${step.label}`); touch();
  };
  return {
    id: '', bundle: null, error: null, netState: '', published: null, hasDraft: false, version: 0, save: 'saved', saveError: null, theirs: 0, past: [], future: [], sel: null, tool: 'select', line: null, from: null, tab: 'lines', pane: 'schematic', snap: true, report: null, note: null, reveal: null,
    async load(id) {
      clearTimeout(timer); set({ id, bundle: null, error: null, past: [], future: [], sel: null, line: null, from: null, tool: 'select', report: null, save: 'saved', saveError: null });
      try {
        const r = await api<{ state: string; publishedRevision: number | null; draft: { version: number } | null; bundle: Bundle }>(`/admin/networks/${encodeURIComponent(id)}`);
        if (get().id === id) set({ bundle: r.bundle, netState: r.state, published: r.publishedRevision, hasDraft: !!r.draft, version: r.draft?.version ?? 0, line: r.bundle.network.lines[0]?.id ?? null });
      } catch (e) { if (get().id === id) set({ error: (e as Error).message }); }
    },
    commit(label, next, o = {}) {
      const s = get(); if (!s.bundle || next === s.bundle) return;
      const last = s.past.at(-1), join = o.key && last?.key === o.key && Date.now() - last.at < 1500;
      set({ bundle: next, future: [], past: join ? [...s.past.slice(0, -1), { ...last, at: Date.now() }] : [...s.past.slice(-199), { label, bundle: s.bundle, sel: s.sel, key: o.key, at: Date.now() }], ...(o.sel !== undefined && { sel: o.sel }), save: s.save === 'conflict' ? 'conflict' : 'dirty' });
      touch();
    },
    undo: swap('past', 'future'), redo: swap('future', 'past'),
    async flush(force) {
      clearTimeout(timer); const s = get(); if (!s.bundle || (s.save === 'saved' && !force)) return true; if (s.save === 'saving') { touch(); return false; } if (s.save === 'conflict' && !force) return false;
      const sent = s.bundle, id = s.id; set({ save: 'saving' });
      try {
        const r = await api<{ version: number }>(`/admin/networks/${encodeURIComponent(id)}/draft`, { method: 'PUT', body: { version: force && s.save === 'conflict' ? s.theirs : s.version, bundle: sent } });
        if (get().id !== id) return true;
        const same = get().bundle === sent; set({ version: r.version, hasDraft: true, save: same ? 'saved' : 'dirty', saveError: null }); if (!same) touch(); return same;
      } catch (e) {
        const x = e as ApiError; if (get().id !== id) return false;
        set(x.status === 409 ? { save: 'conflict', saveError: x.message, theirs: x.data?.version ?? 0 } : { save: 'failed', saveError: x.data?.issues?.[0]?.message ?? x.message }); return false;
      }
    },
    select: (sel) => set({ sel }), set: (p) => set(p as Partial<State>), say: (text, bad) => set({ note: { text, bad, n: ++n } }), show: (station) => set({ reveal: { station, n: ++n } }),
  };
});
export const published = () => { forget(); };
