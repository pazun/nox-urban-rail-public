import { useMemo, useState } from 'react';
import * as O from '@core/editor/ops.ts';
import { estimateHeadway } from '@core/estimate.ts';
import type { Basis, Bundle, Line, LonLat, Mode, Service, Station, XY } from '@core/schema.ts';
import { byRef, distance, MODE } from '../app/lib/format.ts';
import { IconButton, LineBadge } from '../app/ui/bits.tsx';
import { stationLabel, useActions } from './actions.ts';
import { ACCESS, BASIS, Check, isDate, NamesField, number, Section, Select, StationPick, STATUS, Text } from './fields.tsx';
import { useEditor } from './store.ts';

const nm = (b: Bundle, id: string) => { const s = b.network.stations.find((x) => x.id === id); return s?.names.en ?? s?.names.local ?? id; };
const linesAt = (b: Bundle, id: string) => { const on = new Set(b.network.services.filter((s) => s.stations.includes(id)).map((s) => s.lineId)); return b.network.lines.filter((l) => on.has(l.id)).sort(byRef); };
const sources = (b: Bundle): [string, string][] => [['', 'No source given'], ...b.network.sources.map((s) => [s.id, s.title] as [string, string])];

export function Inspector({ bundle }: { bundle: Bundle }) {
  const sel = useEditor((s) => s.sel), l = bundle.layout;
  if (sel?.type === 'nodes') { const n = l.nodes.filter((x) => sel.ids.includes(x.id)); if (n.length === 1) { const id = sel.station && n[0].stations.includes(sel.station) ? sel.station : n[0].stations[0]; return <StationForm key={id} b={bundle} id={id} node={n[0].id} />; } if (n.length > 1) return <Several b={bundle} ids={n.map((x) => x.id)} />; }
  if (sel?.type === 'edge' && l.edges.some((e) => O.edgeId(e) === sel.id)) return <EdgeForm key={sel.id} b={bundle} id={sel.id} />;
  if (sel?.type === 'line' && bundle.network.lines.some((x) => x.id === sel.id)) return <LineForm key={sel.id} b={bundle} id={sel.id} />;
  if (sel?.type === 'transfer' && bundle.network.transfers.some((t) => (t.from === sel.a && t.to === sel.z) || (t.from === sel.z && t.to === sel.a))) return <TransferForm key={sel.a + sel.z} b={bundle} a={sel.a} z={sel.z} />;
  return <div className="ins-empty"><h2>Nothing selected</h2><p>Click a station, a piece of track or a line to edit it here.</p><dl className="keys"><dt>V, S, C</dt><dd>Select, add station, connect</dd><dt>Drag</dt><dd>Move a station, or the sheet</dd><dt>Shift and drag</dt><dd>Select several stations</dd><dt>Alt and drag</dt><dd>Move without snapping</dd><dt>Arrow keys</dt><dd>Nudge what is selected</dd><dt>Delete</dt><dd>Remove what is selected</dd><dt>⌘Z, ⇧⌘Z</dt><dd>Undo, redo</dd></dl></div>;
}

