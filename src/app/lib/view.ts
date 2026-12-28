/** What the map shows: modes, operator, night and heritage lines, and which stations stand out. Kept in the address. */
import { useMemo } from 'react';
import type { Mode, NetworkDoc } from '@core/schema.ts';
import { localTime } from '@core/timetable.ts';
import type { StartTime } from '@core/routing.ts';

export const MODES: Mode[] = ['metro', 'light_rail', 'tram', 'commuter', 'monorail', 'people_mover'];
export type StopKind = 'all' | 'hubs' | 'ends' | 'stepfree';
export interface MapView { modes: Mode[] | null; operator: string | null; night: boolean; heritage: boolean; stops: StopKind; off: string[] }
export function readView(p: URLSearchParams): MapView {
  const m = (p.get('show') ?? '').split('.').filter((x): x is Mode => (MODES as string[]).includes(x)), s = p.get('stops') as StopKind;
  return { modes: m.length ? m : null, operator: p.get('operator'), night: p.get('night') === '1', heritage: p.get('heritage') === '1', stops: ['hubs', 'ends', 'stepfree'].includes(s) ? s : 'all', off: (p.get('off') ?? '').split('~').filter(Boolean) };
}
/** Lines left off the map. The chosen line and the lines of the chosen journey always stay. */
export function hiddenLines(net: NetworkDoc, v: MapView, keep: string[]): ReadonlySet<string> {
  const out = new Set<string>(), must = new Set(keep), regular = net.lines.some((l) => l.status !== 'closed' && !l.night && !l.heritage);
  for (const l of net.lines) {
    const quiet = regular && ((l.night && !v.night) || (l.heritage && !v.heritage));
    if (!must.has(l.id) && (l.status === 'closed' || quiet || (v.modes && !v.modes.includes(l.mode)) || (v.operator && l.operatorId !== v.operator) || v.off.includes(l.id))) out.add(l.id);
  }
  return out.size < net.lines.length ? out : new Set<string>();
}
export function useHidden(net: NetworkDoc | null, v: MapView, keep: string[]): ReadonlySet<string> {
  const k = keep.join('|'), key = JSON.stringify(v);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (net ? hiddenLines(net, v, k.split('|')) : new Set<string>()), [net, key, k]);
}
/** "2026-05-04T08:30" in the city's own time, or now. */
export function startTime(net: NetworkDoc, at: string | null): StartTime & { date: string; now: boolean } {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/.exec(at ?? '');
  if (m) return { dow: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay(), sec: (+m[4] * 60 + +m[5]) * 60, date: `${m[1]}-${m[2]}-${m[3]}`, now: false };
  const t = localTime(net.timezone); return { dow: t.dow, sec: t.min * 60, date: t.date, now: true };
}
