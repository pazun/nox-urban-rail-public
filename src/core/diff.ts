/** What changed between two versions of a network, in words an editor can check. */
import type { Bundle } from './schema.ts';

export interface Change { kind: 'added' | 'removed' | 'changed'; what: 'line' | 'station' | 'service' | 'transfer' | 'time' | 'diagram' | 'network'; id: string; label: string; details: string[] }
const show = (v: unknown): string => (v === undefined || v === '' ? 'empty' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const WORD: Record<string, string> = { names: 'names', coord: 'coordinates', wheelchair: 'step-free access', status: 'status', color: 'colour', ref: 'code', mode: 'type', opened: 'opening date', interchangeSec: 'change time', headwaySec: 'train interval', altNames: 'other names', entrances: 'entrances', openingHours: 'hours', operatorId: 'operator' };
function fields(a: Record<string, unknown>, b: Record<string, unknown>, skip: string[] = []): string[] {
  const out: string[] = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (skip.includes(k) || JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
    const plain = typeof (a[k] ?? b[k]) !== 'object';
    out.push(plain ? `${WORD[k] ?? k}: ${show(a[k])} to ${show(b[k])}` : k === 'names' ? `names: ${[...new Set([...Object.keys(a[k] ?? {}), ...Object.keys(b[k] ?? {})])].filter((l) => (a[k] as any)?.[l] !== (b[k] as any)?.[l]).map((l) => `${l} ${show((a[k] as any)?.[l])} to ${show((b[k] as any)?.[l])}`).join(', ')}` : `${WORD[k] ?? k} edited`);
  }
  return out;
}
export function diff(a: Bundle, b: Bundle): Change[] {
  const out: Change[] = [], A = a.network, B = b.network;
  const list = <T>(what: Change['what'], x: T[], y: T[], key: (t: T) => string, label: (t: T) => string, details: (p: T, q: T) => string[]) => {
    const m = new Map(x.map((t) => [key(t), t])), n = new Map(y.map((t) => [key(t), t]));
    for (const [k, t] of n) { const o = m.get(k); if (!o) out.push({ kind: 'added', what, id: k, label: label(t), details: [] }); else { const d = details(o, t); if (d.length) out.push({ kind: 'changed', what, id: k, label: label(t), details: d }); } }
    for (const [k, t] of m) if (!n.has(k)) out.push({ kind: 'removed', what, id: k, label: label(t), details: [] });
  };
  const nm = new Map([...A.stations, ...B.stations].map((s) => [s.id, s.names.en ?? s.names.local])), ln = new Map([...A.lines, ...B.lines].map((l) => [l.id, l.ref])), st = (i: string) => nm.get(i) ?? i;
  const top = fields(A as never, B as never, ['lines', 'stations', 'services', 'segments', 'transfers', 'coverage', 'schemaVersion']);
  if (top.length) out.push({ kind: 'changed', what: 'network', id: B.id, label: 'Network details', details: top });
  list('line', A.lines, B.lines, (l) => l.id, (l) => `Line ${l.ref}`, (p, q) => fields(p as never, q as never));
  list('station', A.stations, B.stations, (s) => s.id, (s) => st(s.id), (p, q) => fields(p as never, q as never));
  list('service', A.services, B.services, (s) => s.id, (s) => `Line ${ln.get(s.lineId)}: ${st(s.stations[0])} to ${st(s.stations.at(-1)!)}`, (p, q) => {
    const d = fields(p as never, q as never, ['stations']), i = new Set(p.stations), j = new Set(q.stations), plus = q.stations.filter((x) => !i.has(x)), minus = p.stations.filter((x) => !j.has(x));
    if (plus.length) d.push(`now calls at ${plus.map(st).join(', ')}`); if (minus.length) d.push(`no longer calls at ${minus.map(st).join(', ')}`);
    if (!plus.length && !minus.length && p.stations.join() !== q.stations.join()) d.push('order of stops edited'); return d;
  });
  const tk = (t: { from: string; to: string }) => (t.from < t.to ? `${t.from}|${t.to}` : `${t.to}|${t.from}`);
  list('transfer', A.transfers, B.transfers, tk, (t) => `Transfer ${st(t.from)} to ${st(t.to)}`, (p, q) => fields(p as never, q as never, ['from', 'to']));
  list('time', A.segments, B.segments, (s) => `${s.lineId}|${s.from}|${s.to}`, (s) => `Running time ${st(s.from)} to ${st(s.to)}, line ${ln.get(s.lineId)}`, (p, q) => fields(p as never, q as never));
  const pa = new Map(a.layout.nodes.map((n) => [n.id, n])), moved = b.layout.nodes.filter((n) => { const p = pa.get(n.id); return p && (Math.abs(p.x - n.x) > 0.5 || Math.abs(p.y - n.y) > 0.5); }).length, bent = JSON.stringify(a.layout.edges) !== JSON.stringify(b.layout.edges), lab = JSON.stringify(a.layout.labels) !== JSON.stringify(b.layout.labels);
  if (moved || bent || lab) out.push({ kind: 'changed', what: 'diagram', id: 'layout', label: 'Diagram', details: [moved && `${moved} symbol(s) moved`, bent && 'track drawing edited', lab && 'name positions edited'].filter(Boolean) as string[] });
  return out;
}