function StationForm({ b, id, node }: { b: Bundle; id: string; node: string }) {
  const { commit, select } = useEditor(), act = useActions(), s = b.network.stations.find((x) => x.id === id)!, n = b.layout.nodes.find((x) => x.id === node)!, up = (label: string, p: Partial<Station>) => commit(label, O.updateStation(b, id, p)), ls = linesAt(b, id), tr = b.network.transfers.filter((t) => t.from === id || t.to === id), pinned = b.layout.labels[node]?.pinned, mates = s.group ? b.network.stations.filter((x) => x.group === s.group && x.id !== id) : [];
  const coord = (i: 0 | 1) => (v: string) => { if (v === '') return; const c: LonLat = [...s.coord]; c[i] = +(+v).toFixed(6); up('set coordinates', { coord: c }); };
  return <div className="ins">
    <header><h2>{nm(b, id)}</h2><IconButton icon="close" label="Close" onClick={() => select(null)} /></header>
    <p className="ins-lines">{ls.length ? ls.map((l) => <button key={l.id} type="button" onClick={() => act.goTo({ type: 'line', id: l.id })} aria-label={`Open line ${l.ref}`}><LineBadge line={l} /></button>) : 'No line stops here yet. Use Connect to link it.'}</p>
    {n.stations.length > 1 && <div className="tabs-mini" role="group" aria-label="Stations in this interchange">{n.stations.map((x) => <button type="button" key={x} aria-pressed={x === id} onClick={() => select({ type: 'nodes', ids: [node], station: x })}>{nm(b, x)} <small>{linesAt(b, x).map((l) => l.ref).join(', ')}</small></button>)}</div>}
    <Section title="Names"><NamesField names={s.names} onChange={(names) => up('rename a station', { names })} /><Text label="Other names, for search" value={s.altNames.join(', ')} hint="Separate with commas." onCommit={(v) => up('edit other names', { altNames: v.split(',').map((x) => x.trim()).filter(Boolean) })} /></Section>
    <Section title="Service">
      <div className="two"><Select label="Status" value={s.status} options={STATUS} onChange={(v) => up('change status', { status: v as Station['status'] })} /><Text label="Opened" value={s.opened ?? ''} placeholder="2026-05-31" check={isDate} onCommit={(v) => up('set opening date', { opened: v || undefined })} /></div>
      <div className="two"><Text label="Station code" value={s.code ?? ''} onCommit={(v) => up('set code', { code: v || undefined })} /><Text label="Opening hours" value={s.openingHours ?? ''} placeholder="05:30-24:00" onCommit={(v) => up('set hours', { openingHours: v || undefined })} /></div>
      {ls.length > 1 && <div className="two"><Text label="Change time, minutes" value={s.interchangeSec ? String(+(s.interchangeSec / 60).toFixed(1)) : ''} check={number(0, 60)} placeholder="Estimated" onCommit={(v) => up('set change time', v === '' ? { interchangeSec: undefined, interchangeBasis: undefined } : { interchangeSec: Math.round(+v * 60), interchangeBasis: s.interchangeBasis === 'published' ? 'published' : 'manual' })} /><Select label="Based on" value={s.interchangeBasis ?? 'estimated'} options={BASIS} onChange={(v) => up('set basis', { interchangeBasis: v as Basis })} /></div>}
    </Section>
    <Section title="Access"><Select label="Step-free access" value={s.wheelchair} options={ACCESS} onChange={(v) => up('set access', { wheelchair: v as Station['wheelchair'] })} /><Select label="Source" value={s.accessibilitySource ?? ''} options={[...sources(b), ...(s.accessibilitySource && !b.network.sources.some((x) => x.id === s.accessibilitySource) ? [[s.accessibilitySource, s.accessibilitySource] as [string, string]] : [])]} onChange={(v) => up('cite a source', { accessibilitySource: v || undefined })} hint={s.wheelchair !== 'unknown' && !s.accessibilitySource ? 'Add a source, so riders and editors can check this.' : undefined} />{!!s.entrances.length && <small>{s.entrances.length} mapped entrances</small>}</Section>
    <Section title="Position">
      <div className="two"><Text label="Latitude" value={String(s.coord[1])} check={(v) => (v ? number(-90, 90)(v) : 'A number is needed.')} onCommit={coord(1)} /><Text label="Longitude" value={String(s.coord[0])} check={(v) => (v ? number(-180, 180)(v) : 'A number is needed.')} onCommit={coord(0)} /></div>
      {s.coordBasis && <p className="warn">This position is an estimate. Drag the station on the street map, or type its coordinates. <button type="button" className="link" onClick={() => up('confirm position', { coordBasis: undefined })}>It is correct</button></p>}
      <Check label="Keep this symbol in place when arranging" value={!!n.pinned} onChange={(v) => commit(v ? 'pin a symbol' : 'unpin a symbol', O.pinNodes(b, [node], v))} />
      {pinned && <button type="button" className="btn" onClick={() => commit('reset a name', O.setLabel(b, node, null))}>Place the name automatically</button>}
      {n.stations.length > 1 && <button type="button" className="btn" onClick={() => commit('split an interchange', O.splitNode(b, node), { sel: null })}>Draw as separate symbols</button>}
    </Section>
    <Section title="Transfers on foot" count={tr.length}><ul className="plain-list">{tr.map((t) => { const o = t.from === id ? t.to : t.from; return <li key={o}><button type="button" className="link" onClick={() => select({ type: 'transfer', a: t.from, z: t.to })}>{nm(b, o)}</button> <small>{linesAt(b, o).map((l) => l.ref).join(', ')}, {Math.round(t.seconds / 60)} min</small></li>; })}</ul><StationPick net={b.network} label="Add a transfer to" exclude={[id, ...tr.flatMap((t) => [t.from, t.to])]} onPick={(o) => commit('add a transfer', O.addTransfer(b, id, o), { sel: { type: 'transfer', a: id, z: o } })} /></Section>
    <Section title="One place with" count={mates.length}>{mates.length ? <><ul className="plain-list">{mates.map((m) => <li key={m.id}><button type="button" className="link" onClick={() => act.goTo({ type: 'station', id: m.id })}>{nm(b, m.id)}</button> <small>{linesAt(b, m.id).map((l) => l.ref).join(', ')}</small></li>)}</ul><button type="button" className="link" onClick={() => commit('leave a group', O.ungroupStation(b, id))}>Take this station out of the group</button></> : <small>Riders find grouped stations as one place, such as a tram stop outside a metro station.</small>}<StationPick net={b.network} label="Add to this place" exclude={[id, ...mates.map((m) => m.id)]} onPick={(o) => commit('group stations', O.groupStations(b, [id, o]))} /></Section>
    <Section title="Platforms" open={false} count={s.platforms.length}>{s.platforms.map((p, i) => <div key={p.id} className="item"><Text label={`Platform ${i + 1}, sign`} value={p.ref ?? ''} placeholder="Not known" onCommit={(v) => up('name a platform', { platforms: s.platforms.map((x) => (x.id === p.id ? { ...x, ref: v || undefined } : x)) })} /><IconButton icon="trash" label={`Delete platform ${p.ref ?? i + 1}`} onClick={() => up('delete a platform', { platforms: s.platforms.filter((x) => x.id !== p.id) })} /></div>)}<button type="button" className="btn" onClick={() => up('add a platform', { platforms: [...s.platforms, { id: O.freshId(`${id}-p`, s.platforms.map((x) => x.id)), coord: s.coord }] })}>Add a platform</button></Section>
    <Section title="Links" open={false}><Text label="Official page" type="url" value={s.website ?? ''} check={(v) => (!v || /^https?:\/\/\S+$/.test(v) ? null : 'Start with https://')} onCommit={(v) => up('set a link', { website: v || undefined })} /><Text label="Wikidata" value={s.wikidata ?? ''} placeholder="Q42" check={(v) => (!v || /^Q\d+$/.test(v) ? null : 'Use an item number like Q42.')} onCommit={(v) => up('set Wikidata', { wikidata: v || undefined })} /></Section>
    <Section title="Notes" open={!!s.notes}><Text label="Notes for editors" area value={s.notes ?? ''} onCommit={(v) => up('edit notes', { notes: v || undefined })} /></Section>
    <footer><button type="button" className="btn danger" onClick={() => { select({ type: 'nodes', ids: [node], station: id }); act.remove(); }}>Delete station</button></footer>
  </div>;
}

