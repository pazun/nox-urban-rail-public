/**
 * Compact file form. Running times are one short record per hop, so writing them as objects would be most of a file.
 * On disk and over the network they are one string per line: "from,to,seconds,meters,code" joined by ";", with stations given
 * by their position in the station list and code pointing into the small table of basis and source pairs.
 * The stops of a service are positions too: "12,13,14", or "@3:4:9" for calls 4 to 8 of the fourth service in the file.
 */
import type { Bundle, NetworkDoc, Segment, Service } from './schema.ts';

export interface PackedSegments { codes: [Segment['basis'], string?][]; lines: Record<string, string> }
export type PackedNetwork = Omit<NetworkDoc, 'segments' | 'services'> & { segments: PackedSegments; services: (Omit<Service, 'stations'> & { stations: string | string[] })[] };
export interface PackedBundle { network: PackedNetwork; geometry: Bundle['geometry']; layout: Bundle['layout'] }

export function packNetwork(n: NetworkDoc): PackedNetwork {
  const ix = new Map(n.stations.map((s, i) => [s.id, i])), codes: PackedSegments['codes'] = [], codeOf = new Map<string, number>(), lines: Record<string, string[]> = {};
  for (const s of n.segments) {
    const a = ix.get(s.from), b = ix.get(s.to); if (a === undefined || b === undefined) continue;
    const k = `${s.basis}|${s.source ?? ''}`; let c = codeOf.get(k);
    if (c === undefined) { c = codes.push(s.source ? [s.basis, s.source] : [s.basis]) - 1; codeOf.set(k, c); }
    (lines[s.lineId] ??= []).push(`${a},${b},${s.seconds},${s.meters ?? ''},${c}`);
  }
  const full: { text: string; i: number }[] = [], services = n.services.map((s, i) => {
    if (s.stations.some((x) => !ix.has(x))) return s; const text = `,${s.stations.map((x) => ix.get(x)).join(',')},`;
    for (const f of full) { const k = f.text.indexOf(text); if (k < 0) continue; const from = f.text.slice(0, k + 1).split(',').length - 2; return { ...s, stations: `@${f.i}:${from}:${from + s.stations.length}` }; }
    full.push({ text, i }); return { ...s, stations: text.slice(1, -1) };
  });
  return { ...n, services, segments: { codes, lines: Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, v.join(';')])) } };
}
/** Accepts both forms, so plain JSON written by other tools can be read too. */
export function unpackNetwork(raw: PackedNetwork | NetworkDoc): NetworkDoc {
  const lists: string[][] = [], n = { ...raw, services: (raw.services ?? []).map((s, i) => {
    const v = s.stations as string | string[]; if (typeof v !== 'string') { lists[i] = v; return s; }
    const r = /^@(\d+):(\d+):(\d+)$/.exec(v); lists[i] = r ? (lists[+r[1]] ?? []).slice(+r[2], +r[3]) : v.split(',').map((x) => raw.stations[+x]?.id).filter(Boolean); return { ...s, stations: lists[i] };
  }) } as NetworkDoc | (Omit<PackedNetwork, 'services'> & { services: Service[] });
  if (Array.isArray(n.segments) || !n.segments) return { ...n, segments: n.segments ?? [] } as NetworkDoc;
  const { codes, lines } = n.segments, segments: Segment[] = [];
  for (const [lineId, v] of Object.entries(lines)) for (const r of v.split(';')) {
    const [a, b, sec, m, c] = r.split(','), [basis, source] = codes[+c], from = n.stations[+a], to = n.stations[+b];
    if (from && to) segments.push({ lineId, from: from.id, to: to.id, seconds: +sec, ...(m && { meters: +m }), basis, ...(source && { source }) });
  }
  return { ...n, segments } as NetworkDoc;
}
export const packBundle = (b: Bundle): PackedBundle => ({ ...b, network: packNetwork(b.network) });
export const unpackBundle = (b: PackedBundle | Bundle): Bundle => ({ ...b, network: unpackNetwork(b.network) }) as Bundle;
