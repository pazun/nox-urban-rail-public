import { useState } from 'react';
import { onCanvas } from '@core/palette.ts';
import type { Journey, Leg, PlanResult, RideLeg } from '@core/routing.ts';
import type { NetworkDoc } from '@core/schema.ts';
import { pickName } from '@core/text.ts';
import { clock } from '@core/timetable.ts';
import { distance, duration, lineName, mins, plural } from '../lib/format.ts';
import { useDark } from '../lib/prefs.ts';
import { Icon, LineBadge } from './bits.tsx';

/** Clock time of a moment in the trip. A tilde marks times that no timetable backs. */
const hm = (sec: number, sure = true) => (sure ? '' : '~') + clock(Math.floor(sec / 60));
const TAG = { fastest: 'Fastest', 'fewest-changes': 'Fewest changes', 'least-walking': 'Least walking' };
export const changesText = (n: number) => (n === 0 ? 'No changes' : plural(n, 'change'));
export function JourneyOptions({ net, journeys, index, onPick }: { net: NetworkDoc; journeys: Journey[]; index: number; onPick(i: number): void }) {
  const line = new Map(net.lines.map((l) => [l.id, l]));
  return (
    <div className="options" role="radiogroup" aria-label="Routes">{journeys.map((j, i) => (
      <button key={i} type="button" role="radio" aria-checked={i === index} className="option" onClick={() => onPick(i)}>
        <span className="option-time">{duration(j.seconds)}</span>
        <span className="option-lines">{j.legs.filter((l): l is RideLeg => l.kind === 'ride').map((l, k) => <LineBadge key={k} line={line.get(l.lineId)!} />)}</span>
        <span className="option-meta">{j.departs !== undefined && <b className="option-clock">{hm(j.departs, j.scheduled)} to {hm(j.arrives!, j.scheduled)}</b>}{changesText(j.changes)}, {plural(j.stops, 'stop')}{j.walkSec >= 60 ? `, ${mins(j.walkSec)} min on foot` : ''}</span>
        {journeys.length > 1 && j.tags.length > 0 && <span className="option-tag">{j.tags.map((t) => TAG[t]).join(', ').replace(/, (\w)/g, (_, c: string) => `, ${c.toLowerCase()}`)}</span>}
      </button>))}
    </div>
  );
}
export function Itinerary({ net, journey, lang, onStation }: { net: NetworkDoc; journey: Journey; lang: string; onStation(id: string): void }) {
  const st = new Map(net.stations.map((s) => [s.id, s])), lines = new Map(net.lines.map((l) => [l.id, l])), nm = (id: string) => pickName(st.get(id)!.names, lang), list = (a: string[]) => a.map(nm).join(', ');
  let t = 0; const at: number[] = [];
  for (const l of journey.legs) { at.push(t); t += l.seconds + (l.kind === 'ride' ? l.waitSec : 0); }
  const feeds = net.sources.filter((s) => s.id.startsWith('gtfs')), needCheck = journey.accessBarriers.length > 0 || journey.accessUnknown.length > 0;
  return (
    <div className="itin-wrap">
      <ol className="itin">{journey.legs.map((l, i) => <LegRow key={i} net={net} leg={l} next={journey.legs[i + 1]} t0={journey.departs} at={at[i]} end={at[i] + l.seconds + (l.kind === 'ride' ? l.waitSec : 0)} lang={lang} nm={nm} onStation={onStation} />)}
        <li className="itin-end"><span className="itin-t">{journey.arrives !== undefined ? hm(journey.arrives, journey.scheduled) : `${mins(t)} min`}</span><span className="itin-strip end" /><span className="itin-c"><button className="link strong" onClick={() => onStation(journey.legs.at(-1)!.to)}>{nm(journey.legs.at(-1)!.to)}</button></span></li>
      </ol>
      <div className="notes">
        {journey.legs.some((l) => l.kind === 'ride' && lines.get(l.lineId)?.heritage) && <p><strong>This route uses a heritage or seasonal line.</strong> Check with the operator that it runs on your day.</p>}
        <p><strong>{journey.scheduled ? 'Departures come from the published timetable.' : journey.ridePublished ? 'Running times come from the timetable, waiting times are estimates.' : 'Times are estimates.'}</strong> {journey.scheduled || journey.ridePublished ? `Source: ${feeds.map((f) => f.title.replace(': GTFS timetable', '')).join(', ')}.` : 'At least one part of this trip has no published times. Running time is worked out from track length, and waiting is half the usual gap between trains.'} {journey.scheduled ? 'Delays, disruptions and holiday timetables are not included.' : 'A time with ~ is an estimate. Check first and last trains with the operator.'}</p>
        {needCheck && <p>{journey.accessBarriers.length > 0 && <><strong>No step-free access:</strong> {list(journey.accessBarriers)}. </>}{journey.accessUnknown.length > 0 && <><strong>Step-free access not known:</strong> {list(journey.accessUnknown)}.</>}</p>}
        {!needCheck && <p><strong>Step-free access</strong> is mapped at every station where you board, change or get off.</p>}
      </div>
    </div>
  );
}
function LegRow({ net, leg, next, t0, at, end, lang, nm, onStation }: { net: NetworkDoc; leg: Leg; next?: Leg; t0?: number; at: number; end: number; lang: string; nm(id: string): string; onStation(id: string): void }) {
  const [open, set] = useState(false), dark = useDark(), t = t0 !== undefined ? hm(leg.kind === 'ride' && leg.departs !== undefined ? leg.departs : t0 + at, leg.kind === 'ride' && leg.scheduled) : `${at ? mins(at) : 0} min`;
  if (leg.kind === 'walk') {
    const same = leg.from === leg.to;
    return <li className="itin-walk"><span className="itin-t">{t0 === undefined ? t : ''}</span><span className="itin-strip walk"><Icon name="walk" /></span><span className="itin-c"><span>{same ? 'Change here' : <>Walk to <button className="link" onClick={() => onStation(leg.to)}>{nm(leg.to)}</button></>}</span><small>About {duration(leg.seconds)}{!same && leg.meters ? `, ${distance(leg.meters)}` : ''}{leg.street ? ', at street level: you may need a new ticket' : ''}{leg.inferred ? '. Nox Urban Rail suggests this link because the stations are close; check signs on site' : ''}</small></span></li>;
  }
  const line = net.lines.find((l) => l.id === leg.lineId)!, mids = leg.stations.slice(1, -1), color = onCanvas(line.color, dark);
  const cars = line.mode === 'tram' ? 'Trams' : 'Trains', dir = leg.loop ? `${cars} running ${leg.loop}` : leg.towards.length ? `${cars} towards ${leg.towards.slice(0, 3).map(nm).join(' or ')}` : `All ${cars.toLowerCase()}`;
  return (
    <li className="itin-ride" style={{ '--c': color } as React.CSSProperties}>
      <span className="itin-t">{t}</span><span className="itin-strip" />
      <span className="itin-c">
        <button className="link strong" onClick={() => onStation(leg.from)}>{nm(leg.from)}</button>
        <span className="itin-line"><LineBadge line={line} />{line.ref.length <= 4 && lineName(line, lang) !== `Line ${line.ref}` && <span>{lineName(line, lang)}</span>}</span>
        <span>{dir}</span>{leg.platform && <span className="platform">Platform {leg.platform}</span>}
        <small>{leg.scheduled ? `Timetabled departure${leg.next?.length ? `. Then ${leg.next.slice(0, 3).map((x) => hm(x)).join(', ')}` : ''}` : `Wait about ${duration(leg.waitSec)}`}</small>
        {mids.length ? <button type="button" className="more" aria-expanded={open} onClick={() => set(!open)}><Icon name="down" />Ride {plural(leg.stations.length - 1, 'stop')}, {leg.estimated ? 'about ' : ''}{duration(leg.seconds)}</button> : <span className="ride-one">Ride 1 stop, {leg.estimated ? 'about ' : ''}{duration(leg.seconds)}</span>}
        {open && <ul className="mids">{mids.map((m) => <li key={m}><button className="link" onClick={() => onStation(m)}>{nm(m)}</button></li>)}</ul>}
        {next && <span className="alight"><button className="link strong" onClick={() => onStation(leg.to)}>{nm(leg.to)}</button><small className="itin-at">{leg.arrives !== undefined ? hm(leg.arrives, leg.scheduled) : `${mins(end)} min`}</small></span>}
      </span>
    </li>
  );
}
export function PlanProblem({ net, plan, lang, stepFree, onRelax }: { net: NetworkDoc; plan: PlanResult; lang: string; stepFree: boolean; onRelax(): void }) {
  const nm = (plan.stations ?? []).map((i) => net.stations.find((s) => s.id === i)).map((s) => (s ? pickName(s.names, lang) : 'That station')).join(' and ');
  const T: Record<string, [string, string]> = {
    'same-station': ['You are already there', 'Choose two different stations.'],
    'unknown-station': ['This link points to a station that is no longer in the network', 'Pick the station again.'],
    'not-open': [`${nm} is not open yet`, 'Journeys only use stations in service. Choose a station nearby.'],
    'no-service': [`No trains call at ${nm}`, 'The dataset lists the station but no service stopping there.'],
    disconnected: ['These stations are not connected by this network', 'The lines do not meet, and no walking transfer is recorded between them. Another form of transport is needed.'],
    'not-step-free': [nm ? `${nm} has no step-free access` : 'No step-free route found', 'Every route passes a station marked as not step-free.'],
  };
  const [title, text] = T[plan.error!];
  return <div className="problem" role="status"><h2>{title}</h2><p>{text}</p>{plan.error === 'not-step-free' && stepFree && <button className="btn" onClick={onRelax}>Show all routes</button>}</div>;
}