function Several({ b, ids }: { b: Bundle; ids: string[] }) {
  const { commit, select } = useEditor(), act = useActions(), st = b.layout.nodes.filter((n) => ids.includes(n.id)).flatMap((n) => n.stations), pinned = b.layout.nodes.filter((n) => ids.includes(n.id)).every((n) => n.pinned);
  return <div className="ins"><header><h2>{ids.length} symbols selected</h2><IconButton icon="close" label="Close" onClick={() => select(null)} /></header>
    <div className="stack">
      <button type="button" className="btn" disabled={ids.length > 6} onClick={() => commit('group an interchange', O.mergeNodes(b, ids), { sel: { type: 'nodes', ids: [ids.find((i) => b.layout.nodes.some((n) => n.id === i))!] } })}>Group into one interchange</button><small>{ids.length > 6 ? 'An interchange can group up to six symbols.' : 'Draws one symbol and adds the missing transfers.'}</small>
      <div className="stack row2"><button type="button" className="btn" onClick={() => commit('align on one level', O.alignNodes(b, ids, 'y'))}>Align on one level</button><button type="button" className="btn" onClick={() => commit('align upright', O.alignNodes(b, ids, 'x'))}>Align upright</button></div>
      <button type="button" className="btn" disabled={st.length > 12} onClick={() => commit('group stations', O.groupStations(b, st))}>Treat as one place, keep the symbols</button>
      <button type="button" className="btn" disabled={ids.length < 3} onClick={() => commit('straighten', O.straighten(b, ids))}>Space evenly in a line</button>
      <button type="button" className="btn" onClick={() => commit(pinned ? 'unpin symbols' : 'pin symbols', O.pinNodes(b, ids, !pinned))}>{pinned ? 'Let arranging move them' : 'Keep in place when arranging'}</button>
      <button type="button" className="btn" onClick={() => commit('redraw track', O.reroute(b, new Set(ids)))}>Redraw the track between them</button>
      <button type="button" className="btn danger" onClick={() => act.remove()}>Delete {st.length} stations</button>
    </div></div>;
}

