import './editor.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Route, Switch, useLocation } from 'wouter';
import type { Names } from '@core/schema.ts';
import { countryName } from '@core/places.ts';
import { fold, matchScore, pickName, searchKeys } from '@core/text.ts';
import { api, ApiError, forget, setCsrf } from '../app/lib/api.ts';
import { plural } from '../app/lib/format.ts';
import { useMedia } from '../app/lib/prefs.ts';
import { Icon, Brand, Settings, Strip } from '../app/ui/bits.tsx';
import { Editor } from './Editor.tsx';
import { NewNetwork } from './NewNetwork.tsx';

interface Me { username: string; csrf: string }
export default function Admin() {
  const [me, setMe] = useState<Me | null | undefined>(undefined), [setup, setSetup] = useState(false), [down, setDown] = useState('');
  const take = useCallback((m: Me) => { setCsrf(m.csrf); setMe(m); }, []);
  const check = useCallback(() => { setDown(''); api<Me>('/auth/me').then(take, (e: ApiError) => { if (e.status === 401) { setSetup(!!e.data?.setup); setMe(null); } else setDown(e.message); }); }, [take]);
  useEffect(check, [check]);
  const out = async () => { await api('/auth/logout', { method: 'POST', body: {} }).catch(() => {}); setCsrf(''); setMe(null); };
  if (down) return <main className="center"><div className="problem" role="alert"><h2>The server did not answer</h2><p>{down}</p><button type="button" className="btn primary" onClick={check}>Try again</button></div></main>;
  if (me === undefined) return <main className="center" aria-busy="true" />;
  if (!me) return <Login setup={setup} onIn={take} />;
  return <Switch><Route path="/admin/edit/:id">{(p) => <Editor key={p.id} id={p.id} />}</Route><Route path="/admin/new"><Frame me={me} out={out}><NewNetwork /></Frame></Route><Route><Frame me={me} out={out}><List /></Frame></Route></Switch>;
}
function Login({ setup, onIn }: { setup: boolean; onIn(m: Me): void }) {
  const [u, setU] = useState(''), [p, setP] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { document.title = 'Sign in | Nox Urban Rail'; }, []);
  const go = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { onIn(await api<Me>('/auth/login', { method: 'POST', body: { username: u, password: p } })); } catch (x) { setErr((x as Error).message); setBusy(false); } };
  return <main className="center"><form className="login" onSubmit={go}><Link href="/" className="logo word"><Brand /></Link><h1>Network editor</h1>
    {setup && <p className="warn">There is no editor account yet. Run <code>npm run admin:create</code> in the project folder, then sign in here.</p>}
    <label className="f"><span>Username</span><input type="text" autoComplete="username" autoCapitalize="none" required value={u} onChange={(e) => setU(e.target.value)} /></label><label className="f"><span>Password</span><input type="password" autoComplete="current-password" required value={p} onChange={(e) => setP(e.target.value)} /></label>
    {err && <p className="warn" role="alert">{err}</p>}<button type="submit" className="btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button></form></main>;
}
const Frame = ({ me, out, children }: { me: Me; out(): void; children: React.ReactNode }) => <div className="page"><header className="bar page-bar"><Link href="/" className="logo word"><Brand /></Link><nav><Link href="/admin">Networks</Link><Link href="/coverage">Coverage</Link></nav><button type="button" className="btn quiet" onClick={out}>Sign out {me.username}</button><Settings /></header><main className="wrap">{children}</main></div>;

