import { useEffect, useMemo, useState } from 'react';
import { unpackBundle, type PackedBundle } from '@core/pack.ts';
import type { Bundle, CatalogEntry, Names } from '@core/schema.ts';

export class ApiError extends Error { status: number; data: any; constructor(status: number, data: any) { super(data?.error ?? 'The server did not answer. Check your connection and try again.'); this.status = status; this.data = data; } }
let csrf = '';
export const setCsrf = (t: string) => { csrf = t; };
export async function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}, tries = 4): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api${path}`, { method: init.method ?? 'GET', signal: init.signal, headers: { ...(init.body !== undefined && { 'content-type': 'application/json' }), ...(csrf && { 'x-nox-csrf': csrf }) }, ...(init.body !== undefined && { body: JSON.stringify(init.body) }) });
  } catch (e) { if ((e as Error).name === 'AbortError') throw e; throw new ApiError(0, null); }
  // The server may still be starting, or restarting behind a proxy.
  if (r.status >= 502 && r.status <= 504 && !init.method && tries) { await new Promise((ok) => setTimeout(ok, 900)); return api(path, init, tries - 1); }
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(r.status, data);
  return data as T;
}
export interface Loaded<T> { data: T | null; error: ApiError | null; retry: () => void }
const store = new Map<string, { at: number; p: Promise<unknown>; v?: unknown }>();
/** Small stale-while-revalidate cache: revisiting a city is instant, and the browser revalidates by ETag. */
export function useApi<T>(path: string | null): Loaded<T> {
  const [n, setN] = useState(0);
  const [st, set] = useState<{ path: string | null; data: T | null; error: ApiError | null }>(() => ({ path, data: (path && (store.get(path)?.v as T)) || null, error: null }));
  useEffect(() => {
    if (!path) return;
    let on = true;
    const c = store.get(path);
    if (c?.v) set({ path, data: c.v as T, error: null }); else set((s) => (s.path === path ? { ...s, error: null } : { path, data: null, error: null }));
    if (c && Date.now() - c.at < 60_000 && !n) { c.p.then((v) => on && set({ path, data: v as T, error: null }), (e) => on && set({ path, data: null, error: e })); return () => { on = false; }; }
    const p = api<T>(path), e = { at: Date.now(), p, v: c?.v };
    store.set(path, e);
    p.then((v) => { e.v = v; if (on) set({ path, data: v, error: null }); }, (err) => { store.delete(path); if (on) set({ path, data: (c?.v as T) ?? null, error: err }); });
    return () => { on = false; };
  }, [path, n]);
  return { data: st.path === path ? st.data : null, error: st.path === path ? st.error : null, retry: () => setN((x) => x + 1) };
}
export const useCatalog = () => useApi<CatalogEntry[]>('/catalog');
export function useNetwork(id: string): Loaded<Bundle> {
  const r = useApi<PackedBundle & { revision: number }>(`/networks/${encodeURIComponent(id)}`), data = useMemo(() => (r.data ? unpackBundle(r.data) : null), [r.data]);
  return { ...r, data };
}
export interface StationHit { network: string; station: string; names: Names; colors: string[] }
export const forget = () => store.clear();