/** Running time of one hop, with its basis and source. */
function HopTime({ b, line, a, z }: { b: Bundle; line: Line; a: string; z: string }) {
  const { commit } = useEditor(), s = b.network.segments.find((x) => x.lineId === line.id && x.from === a && x.to === z) ?? b.network.segments.find((x) => x.lineId === line.id && x.from === z && x.to === a), put = (sec: number, basis: Basis, source?: string) => commit('set a running time', O.setTime(b, line.id, a, z, { seconds: sec, basis, source }));
  return <div className="hop"><p><LineBadge line={line} /> <strong>{nm(b, a)}</strong> to <strong>{nm(b, z)}</strong>{s?.meters ? <small> {distance(s.meters)}</small> : null}</p>
    <div className="two"><Text label="Minutes" value={s ? String(+(s.seconds / 60).toFixed(2)) : ''} check={number(0.1, 240)} placeholder="Estimated" onCommit={(v) => (v === '' ? commit('clear a running time', O.setTime(b, line.id, a, z, null)) : put(Math.round(+v * 60), s?.basis === 'published' ? 'published' : 'manual', s?.source))} /><Select label="Based on" value={s?.basis ?? 'estimated'} options={BASIS} onChange={(v) => s && put(s.seconds, v as Basis, v === 'estimated' ? undefined : s.source)} /></div>
    {s && s.basis !== 'estimated' && <Select label="Source" value={s.source ?? ''} options={[...sources(b), ...(s.source && !b.network.sources.some((x) => x.id === s.source) ? [[s.source, s.source] as [string, string]] : [])]} onChange={(v) => put(s.seconds, s.basis, v || undefined)} />}
    <button type="button" className="link" onClick={() => commit('remove a connection', O.disconnect(b, line.id, a, z))}>Remove this connection from line {line.ref}</button></div>;
}
function EdgeForm({ b, id }: { b: Bundle; id: string }) {
  const { commit, select } = useEditor(), act = useActions(), e = b.layout.edges.find((x) => O.edgeId(x) === id)!, A = b.layout.nodes.find((n) => n.id === e.a)!, Z = b.layout.nodes.find((n) => n.id === e.b)!;
  const list = useMemo(() => { const seen = new Set<string>(), out: { line: Line; a: string; z: string }[] = []; for (const s of b.network.services) for (let i = 1; i < s.stations.length; i++) { const [p, q] = [s.stations[i - 1], s.stations[i]]; if (!((A.stations.includes(p) && Z.stations.includes(q)) || (A.stations.includes(q) && Z.stations.includes(p)))) continue; const [x, y] = A.stations.includes(p) ? [p, q] : [q, p], k = `${s.lineId}|${x}|${y}`; if (seen.has(k)) continue; seen.add(k); out.push({ line: b.network.lines.find((l) => l.id === s.lineId)!, a: x, z: y }); } return out; }, [b.network, A, Z]);
  // The middle of the longest straight piece, so that a new bend starts without changing the shape.
  const all: XY[] = [[A.x, A.y], ...e.points, [Z.x, Z.y]], far = all.slice(1).map((p, i) => Math.hypot(p[0] - all[i][0], p[1] - all[i][1])), at = far.indexOf(Math.max(...far)), middle: XY = [(all[at][0] + all[at + 1][0]) / 2, (all[at][1] + all[at + 1][1]) / 2];
  const pass = e.lines.filter((l) => !list.some((x) => x.line.id === l));
  return <div className="ins"><header><h2>{nm(b, A.stations[0])} to {nm(b, Z.stations[0])}</h2><IconButton icon="close" label="Close" onClick={() => select(null)} /></header>
    <Section title="Track on the diagram">
      <div className="stack row2"><button type="button" className="btn" onClick={() => commit('bend automatically', O.autoEdge(b, id))}>Automatic bend</button><button type="button" className="btn" onClick={() => commit('flip a bend', O.autoEdge(b, id, true))}>Bend the other way</button>
        <button type="button" className="btn" onClick={() => commit('add a bend', O.addBend(b, id, middle))}>Add a bend</button><button type="button" className="btn" disabled={!e.points.length} onClick={() => commit('straighten track', O.updateEdge(b, id, { points: [], manual: true }))}>Straight line</button></div>
      <Check label="Draw as a wide curve" value={!!e.curved} onChange={(v) => commit('change the curve', O.updateEdge(b, id, { curved: v || undefined }))} /><small>Drag the square handles on the canvas. Alt and click removes one.</small>
      <button type="button" className="btn" onClick={() => act.addStation({ xy: middle, edge: id })}>Add a station here</button>
    </Section>
    <Section title="Running times">{list.map((h) => <HopTime key={h.line.id + h.a + h.z} b={b} {...h} />)}{!!pass.length && <p className="soft">Passing without stopping: {pass.map((l) => b.network.lines.find((x) => x.id === l)?.ref).join(', ')}</p>}</Section>
    <footer><button type="button" className="btn danger" onClick={() => act.remove()}>Remove the connection</button></footer></div>;
}

