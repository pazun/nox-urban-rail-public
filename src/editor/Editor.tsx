import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { diff, type Change } from '@core/diff.ts';
import type { Bundle } from '@core/schema.ts';
import { pickName } from '@core/text.ts';
import { api, ApiError } from '../app/lib/api.ts';
import { labelLanguages, plural } from '../app/lib/format.ts';
import { IconButton, Icon, LineMark, Mark, Problem, Segmented, Settings } from '../app/ui/bits.tsx';
import { CityView } from '../app/pages/CityPage.tsx';
import { useActions } from './actions.ts';
import { Canvas } from './Canvas.tsx';
import { Inspector } from './Inspector.tsx';
import { published, useEditor, type Pane, type Tool } from './store.ts';
import { Changes, Side } from './Tabs.tsx';
import { work } from './work.ts';

const GeoCanvas = lazy(() => import('./GeoCanvas.tsx'));
const TOOLS: [Tool, string, string][] = [['select', 'Select', 'V'], ['station', 'Add station', 'S'], ['connect', 'Connect', 'C']];
const SAVE = { saved: 'Draft saved', dirty: 'Saving soon', saving: 'Saving…', failed: 'Not saved', conflict: 'Not saved' };
export function Editor({ id }: { id: string }) {
  const s = useEditor(), act = useActions(), { bundle: b, load } = s, [pub, setPub] = useState(false);
  useEffect(() => { void load(id); }, [id, load]);
  useEffect(() => { document.title = b ? `Editing ${pickName(b.network.city, 'en')} | Nox Urban Rail` : 'Editor | Nox Urban Rail'; }, [b]);
  // Checks run in the background after each pause.
  useEffect(() => { if (!b) return; const t = setTimeout(() => { work('validate', b).then((report) => { if (useEditor.getState().bundle === b) useEditor.getState().set({ report }); }, () => {}); }, 350); return () => clearTimeout(t); }, [b]);
  useEffect(() => { const f = (e: BeforeUnloadEvent) => { if (useEditor.getState().save !== 'saved') { void useEditor.getState().flush(); e.preventDefault(); } }; addEventListener('beforeunload', f); return () => { removeEventListener('beforeunload', f); void useEditor.getState().flush(); }; }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const st = useEditor.getState(), mod = e.metaKey || e.ctrlKey, el = e.target as HTMLElement, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !['checkbox', 'color'].includes((el as HTMLInputElement).type);
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); void useEditor.getState().flush(true); return; }
      if (typing || document.querySelector('dialog[open]') || st.pane === 'preview') return;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) st.redo(); else st.undo(); } else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); st.redo(); }
      else if (mod || e.altKey) return;
      else if ((e.key === 'Delete' || e.key === 'Backspace') && st.sel) { e.preventDefault(); act.remove(); }
      else if (e.key === 'Escape') { if (st.from) st.set({ from: null }); else if (st.tool !== 'select') st.set({ tool: 'select' }); else st.select(null); }
      else { const t = TOOLS.find((x) => x[2].toLowerCase() === e.key.toLowerCase()); if (t) st.set({ tool: t[0], from: null }); }
    };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [act]);
  const langs = useMemo(() => (b ? labelLanguages(b.network) : []), [b]);
  if (s.error) return <main className="center"><Problem title="This network did not open" text={s.error} action={<Link className="btn primary" href="/admin">Back to all networks</Link>} /></main>;
  if (!b || s.id !== id) return <main className="center" aria-busy="true"><p>Opening the editor…</p></main>;
  const line = b.network.lines.find((l) => l.id === s.line), draws = s.pane !== 'preview';
  return <div className="ed">
    <header className="ed-top"><Link href="/admin" className="logo" aria-label="All networks"><Mark /></Link><h1>{pickName(b.network.city, 'en')}</h1>
      <span className={`save ${s.save}`} role="status">{s.save === 'saved' && !s.hasDraft ? 'No changes' : SAVE[s.save]}</span>
      <IconButton icon="undo" label={s.past.length ? `Undo: ${s.past.at(-1)!.label}` : 'Undo'} disabled={!s.past.length} onClick={s.undo} /><IconButton icon="redo" label={s.future.length ? `Redo: ${s.future.at(-1)!.label}` : 'Redo'} disabled={!s.future.length} onClick={s.redo} />
      <Segmented label="View" value={s.pane} onChange={(v) => s.set({ pane: v as Pane })} options={[['schematic', 'Diagram'], ['map', 'Street map'], ['both', 'Side by side'], ['preview', 'Passenger preview']]} />
      <span className="grow" /><Settings langs={langs} /><button type="button" className="btn primary" onClick={async () => { (document.activeElement as HTMLElement | null)?.blur(); await s.flush(); setPub(true); }} disabled={!s.hasDraft && !s.past.length}>Publish</button></header>
    {(s.save === 'conflict' || s.save === 'failed') && <div className="ed-alert" role="alert"><span>{s.saveError}</span>{s.save === 'conflict' ? <><button type="button" className="btn" onClick={() => void s.load(id)}>Load the newer draft</button><button type="button" className="btn" onClick={() => void s.flush(true)}>Keep mine</button></> : <button type="button" className="btn" onClick={() => void s.flush(true)}>Try again</button>}</div>}
    {draws ? <div className="ed-main"><Side bundle={b} />
      <main className={`ed-stage${s.pane === 'both' ? ' split' : ''}`}>
        <div className="tools" data-map-ui role="toolbar" aria-label="Tools">{TOOLS.map(([t, n, k]) => <button key={t} type="button" aria-pressed={s.tool === t} title={`${n} (${k})`} onClick={() => s.set({ tool: t, from: null })}>{n}</button>)}
          {s.tool !== 'select' && (b.network.lines.length ? <label className="tool-line">{s.tool === 'connect' ? 'with line' : 'for line'}{line && <LineMark line={line} />}<select aria-label="Active line" value={s.line ?? ''} onChange={(e) => s.set({ line: e.target.value, from: null })}>{b.network.lines.map((l) => <option key={l.id} value={l.id}>{l.ref}{(l.names.en ?? l.names.local) !== l.ref ? `, ${l.names.en ?? l.names.local}` : ''}</option>)}</select></label> : <span className="tool-line">Add a line first, in the Lines tab</span>)}</div>
        {s.pane !== 'map' && <div className="cell"><Canvas key={s.pane} bundle={b} /></div>}
        {s.pane !== 'schematic' && <div className="cell"><Suspense fallback={<div className="map-note">Loading the street map…</div>}><GeoCanvas bundle={b} /></Suspense></div>}
        <Hint />
      </main>
      <aside className="ed-ins" aria-label="Properties"><Inspector bundle={b} /></aside></div>
      : <div className="ed-preview"><CityView id={id} data={b} preview /></div>}
    <Toast />{pub && <Publish b={b} onClose={() => setPub(false)} />}
  </div>;
}
function Hint() { const { tool, from, bundle } = useEditor(), st = from && bundle?.network.stations.find((x) => x.id === from); const t = tool === 'station' ? 'Click an empty spot to add a station, or a line to add one between its neighbours.' : tool === 'connect' ? (st ? `From ${st.names.en ?? st.names.local}: click the next station. Esc to stop.` : 'Click the station where the line starts or continues.') : null; return t && <p className="hint-bar" role="status">{t}</p>; }
function Toast() { const n = useEditor((s) => s.note), [on, set] = useState(false); useEffect(() => { if (!n) return; set(true); const t = setTimeout(() => set(false), n.bad ? 7000 : 4000); return () => clearTimeout(t); }, [n]); return <div className="toast-wrap" role="status" aria-live="polite">{on && n && <p className={`toast${n.bad ? ' bad' : ''}`}>{n.text}</p>}</div>; }
function Publish({ b, onClose }: { b: Bundle; onClose(): void }) {
  const { id, version, report, load, say, set, save } = useEditor(), [list, setList] = useState<Change[] | null>(null), [first, setFirst] = useState(false), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => { const p = useEditor.getState().published; if (!p) { setFirst(true); setList([]); return; } api<Bundle>(`/admin/networks/${id}/revisions/${p}`).then((o) => setList(diff(o, b)), (e) => setErr(e.message)); }, [id, b]);
  const go = async () => { setBusy(true); setErr(''); try { await api(`/admin/networks/${id}/publish`, { method: 'POST', body: { version, message: msg } }); published(); await load(id); say('Published. Visitors see this version now.'); onClose(); } catch (e) { const x = e as ApiError; setErr(x.message); setBusy(false); } }, errors = report?.errors ?? 0;
  return <dialog className="dlg" ref={(d) => { if (d && !d.open) d.showModal(); }} onClose={onClose} aria-labelledby="pub-h"><h2 id="pub-h">Publish {pickName(b.network.city, 'en')}</h2>
    {errors ? <><p>Fix {plural(errors, 'problem')} first. Riders could get wrong directions otherwise.</p><div className="row"><button type="button" className="btn primary" onClick={() => { set({ tab: 'checks', pane: 'schematic' }); onClose(); }}>Show the problems</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div></>
      : <><p>{first ? 'This puts the network on the site for the first time.' : list ? `${plural(list.length, 'change')} compared with the live version.` : 'Comparing with the live version…'}{report?.warnings ? ` ${plural(report.warnings, 'warning')} remain in the Checks tab.` : ''}</p>{!first && list && <div className="dlg-list"><Changes list={list} /></div>}
        <label className="f"><span>What changed, for the history</span><input type="text" maxLength={300} value={msg} onChange={(e) => setMsg(e.target.value)} /></label>{err && <p className="warn" role="alert">{err}</p>}
        <div className="row"><button type="button" className="btn primary" disabled={busy || save !== 'saved'} onClick={() => void go()}><Icon name="check" />{busy ? 'Publishing…' : 'Publish'}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div></>}</dialog>;
}