interface Item { id: string; state: 'published' | 'unpublished' | 'archived'; owner: string; updated: string; draftAt: string | null; city: Names; names: Names; country: string; colors: string[]; counts: { lines: number; stations: number }; coverage?: string }
function List() {
  const [items, setItems] = useState<Item[] | null>(null), [err, setErr] = useState(''), [q, setQ] = useState(''), [show, setShow] = useState('all'), [max, setMax] = useState(60), [dup, setDup] = useState<{ from: Item; id: string } | null>(null), [, go] = useLocation(), wide = useMedia('(min-width: 900px)');
  const load = useCallback(() => { api<Item[]>('/admin/networks').then(setItems, (e) => setErr(e.message)); }, []); useEffect(() => { load(); document.title = 'Networks | Nox Urban Rail editor'; }, [load]);
  const list = useMemo(() => { const f = fold(q); return (items ?? []).map((i) => ({ i, m: f ? matchScore(searchKeys(i.city, [...Object.values(i.names), i.id, countryName(i.country)]), f) : 1 })).filter(({ i, m }) => m && (show === 'all' ? i.state !== 'archived' : show === 'draft' ? !!i.draftAt && i.state !== 'archived' : show === 'partial' ? i.coverage === 'partial' : i.state === 'archived')).sort((a, b) => (f ? b.m - a.m : 0) || Number(!!b.i.draftAt) - Number(!!a.i.draftAt) || pickName(a.i.city, 'en').localeCompare(pickName(b.i.city, 'en'))).map((x) => x.i); }, [items, q, show]);
  const act = async (f: () => Promise<unknown>) => { setErr(''); try { await f(); forget(); load(); } catch (e) { setErr((e as Error).message); } };
  return <><h1>Networks</h1>{!wide && <p className="warn">The editor needs a wider window. You can look around here, but open networks on a computer.</p>}
    <div className="filters"><Link className="btn primary" href="/admin/new">New network</Link><input type="search" aria-label="Find a network" placeholder="City, country or system" value={q} onChange={(e) => setQ(e.target.value)} /><select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}><option value="all">All networks</option><option value="draft">With unpublished changes</option><option value="partial">Partial coverage</option><option value="archived">Archived</option></select><span>{items ? plural(list.length, 'network') : ''}</span></div>
    {err && <p className="warn" role="alert">{err}</p>}
    {items && !list.length && <p className="soft">Nothing here. Change the filter, or create a network.</p>}
    <ul className="nets">{list.slice(0, max).map((i) => <li key={i.id}><div><Link href={`/admin/edit/${i.id}`}>{pickName(i.city, 'en')}</Link><small>{pickName(i.names, 'en')}, {countryName(i.country)}</small><Strip colors={i.colors} /></div><span>{plural(i.counts.lines, 'line')}, {plural(i.counts.stations, 'station')}</span><span className="st">{i.state === 'archived' ? 'Archived' : i.state === 'unpublished' ? 'Draft, never published' : i.draftAt ? 'Live, with a newer draft' : i.owner === 'editor' ? 'Live, edited here' : 'Live, from the dataset'}</span>
      <span className="do">{i.state !== 'archived' && <button type="button" className="link" onClick={() => setDup({ from: i, id: `${i.id}-copy` })}>Duplicate</button>}<button type="button" className="link" onClick={() => void act(() => api(`/admin/networks/${i.id}/archive`, { method: 'POST', body: { archived: i.state !== 'archived' } }))}>{i.state === 'archived' ? 'Bring back' : 'Archive'}</button></span></li>)}</ul>
    {list.length > max && <button type="button" className="btn" onClick={() => setMax(max + 300)}>Show all {list.length}</button>}
    {dup && <dialog className="dlg" ref={(d) => { if (d && !d.open) d.showModal(); }} onClose={() => setDup(null)} aria-labelledby="dup-h"><form onSubmit={(e) => { e.preventDefault(); void api<{ id: string }>(`/admin/networks/${dup.from.id}/duplicate`, { method: 'POST', body: { id: dup.id } }).then((r) => go(`/admin/edit/${r.id}`), (x) => { setErr(x.message); setDup(null); }); }}><h2 id="dup-h">Duplicate {pickName(dup.from.city, 'en')}</h2><p>The copy starts as a private draft.</p><label className="f"><span>Address of the copy</span><input type="text" value={dup.id} onChange={(e) => setDup({ ...dup, id: e.target.value })} /></label><div className="row"><button type="submit" className="btn primary"><Icon name="plus" />Duplicate</button><button type="button" className="btn" onClick={() => setDup(null)}>Cancel</button></div></form></dialog>}</>;
}
