/**
 * Journey planner.
 *
 * Graph: one "on board" node per call of each directed service, plus one "alighted" node per (station, line) and one
 * "arrived on foot" node per station. Because riders are attached to a service and not just to a line, branches,
 * short workings, one-way loops and express patterns behave correctly: a train only goes where its service goes.
 *
 * With a departure time the search follows published departures: boarding a service waits for its next real departure.
 * Services without a timetable wait half the line's usual gap, and the result says which kind each ride is.
 * See docs/ROUTING.md.
 */
import { estimateHeadway, estimateRunSec } from './estimate.ts';
import { haversine } from './geo.ts';
import type { Mode, NetworkDoc, Service, Station, Transfer } from './schema.ts';
import { departuresAround } from './timetable.ts';

/** Day of week (0 is Sunday) and seconds after local midnight. */
export interface StartTime { date?: string; dow: number; sec: number }
export interface PlanOptions { stepFree?: boolean; excludeModes?: Mode[]; maxResults?: number; /** Leave no earlier than this. Without it, waits are averages. */ at?: StartTime; /** Also use heritage lines. */ heritage?: boolean }
export interface RideLeg {
  kind: 'ride'; lineId: string; from: string; to: string; stations: string[]; seconds: number; waitSec: number;
  estimated: boolean; towards: string[]; loop?: 'clockwise' | 'anticlockwise'; serviceIds: string[];
  /** Platform or stop position at the start, when the source names it. */
  platform?: string;
  /** Seconds after midnight of the first day. Set when the search had a start time. */
  departs?: number; arrives?: number;
  /** True when `departs` is a published departure and not an average wait. */
  scheduled?: boolean;
  /** The next departures of the same ride, after `departs`. */
  next?: number[];
}
export interface WalkLeg { kind: 'walk'; from: string; to: string; seconds: number; meters?: number; street: boolean; estimated: boolean; inferred: boolean }
/** A change of line inside one station has equal `from` and `to`. */
export type Leg = RideLeg | WalkLeg;
export type JourneyTag = 'fastest' | 'fewest-changes' | 'least-walking';
export interface Journey {
  legs: Leg[]; seconds: number; changes: number; stops: number; walkSec: number; tags: JourneyTag[];
  /** True when any part of the total is an estimate. Waiting time always is, so this is almost always true. */
  estimated: boolean; ridePublished: boolean;
  /** Clock times in seconds after midnight of the first day, when the search had a start time. */
  departs?: number; arrives?: number;
  /** Every ride follows a published departure. */
  scheduled: boolean;
  accessUnknown: string[]; accessBarriers: string[];
}
export type PlanError = 'same-station' | 'unknown-station' | 'not-open' | 'no-service' | 'disconnected' | 'not-step-free';
export interface PlanResult { journeys: Journey[]; error?: PlanError; stations?: string[] }

interface Edge { to: number; sec: number; change: number; walk: number; info?: { board?: string; wait?: number; sched?: boolean; walk?: Transfer | 'inside'; at?: string } }
interface Run { service: Service; calls: string[]; sec: number[]; est: boolean[]; /** Seconds from the first departure to each call. */ off: number[]; plat: string[] }
/** Half the longest gap a rider is assumed to wait when no timetable is known. */
const MAX_WAIT = 900;

