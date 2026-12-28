import { Router, type Journey, type PlanResult, type RideLeg } from './routing.ts';
import type { NetworkDoc } from './schema.ts';

export interface Checked {
  id: string; city: string; from: string; to: string; day: 'wk' | 'sa' | 'su'; at: string; /** What the journey is there to test. */ tests: string;
  official?: { arrives: number; legs: { line: string; from: string; to: string; departs: number; arrives: number }[]; /** The operator's train behind each ride of the planner. */
    rides: ({ line: string; departs: number; arrives: number } | null)[]; publisher: string; date: string };
  /** Minutes the planner may be later than the timetable, with the reason, where the default does not fit. */
  allow?: number; why?: string;
  /** A difference that is understood and not repaired. It stays in the reports and does not count as agreement. */
  known?: string;
}
export const clockOf = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 3600 + m * 60; };
const hm = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
export const planFor = (net: NetworkDoc, j: Checked): PlanResult => new Router(net).plan(j.from, j.to, { at: { date: j.official?.date?.replace(/^(....)(..)(..)$/, '$1-$2-$3'), dow: { wk: 3, sa: 6, su: 0 }[j.day], sec: clockOf(j.at) } });
const lineText = (net: NetworkDoc, x: Journey) => x.legs.filter((l): l is RideLeg => l.kind === 'ride').map((l) => net.lines.find((y) => y.id === l.lineId)!.ref).join(' + ');
/** The rides of the plan that arrives first. */
export const ridesOf = (p: PlanResult): RideLeg[] => first(p)?.legs.filter((l): l is RideLeg => l.kind === 'ride') ?? [];
const first = (p: PlanResult) => p.journeys.filter((x) => x.arrives !== undefined).sort((a, b) => a.arrives! - b.arrives!)[0];
/**
 * A plan is right when every ride in it is a train of the operator's timetable, and when it arrives with the best connection
 * or at most ten minutes after it. The search in the timetable allows two minutes for any change; the planner allows more in large stations.
 */
export function compare(net: NetworkDoc, j: Checked, plan: PlanResult): { ok: boolean; text: string; minutes?: number } {
  const best = first(plan), o = j.official;
  if (!best) return { ok: false, text: `no journey (${plan.error ?? 'no arrival time'})` };
  if (!o) return { ok: false, text: `planner ${hm(best.arrives!)} by ${lineText(net, best)}, nothing official to compare with` };
  const m = (best.arrives! - o.arrives) / 60, rides = ridesOf(plan), real = rides.filter((l, i) => { const x = o.rides[i]; return x && Math.abs(x.departs - l.departs!) <= 150 && Math.abs(x.arrives - l.arrives!) <= 240; }).length;
  return { ok: real === rides.length && rides.length === o.rides.length && m <= (j.allow ?? 10), minutes: m, text: `planner ${hm(best.arrives!)} by ${lineText(net, best)}, timetable ${hm(o.arrives)} by ${o.legs.map((l) => l.line).join(' + ')} (${m >= 0 ? '+' : ''}${m.toFixed(0)} min), ${real} of ${rides.length} rides are trains of the timetable${best.scheduled ? '' : ', part of it estimated'}` };
}