function Stops({ b, s }: { b: Bundle; s: Service }) {
  const { commit, show } = useEditor(), set = (st: string[], label: string) => { if (st.length > 1) commit(label, O.setStops(b, s.id, st)); }, move = (i: number, d: number) => { const a = [...s.stations]; [a[i], a[i + d]] = [a[i + d], a[i]]; set(a, 'reorder stops'); };
  return <><ol className="stops-ed">{s.stations.map((x, i) => <li key={`${x}${i}`}><button type="button" className="name" onClick={() => show(x)}>{nm(b, x)}</button><span><IconButton icon="up" label={`Move ${nm(b, x)} up`} disabled={!i} onClick={() => move(i, -1)} /><IconButton icon="down" label={`Move ${nm(b, x)} down`} disabled={i === s.stations.length - 1} onClick={() => move(i, 1)} /><IconButton icon="close" label={`Skip ${nm(b, x)}`} disabled={s.stations.length < 3} onClick={() => set(s.stations.filter((_, k) => k !== i), 'remove a stop')} /></span></li>)}</ol>
    <StationPick net={b.network} label="Add a stop at the end" exclude={[s.stations.at(-1)!]} onPick={(x) => set([...s.stations, x], 'add a stop')} /></>;
}
function LineForm({ b, id }: { b: Bundle; id: string }) {
  const { commit, select, set } = useEditor(), act = useActions(), l = b.network.lines.find((x) => x.id === id)!, up = (label: string, p: Partial<Line>, key?: string) => commit(label, O.updateLine(b, id, p), { key }), [open, setOpen] = useState<string | null>(null);
  const own = b.network.services.filter((s) => s.lineId === id), pairs = own.filter((s) => { const r = O.returnOf(b.network, s.id); return !r || own.indexOf(s) < own.indexOf(r); });
  /** Ends of other services that this branch could run through to. */
  const through = (s: Service): string[] => { const out = new Set<string>(); for (const at of [s.stations[0], s.stations.at(-1)!]) for (const t of own) { if (t === s) continue; const i = t.stations.indexOf(at); if (i > 0 && i < t.stations.length - 1) for (const e of [t.stations[0], t.stations.at(-1)!]) if (!s.stations.includes(e)) out.add(e); } return [...out].slice(0, 4); };
  return <div className="ins"><header><h2><LineBadge line={l} /> {l.names.en ?? l.names.local}</h2><IconButton icon="close" label="Close" onClick={() => select(null)} /></header>
    <button type="button" className="btn" onClick={() => set({ line: id, tool: 'connect', from: null, pane: 'schematic' })}>Connect stations with this line</button>
    <Section title="Identity">
      <div className="two"><Text label="Code" value={l.ref} check={(v) => (v ? null : 'A code is needed.')} onCommit={(v) => up('change a line code', { ref: v })} /><Color value={l.color} onChange={(c) => up('change a colour', { color: c, colorAssigned: undefined }, `color ${id}`)} /></div>
      {l.colorAssigned && <p className="warn">The operator’s colour is not known, so this one is a stand-in.</p>}
      <NamesField names={l.names} local="Name" onChange={(names) => up('rename a line', { names })} />
      <div className="two"><Select label="Type" value={l.mode} options={Object.entries(MODE)} onChange={(v) => up('change type', { mode: v as Mode })} /><Select label="Drawn as" value={l.style} options={[['solid', 'Solid'], ['cased', 'Outlined'], ['dashed', 'Dashed']]} onChange={(v) => up('change style', { style: v as Line['style'] })} /></div>
    </Section>
    <Section title="Service">
      <div className="two"><Select label="Status" value={l.status} options={STATUS} onChange={(v) => up('change status', { status: v as Line['status'] })} /><Text label="Opened" value={l.opened ?? ''} placeholder="1935" check={isDate} onCommit={(v) => up('set opening date', { opened: v || undefined })} /></div>
      <div className="two"><Text label="Minutes between trains" value={l.headwaySec ? String(+(l.headwaySec / 60).toFixed(1)) : ''} placeholder={`Assumed ${estimateHeadway(l.mode) / 60}`} check={number(0.5, 240)} onCommit={(v) => up('set train interval', v === '' ? { headwaySec: undefined, headwayBasis: undefined } : { headwaySec: Math.round(+v * 60), headwayBasis: l.headwayBasis === 'published' ? 'published' : 'manual' })} /><Select label="Based on" value={l.headwayBasis ?? 'estimated'} options={BASIS} onChange={(v) => up('set basis', { headwayBasis: v as Basis })} /></div>
      <div className="two"><Check label="Heritage or seasonal" value={!!l.heritage} onChange={(v) => up('change heritage', { heritage: v || undefined })} /><Check label="Night only" value={!!l.night} onChange={(v) => up('change night', { night: v || undefined })} /></div>
      <Text label="Kind, as the operator calls it" value={l.kind ?? ''} placeholder="Stadtbahn" onCommit={(v) => up('set kind', { kind: v.slice(0, 60) || undefined })} />
      <Text label="Hours" value={l.openingHours ?? ''} onCommit={(v) => up('set hours', { openingHours: v || undefined })} />
      {!!b.network.operators.length && <Select label="Operator" value={l.operatorId ?? ''} options={[['', 'Not set'], ...b.network.operators.map((o) => [o.id, o.name] as [string, string])]} onChange={(v) => up('set operator', { operatorId: v || undefined })} />}
    </Section>
    <Section title="Where its trains run" count={own.length}>
      {!own.length && <p className="soft">No trains yet. Choose “Connect stations”, then click stations in riding order.</p>}
      <ul className="services">{pairs.map((s) => { const back = O.returnOf(b.network, s.id), loop = s.stations[0] === s.stations.at(-1), run = through(s); return <li key={s.id}>
        <button type="button" className="svc" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}><strong>{nm(b, s.stations[0])}{loop ? ' loop' : ` to ${nm(b, s.stations.at(-1)!)}`}</strong><small>{s.stations.length - (loop ? 1 : 0)} stops, {back ? 'both directions' : 'one direction only'}{s.status !== 'open' ? `, ${STATUS.find((x) => x[0] === s.status)![1].toLowerCase()}` : ''}</small></button>
        {open === s.id && <div className="svc-body">
          <div className="two"><Select label="Status" value={s.status} options={STATUS} onChange={(v) => { let n = O.updateService(b, s.id, { status: v as Service['status'] }); if (back) n = O.updateService(n, back.id, { status: v as Service['status'] }); commit('change service status', n); }} /><Text label="Sign on the train" value={s.headsign ?? ''} onCommit={(v) => commit('set headsign', O.updateService(b, s.id, { headsign: v || undefined }))} /></div>
          <Check label="Runs in both directions" value={!!back} onChange={(v) => commit(v ? 'add the return' : 'make one-way', v ? O.addReturn(b, s.id) : O.removeService(b, back!.id))} />
          {!back && <button type="button" className="link" onClick={() => commit('reverse a service', O.updateService(b, s.id, { stations: [...s.stations].reverse() }))}>Reverse the direction</button>}
          {!!run.length && <p>Let these trains run through to {run.map((t) => <button key={t} type="button" className="link" onClick={() => commit('run through', O.runThrough(b, s.id, t))}>{nm(b, t)}</button>)}</p>}
          <Stops b={b} s={s} />
          <button type="button" className="link bad" onClick={() => commit('remove a service', O.removeServices(b, [s.id, back?.id]))}>Remove this service</button></div>}</li>; })}</ul>
    </Section>
    <Section title="Notes" open={!!l.notes}><Text label="Notes for editors" area value={l.notes ?? ''} onCommit={(v) => up('edit notes', { notes: v || undefined })} /></Section>
    <footer><button type="button" className="btn danger" onClick={() => act.remove()}>Delete line {l.ref}</button></footer></div>;
}
export function Color({ value, onChange }: { value: string; onChange(v: string): void }) {
  return <div className="color"><Text label="Colour" value={value} check={(v) => (/^#?[0-9a-f]{6}$/i.test(v) ? null : 'Use a hex colour like #0f3f93.')} onCommit={(v) => onChange((v.startsWith('#') ? v : `#${v}`).toLowerCase())} /><input type="color" aria-label="Pick a colour" value={value} onChange={(e) => onChange(e.target.value)} /></div>;
}
function TransferForm({ b, a, z }: { b: Bundle; a: string; z: string }) {
  const { commit, select } = useEditor(), act = useActions(), t = b.network.transfers.find((x) => (x.from === a && x.to === z) || (x.from === z && x.to === a))!, up = (label: string, p: Partial<typeof t>) => commit(label, O.updateTransfer(b, a, z, p)), one = O.nodeOf(b.layout, a) === O.nodeOf(b.layout, z);
  return <div className="ins"><header><h2>{nm(b, t.from)} to {nm(b, t.to)}</h2><IconButton icon="close" label="Close" onClick={() => select(null)} /></header>
    <p className="ins-lines">{[t.from, t.to].flatMap((x) => linesAt(b, x)).map((l, i) => <LineBadge key={l.id + i} line={l} />)}</p>
    {t.evidence === 'inferred' && <p className="warn">Nox Urban Rail proposed this transfer because the names match and the stations are close. <button type="button" className="link" onClick={() => up('confirm a transfer', { evidence: 'manual' })}>It exists</button></p>}
    <div className="two"><Text label="Minutes on foot" value={String(+(t.seconds / 60).toFixed(1))} check={(v) => (v ? number(0, 90)(v) : 'A number is needed.')} onCommit={(v) => up('set a transfer time', { seconds: Math.round(+v * 60), basis: t.basis === 'published' ? 'published' : 'manual' })} /><Select label="Based on" value={t.basis} options={BASIS} onChange={(v) => up('set basis', { basis: v as Basis })} /></div>
    <Select label="Source" value={t.source ?? ''} options={sources(b)} onChange={(v) => up('cite a source', { source: v || undefined })} />
    <Select label="The way there" value={t.kind} options={[['in-station', 'Inside the station'], ['street', 'Along the street, may need a new ticket']]} onChange={(v) => up('change the way', { kind: v as typeof t.kind })} />
    <Select label="Step-free access" value={t.wheelchair} options={ACCESS} onChange={(v) => up('set access', { wheelchair: v as typeof t.wheelchair })} />
    {!one && <button type="button" className="btn" onClick={() => { const n = [O.nodeOf(b.layout, a)!.id, O.nodeOf(b.layout, z)!.id]; commit('group an interchange', O.mergeNodes(b, n)); }}>Draw as one interchange</button>}
    <footer><button type="button" className="btn danger" onClick={() => act.remove()}>Delete transfer</button></footer></div>;
}
export { nm, linesAt, stationLabel };