export class Router {
  readonly net: NetworkDoc;
  readonly stations: Map<string, Station>;
  private runs: Run[] = [];
  private lineOf = new Map<string, NetworkDoc['lines'][0]>();
  private atStation = new Map<string, { run: number; i: number }[]>();
  private walks = new Map<string, { to: string; t: Transfer }[]>();
  private groups = new Map<string, string[]>();
  /** Lines with at least one published timetable. Their other services are only used when nothing else connects. */
  private timed = new Set<string>();
  private deps = new Map<number, number[]>(); private depDay = '';
  constructor(net: NetworkDoc) {
    this.net = net;
    this.stations = new Map(net.stations.map((s) => [s.id, s]));
    this.lineOf = new Map(net.lines.map((l) => [l.id, l]));
    for (const s of net.stations) if (s.group && s.status === 'open') { const g = this.groups.get(s.group); if (g) g.push(s.id); else this.groups.set(s.group, [s.id]); }
    for (const s of net.services) if (s.timetable) this.timed.add(s.lineId);
    const seg = new Map(net.segments.map((s) => [`${s.lineId}|${s.from}|${s.to}`, s]));
    for (const service of net.services) {
      const line = this.lineOf.get(service.lineId);
      if (!line || line.status !== 'open' || service.status !== 'open') continue;
      const calls: string[] = [], sec: number[] = [], est: boolean[] = [], off: number[] = [], plat: string[] = [];
      const pace = service.timetable?.pace ?? 1; let acc = 0, total = 0, e = false, prev: string | null = null;
      for (const [k, id] of service.stations.entries()) {
        const st = this.stations.get(id);
        if (!st) continue;
        if (prev) {
          const s = seg.get(`${line.id}|${prev}|${id}`) ?? seg.get(`${line.id}|${id}|${prev}`);
          const run = s ? Math.round(s.seconds * pace) : estimateRunSec(haversine(this.stations.get(prev)!.coord, st.coord), line.mode);
          acc += run; total += run;
          e ||= !s || s.basis === 'estimated';
        }
        prev = id;
        // Trains run through unopened and closed stations without stopping.
        if (st.status !== 'open') continue;
        if (calls.length) { sec.push(acc); est.push(e); }
        acc = 0; e = false; calls.push(id); off.push(total); plat.push(service.platforms?.[k] ?? '');
      }
      if (calls.length < 2) continue;
      // A continuous untimed loop has no passenger terminus at its storage seam.
      // Board only on lap one. Never repeat a published departure.
      const circular = line.loop && !service.timetable && calls[0] === calls.at(-1) && new Set(calls).size === calls.length - 1;
      const boarding = circular ? calls.slice(0,-1) : calls;
      if (circular) {
        calls.push(...calls.slice(1)); plat.push(...plat.slice(1));
        sec.push(...sec); est.push(...est); off.push(...off.slice(1).map(t => total + t));
      }
      const run = this.runs.push({ service, calls, sec, est, off, plat }) - 1;
      boarding.forEach((id, i) => { const l = this.atStation.get(id); if (l) l.push({ run, i }); else this.atStation.set(id, [{ run, i }]); });
    }
    for (const t of net.transfers) {
      if (this.stations.get(t.from)?.status !== 'open' || this.stations.get(t.to)?.status !== 'open') continue;
      for (const [a, b] of [[t.from, t.to], [t.to, t.from]]) { const l = this.walks.get(a); if (l) l.push({ to: b, t }); else this.walks.set(a, [{ to: b, t }]); }
    }
  }
  linesAt(id: string): string[] { return [...new Set((this.atStation.get(id) ?? []).map((x) => this.runs[x.run].service.lineId))]; }
  waitSec(lineId: string): number { const l = this.lineOf.get(lineId)!; return Math.min(MAX_WAIT, Math.round((l.headwaySec ?? estimateHeadway(l.mode)) / 2)); }
  /** Stations a rider would call the same place, the given one first. */
  place(id: string): string[] { const g = this.stations.get(id)?.group; return [id, ...(g ? this.groups.get(g) ?? [] : []).filter((x) => x !== id)]; }
  /** Departures of a run from its first stop around the chosen day, in seconds after midnight. */
  private departures(run: number, at: StartTime): number[] {
    const day = at.date ?? String(at.dow);
    if (day !== this.depDay) { this.deps.clear(); this.depDay = day; }
    let d = this.deps.get(run); if (!d) { const t = this.runs[run].service.timetable; d = t ? departuresAround(t, at.dow, at.date, Math.ceil((this.runs[run].off.at(-1) ?? 0) / 60)).map((m) => m * 60) : []; this.deps.set(run, d); }
    return d;
  }
  private nextAt(run: number, i: number, sec: number, at: StartTime): number | null {
    const d = this.departures(run, at), want = sec - this.runs[run].off[i]; let lo = 0, hi = d.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (d[m] < want) lo = m + 1; else hi = m; }
    return lo < d.length ? d[lo] + this.runs[run].off[i] : null;
  }
  /** Upcoming departures from a station by line and direction, for the station page. */
  board(id: string, at: StartTime, limit = 3): { lineId: string; to: string; times: number[]; platform: string }[] {
    const out = new Map<string, { lineId: string; to: string; times: number[]; platform: string }>();
    for (const { run, i } of this.atStation.get(id) ?? []) {
      const r = this.runs[run]; if (!r.service.timetable || i === r.calls.length - 1) continue;
      const to = r.calls.at(-1)!, k = `${r.service.lineId}|${to}`, e = out.get(k) ?? { lineId: r.service.lineId, to, times: [], platform: r.plat[i] };
      let t = this.nextAt(run, i, at.sec, at); for (let n = 0; t !== null && n < limit; n++) { e.times.push(t); t = this.nextAt(run, i, t + 1, at); }
      out.set(k, e);
    }
    return [...out.values()].map((e) => ({ ...e, times: [...new Set(e.times)].sort((a, b) => a - b).slice(0, limit) })).filter((e) => e.times.length).sort((a, b) => a.times[0] - b.times[0]);
  }

  plan(from: string, to: string, opt: PlanOptions = {}): PlanResult {
    const A = this.stations.get(from), B = this.stations.get(to);
    if (from === to || (A?.group && A.group === B?.group)) return { journeys: [], error: 'same-station' };
    if (!A || !B) return { journeys: [], error: 'unknown-station', stations: [!A && from, !B && to].filter(Boolean) as string[] };
    const shut = [A, B].filter((s) => s.status !== 'open');
    if (shut.length) return { journeys: [], error: 'not-open', stations: shut.map((s) => s.id) };
    const dead = [A, B].filter((s) => this.place(s.id).every((x) => !this.atStation.has(x) && !this.walks.has(x)));
    if (dead.length) return { journeys: [], error: 'no-service', stations: dead.map((s) => s.id) };
    if (opt.stepFree) {
      const no = [A, B].filter((s) => this.place(s.id).every((x) => this.stations.get(x)!.wheelchair === 'no'));
      if (no.length) return { journeys: [], error: 'not-step-free', stations: no.map((s) => s.id) };
    }
    // Follow timetables strictly first, and use services without one only when that leaves the trip unconnected.
    const strict = this.attempt(from, to, opt, false);
    return strict.journeys.length ? strict : this.attempt(from, to, opt, true);
  }
  private attempt(from: string, to: string, opt: PlanOptions, loose: boolean): PlanResult {
    const found = new Map<string, Journey>();
    const run = (perChange: number, ban?: string) => {
      const j = this.search(from, to, perChange, opt, loose, ban);
      if (!j) return null;
      const key = j.legs.map((l) => (l.kind === 'ride' ? `${l.lineId}:${l.from}:${l.to}` : `w${l.to}`)).join('/');
      if (!found.has(key)) found.set(key, j);
      return found.get(key)!;
    };
    const fast = run(1);
    if (!fast) return { journeys: [], error: opt.stepFree && this.search(from, to, 1, { ...opt, stepFree: false }, loose) ? 'not-step-free' : 'disconnected' };
    run(240); run(7200);
    for (const l of new Set(fast.legs.flatMap((l) => (l.kind === 'ride' ? [l.lineId] : [])))) run(120, l);
    const key = (j: Journey) => j.arrives ?? j.seconds;
    let list = [...found.values()].sort((a, b) => key(a) - key(b) || a.changes - b.changes || a.seconds - b.seconds);
    const best = list[0], few = Math.min(...list.map((j) => j.changes));
    // Keep an alternative only when it is competitive, or when it saves a change.
    list = list.filter((j) => j === best || (j.seconds <= best.seconds * 1.45 + 240 && key(j) <= key(best) + best.seconds * 0.45 + 900) || (j.changes === few && j.changes < best.changes && j.seconds <= best.seconds * 2.2 + 600));
    list = list.filter((j, i) => !list.slice(0, i).some((k) => key(k) <= key(j) && k.changes <= j.changes && k.legs.length <= j.legs.length && sameLines(k, j)));
    list = list.slice(0, opt.maxResults ?? 4);
    list[0].tags.push('fastest');
    const fewest = Math.min(...list.map((j) => j.changes));
    list.find((j) => j.changes === fewest)!.tags.push('fewest-changes');
    if (list.length > 1) { const w = Math.min(...list.map((j) => j.walkSec)); const lw = list.filter((j) => j.walkSec === w); if (lw.length === 1 && !lw[0].tags.length) lw[0].tags.push('least-walking'); }
    return { journeys: list };
  }

  private search(from: string, to: string, perChange: number, opt: PlanOptions, loose: boolean, ban?: string): Journey | null {
    // Node keys are interned lazily: b|run|i on board, a|station|line alighted, w|station on foot.
    const ids = new Map<string, number>(), keys: string[] = [];
    const node = (k: string) => { let n = ids.get(k); if (n === undefined) { n = keys.push(k) - 1; ids.set(k, n); } return n; };
    const cost: number[] = [], prev: number[] = [], via: Edge[] = [], done: boolean[] = [], clock: number[] = [];
    const heap = new Heap();
    const origin = new Set(this.place(from)), target = new Set(this.place(to)), starts = new Set<number>(), t0 = opt.at?.sec ?? 0;
    for (const o of origin) { const n = node(`w|${o}`); cost[n] = 0; clock[n] = t0; starts.add(n); heap.push(0, n); }
    const night = opt.at ? t0 % 86400 < 5.5 * 3600 || t0 % 86400 > 22.5 * 3600 : false;
    const banned = new Set(opt.excludeModes ?? []);
    const blocked = (s: string) => !!opt.stepFree && this.stations.get(s)!.wheelchair === 'no';
    let goal = -1;
    const edges = (k: string, now: number): Edge[] => {
      const p = k.split('|'), out: Edge[] = [];
      if (p[0] === 'b') {
        const r = this.runs[+p[1]], i = +p[2];
        if (i + 1 < r.calls.length) out.push({ to: node(`b|${p[1]}|${i + 1}`), sec: r.sec[i], change: 0, walk: 0 });
        if (!blocked(r.calls[i])) out.push({ to: node(`a|${r.calls[i]}|${r.service.lineId}`), sec: 0, change: 0, walk: 0 });
        return out;
      }
      const st = p[1], line = p[0] === 'a' ? p[2] : null, s = this.stations.get(st)!;
      for (const { run, i } of this.atStation.get(st) ?? []) {
        const r = this.runs[run], l = r.service.lineId, lm = this.lineOf.get(l)!;
        if (i === r.calls.length - 1 || l === ban || banned.has(lm.mode) || (lm.heritage && !opt.heritage && !loose)) continue;
        const tt = !!r.service.timetable;
        if (!tt && ((opt.at && this.timed.has(l) && !loose) || (!loose && lm.night && !night))) continue;
        const inside = line === null ? 0 : line === l ? 20 : (s.interchangeSec ?? 150);
        let wait = this.waitSec(l);
        if (opt.at && tt) { const d = this.nextAt(run, i, now + inside, opt.at); if (d === null) continue; wait = d - now - inside; }
        out.push({ to: node(`b|${run}|${i}`), sec: inside + wait, change: line === null ? 0 : 1, walk: inside, info: { board: l, wait, sched: !!opt.at && tt, ...(line !== null && { walk: 'inside' as const }), at: st } });
      }
      for (const { to: t, t: tr } of this.walks.get(st) ?? []) {
        if (blocked(t) || (opt.stepFree && tr.wheelchair === 'no')) continue;
        out.push({ to: node(`w|${t}`), sec: tr.seconds, change: origin.has(st) || target.has(t) ? 0 : 1, walk: tr.seconds, info: { walk: tr } });
      }
      return out;
    };
    while (heap.size) {
      const u = heap.pop();
      if (done[u]) continue;
      done[u] = true;
      const k = keys[u];
      const at = k.split('|');
      if ((at[0] === 'a' || (at[0] === 'w' && !starts.has(u))) && target.has(at[1])) { goal = u; break; }
      for (const e of edges(k, clock[u])) {
        const c = cost[u] + e.sec + e.change * perChange + e.walk * 0.1;
        if (cost[e.to] === undefined || c < cost[e.to] - 1e-9) { cost[e.to] = c; clock[e.to] = clock[u] + e.sec; prev[e.to] = u; via[e.to] = e; heap.push(c, e.to); }
      }
    }
    if (goal < 0) return null;
    const path: { key: string; e?: Edge }[] = [];
    for (let n = goal; n !== undefined; n = prev[n]) path.unshift({ key: keys[n], e: via[n] });
    return this.build(path, opt.at);
  }

  private build(path: { key: string; e?: Edge }[], at?: StartTime): Journey {
    const legs: Leg[] = [];
    let ride: RideLeg | null = null;
    for (const { key, e } of path) {
      const p = key.split('|');
      if (p[0] === 'b') {
        const r = this.runs[+p[1]], i = +p[2];
        if (e?.info?.board) {
          const st = r.calls[i];
          if (e.info.walk === 'inside') legs.push({ kind: 'walk', from: st, to: st, seconds: e.walk, street: false, estimated: this.stations.get(st)!.interchangeBasis !== 'published', inferred: false });
          ride = { kind: 'ride', lineId: r.service.lineId, from: st, to: st, stations: [st], seconds: 0, waitSec: e.info.wait ?? this.waitSec(r.service.lineId), estimated: false, towards: [], serviceIds: [r.service.id], ...(e.info.sched && { scheduled: true }), ...(r.plat[i] && { platform: r.plat[i] }) };
          legs.push(ride);
        } else if (ride) { ride.stations.push(r.calls[i]); ride.to = r.calls[i]; ride.seconds += r.sec[i - 1]; ride.estimated ||= r.est[i - 1]; }
      } else if (e?.info?.walk && e.info.walk !== 'inside') {
        const t = e.info.walk, to = p[1], from = t.from === to ? t.to : t.from;
        legs.push({ kind: 'walk', from, to, seconds: t.seconds, meters: t.meters, street: t.kind === 'street', estimated: t.basis === 'estimated', inferred: t.evidence === 'inferred' });
      }
    }
    for (const l of legs) if (l.kind === 'ride') this.direct(l);
    if (at) {
      let t = at.sec;
      for (const l of legs) { if (l.kind === 'ride') { l.departs = t + l.waitSec; l.arrives = l.departs + l.seconds; t = l.arrives; if (l.scheduled) l.next = this.following(l, at); } else t += l.seconds; }
    }
    const rides = legs.filter((l): l is RideLeg => l.kind === 'ride'), walks = legs.filter((l): l is WalkLeg => l.kind === 'walk');
    // The clock starts when the rider has to leave, not while they are still at home waiting for a scheduled train.
    const idle = at && rides[0]?.scheduled ? rides[0].waitSec : 0, sum = rides.reduce((s, l) => s + l.seconds + l.waitSec, 0) + walks.reduce((s, l) => s + l.seconds, 0);
    if (idle) rides[0].waitSec = 0;
    const touched = [...new Set([...rides.flatMap((r) => [r.from, r.to])])];
    return {
      legs, tags: [], seconds: sum - idle, ...(at && { departs: at.sec + idle, arrives: at.sec + sum }), scheduled: rides.length > 0 && rides.every((r) => !!r.scheduled),
      changes: Math.max(0, rides.length - 1), stops: rides.reduce((s, l) => s + l.stations.length - 1, 0), walkSec: walks.reduce((s, l) => s + l.seconds, 0),
      estimated: true, ridePublished: rides.length > 0 && rides.every((r) => !r.estimated),
      accessUnknown: touched.filter((s) => this.stations.get(s)!.wheelchair === 'unknown'), accessBarriers: touched.filter((s) => this.stations.get(s)!.wheelchair === 'no'),
    };
  }

  private following(l: RideLeg, at: StartTime): number[] {
    const out = new Set<number>();
    this.runs.forEach((r, k) => { if (!l.serviceIds.includes(r.service.id) || !r.service.timetable) return; const i = r.calls.indexOf(l.from); let t = this.nextAt(k, i, l.departs! + 1, at); for (let n = 0; t !== null && n < 3; n++) { out.add(t); t = this.nextAt(k, i, t + 1, at); } });
    return [...out].sort((a, b) => a - b).slice(0, 3);
  }
  /** Every service of the line that makes this exact trip is a train the rider can take. */
  private direct(l: RideLeg) {
    const want = l.stations.join('>'), towards = new Set<string>(), rare = new Set<string>(), services = new Set<string>();
    for (const r of this.runs) {
      if (r.service.lineId !== l.lineId) continue;
      const at = (r.calls.join('>') + '>').indexOf(want + '>');
      if (at < 0 || (at > 0 && !(r.calls.join('>')[at - 1] === '>'))) continue;
      services.add(r.service.id);
      const end = r.calls.at(-1)!;
      if (r.calls[0] === end) l.loop = this.spin(r.calls); else (r.service.minor ? rare : towards).add(end);
    }
    l.serviceIds = [...services]; l.towards = [...(towards.size ? towards : rare)];
  }
  private spin(calls: string[]): 'clockwise' | 'anticlockwise' {
    let a = 0;
    for (let i = 1; i < calls.length; i++) { const p = this.stations.get(calls[i - 1])!.coord, q = this.stations.get(calls[i])!.coord; a += p[0] * q[1] - q[0] * p[1]; }
    return a < 0 ? 'clockwise' : 'anticlockwise';
  }
  /** Stations that can be reached from `from`; used by the validator and the editor. */
  reachable(from: string): Set<string> {
    const seen = new Set([from]), q = [from];
    while (q.length) {
      const s = q.pop()!;
      const go = (t: string) => { if (!seen.has(t)) { seen.add(t); q.push(t); } };
      for (const { run, i } of this.atStation.get(s) ?? []) for (const t of this.runs[run].calls.slice(i + 1)) go(t);
      for (const w of this.walks.get(s) ?? []) go(w.to);
    }
    return seen;
  }
}
const sameLines = (a: Journey, b: Journey) => { const f = (j: Journey) => j.legs.filter((l) => l.kind === 'ride').map((l) => (l as RideLeg).lineId).join('>'); return f(a) === f(b); };

class Heap {
  private a: [number, number][] = [];
  get size() { return this.a.length; }
  push(k: number, v: number) {
    const a = this.a; let i = a.push([k, v]) - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop(): number {
    const a = this.a, top = a[0], last = a.pop()!;
    if (a.length) {
      a[0] = last; let i = 0;
      for (;;) { let m = i; const l = 2 * i + 1, r = l + 1; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; }
    }
    return top[1];
  }
}
