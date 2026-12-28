import type { Jobs } from './worker.ts';

let w: Worker | null = null, n = 0;
const open = new Map<number, { ok(v: any): void; no(e: Error): void }>();
export function work<K extends keyof Jobs>(job: K, arg: Parameters<Jobs[K]>[0]): Promise<ReturnType<Jobs[K]>> {
  if (!w) {
    w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e) => { const p = open.get(e.data.id); open.delete(e.data.id); if (e.data.error) p?.no(new Error(e.data.error)); else p?.ok(e.data.ok); };
    w.onerror = () => { open.forEach((p) => p.no(new Error('The background task stopped. Try again.'))); open.clear(); w?.terminate(); w = null; };
  }
  return new Promise((ok, no) => { const id = ++n; open.set(id, { ok, no }); w!.postMessage({ id, job, arg }); });
}
