import { useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'wouter';
import type { CoverageUpdates } from '@core/coverage-updates.ts';
import { countryName } from '@core/places.ts';
import { fold } from '@core/text.ts';
import updates from '../../../data/catalog/coverage-updates.json';
import { date, plural } from '../lib/format.ts';
import { PageBar } from './PageBar.tsx';

const DATA = updates as CoverageUpdates;
const n = (x: number) => x.toLocaleString('en');
const STATUS_LABEL = { corrected: 'Correction', sampled: 'External sample', blocked: 'Blocked' } as const;
const STATUS_NAME = { corrected: 'Corrected', sampled: 'Externally sampled', blocked: 'Blocked' } as const;
const CANONICAL = window.location.origin + '/coverage/updates';
const DESCRIPTION = 'Public source-preview inventory date, verification status, recent corrections and remaining coverage gaps for Nox Urban Rail.';
const CHANGES = DATA.changes.map((c) => ({
  ...c,
  search: fold([c.city, c.cityId, c.country, STATUS_NAME[c.status], c.status, c.summary, c.notes, c.commit.short,
    ...c.sources.flatMap((s) => [s.title, s.note ?? '']), ...c.gaps, ...c.metricChanges.map((m) => `${m.label} ${m.before} ${m.after}`)].join(' ')),
}));
const PUBLISHED_DATES = [...new Set(DATA.changes.map((c) => c.published))].sort().reverse();
const CHECKED_DATES = [...new Set(DATA.changes.map((c) => c.sourceChecked))].sort().reverse();
const STATUS_COUNTS = { corrected: DATA.changes.filter((c) => c.status === 'corrected').length, sampled: DATA.changes.filter((c) => c.status === 'sampled').length, blocked: DATA.changes.filter((c) => c.status === 'blocked').length };
const BLOCKED = DATA.changes.filter((c) => c.status === 'blocked');
const T = DATA.audit.totals, V = T.verification, G = DATA.gapSummary, THEMES = G.themes;

function usePageMeta() {
  useEffect(() => {
    const head = document.head, title = document.title, canonical = head.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null;
    const metas = [['name', 'description'], ['property', 'og:title'], ['property', 'og:description'], ['property', 'og:url']] as const;
    const before = metas.map(([attr, key]) => {
      const el = head.querySelector(`meta[${attr}="${key}"]`), content = el?.getAttribute('content') ?? null;
      if (!el) { const created = document.createElement('meta'); created.setAttribute(attr, key); head.append(created); return { el: created, content, created: true }; }
      return { el, content, created: false };
    });
    document.title = 'Coverage & updates | Nox Urban Rail';
    const values: Record<string, string> = { description: DESCRIPTION, 'og:title': 'Coverage & updates | Nox Urban Rail', 'og:description': DESCRIPTION, 'og:url': CANONICAL };
    for (const [attr, key] of metas) before.find((b) => b.el.getAttribute(attr) === key)?.el.setAttribute('content', values[key]);
    let link = head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    const createdLink = !link;
    if (!link) { link = document.createElement('link'); link.rel = 'canonical'; head.append(link); }
    link.setAttribute('href', CANONICAL);
    return () => {
      document.title = title;
      if (createdLink) link?.remove(); else if (canonical !== null) link?.setAttribute('href', canonical);
      for (const b of before) { if (b.created) b.el.remove(); else if (b.content === null) b.el.removeAttribute('content'); else b.el.setAttribute('content', b.content); }
    };
  }, []);
}

export function CoverageUpdatesPage() {
  usePageMeta();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '', status = params.get('status') ?? 'all', published = params.get('published') ?? 'all', checked = params.get('checked') ?? 'all';
  const put = (k: string, v: string) => setParams((p) => { const x = new URLSearchParams(p); if (v && v !== 'all') x.set(k, v); else x.delete(k); return x; }, { replace: true });
  const clear = () => setParams({}, { replace: true });
  const active = !!(q || status !== 'all' || published !== 'all' || checked !== 'all');
  const rows = useMemo(() => {
    const f = fold(q);
    return CHANGES.filter((c) => (status === 'all' || c.status === status) && (published === 'all' || c.published === published)
      && (checked === 'all' || c.sourceChecked === checked) && (!f || c.search.includes(f)));
  }, [q, status, published, checked]);
  const releaseRange = DATA.releases.length ? `${DATA.releases[0].short} to ${DATA.releases.at(-1)!.short}` : '';

  return (
    <div className="page updates-page"><PageBar />
      <main className="wrap updates">
        <nav className="crumbs" aria-label="Breadcrumb"><Link href="/">← Back to map</Link><span aria-hidden="true">·</span><Link href="/coverage">Coverage by network</Link></nav>
        <h1>Coverage &amp; updates</h1>
        <p className="flag">This is the public source preview, not the full production atlas. Only source-reviewed bundled networks are counted; the production audit and externally sourced corrections are not included. <a href="https://rail.noxtransit.com/coverage/updates">View the live atlas audit.</a></p>
        <p className="audit-meta">Audit date <time dateTime={DATA.audit.date}>{date(DATA.audit.date)}</time>. Snapshot identifier {DATA.audit.dataCommit}; baseline {DATA.audit.baselineCommit}. The local preview inventory does not represent the external verification ledger.</p>

        <dl className="stat-grid" aria-label="Audit headline metrics">
          <div><dt>Networks</dt><dd>{n(T.networks)}<small>city networks</small></dd></div>
          <div><dt>Countries and territories</dt><dd>{n(T.countries)}<small>with a network</small></dd></div>
          <div><dt>Open lines</dt><dd>{n(T.lines)}<small>regular daytime service</small></dd></div>
          <div><dt>Open stations</dt><dd>{n(T.openStations)}<small>station records in service</small></dd></div>
          <div><dt>Validation errors</dt><dd>{n(T.errors)}<small>blocking errors</small></dd></div>
          <div><dt>Validation warnings</dt><dd>{n(T.warnings)}<small>kept with networks</small></dd></div>
        </dl>
        <p className="hint">Coverage status: {n(T.validated)} validated, {n(T.checked)} checked, {n(T.partial)} partial, {n(T.missing)} with no usable open data. {n(T.linesAll)} line records exist in total; night and heritage lines are excluded from the open line count.</p>

        <h2 id="verification">What verification means</h2>
        <p className="section-intro">Every published network gets automated inventory checks. External checks are targeted: they cover the specific opening, route, name or claim in the ledger, not every line and stop.</p>
        <dl className="verify-grid">
          <div><dt><span className="status inventory">Inventory-only</span> <b>{n(V.inventoried)}</b></dt><dd>Automated structural audit only. No independent source has sampled this network, and it has not been manually verified.</dd></div>
          <div><dt><span className="status sampled">Externally sampled</span> <b>{n(V.sampled)}</b></dt><dd>A specific opening, route, rename or other claim was checked against an outside source. Other lines and stops may be untouched.</dd></div>
          <div><dt><span className="status corrected">Corrected</span> <b>{n(V.corrected)}</b></dt><dd>Data was changed after an external check. Corrections can change counts or fix names, stop order, geometry or transfers.</dd></div>
          <div><dt><span className="status blocked">Blocked</span> <b>{n(V.blocked)}</b></dt><dd>A documented gap could not be corrected from public evidence without guessing. The blocker and sources are recorded.</dd></div>
          <div><dt><span className="status verified">Exhaustively verified</span> <b>{n(V.verified)}</b></dt><dd>Every line and stop checked line by line against an independent source. No network is marked this way.</dd></div>
        </dl>
        <p className="flag">Open line and station totals can decrease when a suspension or closure is verified: closed lines, services and stations stop counting as open, while their records remain as closed history.</p>

        <h2 id="updates">Releases &amp; changes</h2>
        <p className="section-intro">{n(DATA.changes.length)} verification entries ({n(STATUS_COUNTS.corrected)} corrections, {n(STATUS_COUNTS.sampled)} external samples, {n(STATUS_COUNTS.blocked)} blocked) from {plural(DATA.releases.length, 'release record')}{releaseRange ? ` (${releaseRange})` : ''}. Search covers cities, countries, notes, sources and commits. Each entry shows its own publication date and source-check date.</p>
        {DATA.releases.length > 0 && <details className="fold release-commits"><summary>Release commits ({DATA.releases.length})</summary>
          <ul className="plain">{DATA.releases.slice().reverse().map((r) => <li key={r.full}><a href={r.url} target="_blank" rel="noopener noreferrer">{r.short}</a> {r.title} <small>{date(r.date)}, {plural(r.changed.length, 'city record')}</small></li>)}</ul>
        </details>}
        <div className="update-filters" role="search" aria-label="Filter coverage updates">
          <label className="field search-field"><span>Search</span><input type="search" placeholder="City, country, correction or source" value={q} onChange={(e) => put('q', e.target.value)} /></label>
          <label className="field"><span>Status</span><select value={status} onChange={(e) => put('status', e.target.value)}>
            <option value="all">All statuses</option><option value="corrected">Corrections</option><option value="sampled">External samples</option><option value="blocked">Blocked</option>
          </select></label>
          <label className="field"><span>Published date</span><select value={published} onChange={(e) => put('published', e.target.value)}>
            <option value="all">All dates</option>{PUBLISHED_DATES.map((d) => <option key={d} value={d}>{date(d)}</option>)}
          </select></label>
          <label className="field"><span>Source-check date</span><select value={checked} onChange={(e) => put('checked', e.target.value)}>
            <option value="all">All dates</option>{CHECKED_DATES.map((d) => <option key={d} value={d}>{date(d)}</option>)}
          </select></label>
          {active && <button type="button" className="btn" onClick={clear}>Clear filters</button>}
        </div>
        <p className="update-count" role="status" aria-live="polite">{active ? `${n(rows.length)} entries shown of ${n(DATA.changes.length)}` : `${n(rows.length)} entries`}</p>
        {rows.length === 0 ? <div className="empty-state"><p>No changes match these filters.</p><button type="button" className="btn" onClick={clear}>Clear filters</button></div>
          : <ol className="update-list">{rows.map((c) => <li key={c.id} id={`update-${c.id}`} className="update-item">
            <article aria-labelledby={`update-title-${c.id}`}>
              <div className="update-head">
                <h3 id={`update-title-${c.id}`}><Link href={c.mapUrl}>{c.city}</Link> <span className="update-country">{c.country}</span></h3>
                <span className={`status ${c.status}`}>{STATUS_LABEL[c.status]}</span>
              </div>
              <p className="update-summary">{c.summary}</p>
              {c.metricChanges.length > 0 && <dl className="update-diff" aria-label="Recorded count changes since the baseline">
                {c.metricChanges.map((m) => <div key={m.key}><dt>{m.label}</dt><dd>{n(m.before)} → {n(m.after)}</dd></div>)}
              </dl>}
              {c.status === 'corrected' && c.metricChanges.length === 0 && <p className="update-count-note">No open-line, service or station count change recorded since baseline {c.baselineCommit}.</p>}
              <p className="update-meta"><span>Published <time dateTime={c.published}>{date(c.published)}</time></span><span>Sources checked <time dateTime={c.sourceChecked}>{date(c.sourceChecked)}</time></span><span>Commit <a href={c.commit.url} target="_blank" rel="noopener noreferrer">{c.commit.short}</a></span><Link href={c.mapUrl}>Open city map</Link></p>
              <ul className="update-sources" aria-label={`Sources for ${c.city}`}>
                {c.sources.map((s, i) => <li key={`${s.url}-${i}`}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a><small> retrieved {date(s.retrieved)}{s.note ? ` · ${s.note}` : ''}</small></li>)}
              </ul>
              <details className="fold update-more"><summary>Full note, documented gaps and evidence</summary>
                <div className="update-detail">
                  <div><h4>Full verification note</h4><p>{c.notes}</p></div>
                  <div><h4>Remaining documented gaps</h4>
                    {c.gaps.length ? <ul>{c.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul> : <p>No documented gaps for this network.</p>}
                    <p className="hint">Coverage status: <strong>{c.coverage.status}</strong> · {plural(c.coverage.warnings, 'validation warning')} · {plural(c.coverage.errors, 'validation error')}{c.coverage.failedChecks.length ? ` · failed checks: ${c.coverage.failedChecks.join(', ')}` : ''}.</p>
                  </div>
                  <div><h4>Evidence</h4><p>Verification level: {c.level}. Baseline: {c.baselineCommit}. <Link href={`/coverage?q=${encodeURIComponent(c.cityId)}`}>Coverage details</Link>.</p></div>
                </div>
              </details>
            </article>
          </li>)}</ol>}

        <h2 id="gaps">Remaining documented gaps</h2>
        <p className="section-intro">The atlas is still mostly inventory-only. These are the gaps that are recorded in the public audit and verification ledger; the <Link href="/coverage">coverage page</Link> lists every network and its checks.</p>
        <div className="gap-summary">
          <div><h3>Verification still to do</h3><p>{n(V.inventoried)} networks have automated inventory checks only, {n(V.sampled)} have a targeted external sample and {n(V.verified)} are exhaustively verified. A sampled opening does not verify a whole city.</p></div>
          <div><h3>Blocked ({BLOCKED.length})</h3><ul>{BLOCKED.map((c) => <li key={c.id}><a href={`#update-${c.id}`}>{c.city}</a>, {c.country}: {c.summary} <Link href={c.mapUrl}>map</Link></li>)}</ul></div>
          <div><h3>Documented data gaps</h3><ul className="gap-list">
            <li>{n(G.themes.networksWithGaps)} of {n(T.networks)} networks list at least one gap.</li>
            <li>{n(THEMES.withoutTimetable)} networks have no published timetable feed; running times are estimated there.</li>
            <li>{n(THEMES.noStepFree)} networks lack step-free access information for at least some stations.</li>
            <li>{n(THEMES.inferredTransfers)} networks rely on inferred walking transfers; {n(THEMES.missingNames)} lack names or romanisation for some stops.</li>
            <li>{n(THEMES.missingShapesNetworks)} networks have {n(THEMES.missingShapes)} sections without mapped track shapes; {n(THEMES.warningsNetworks)} have {n(THEMES.warnings)} validation warnings.</li>
          </ul></div>
        </div>
        <div className="gap-folds">
          <details className="fold"><summary>Partial networks with at least one failed check ({G.partialNetworks.length})</summary>
            <ul className="partial-list">{G.partialNetworks.map((p) => <li key={p.id}><Link href={`/${p.id}`}>{p.city}</Link> <small>{p.country} · {p.failedChecks.length ? p.failedChecks.join(', ') : 'open check'}{p.missingShapes ? ` · ${p.missingShapes} missing shapes` : ''}</small></li>)}</ul>
          </details>
          {G.missingNetworks.length > 0 && <details className="fold"><summary>Networks with no usable open data ({G.missingNetworks.length})</summary>
            <ul className="partial-list">{G.missingNetworks.map((p) => <li key={p.id}><Link href={`/${p.id}`}>{p.city}</Link> <small>{p.country} · closed or suspended</small></li>)}</ul>
          </details>}
        </div>
        <h3 className="gap-subhead">Independent list comparisons</h3>
        {!G.referenceLists.length && <p>No independent list data is redistributed in this preview.</p>}
        <div className="lists">{G.referenceLists.map((l) => <details key={l.title} className="fold"><summary><span>{l.title.replace(/^List of /, '').replace(/^./, (c) => c.toUpperCase())}</span><b>{l.found} of {l.total}</b><span className="bar-line"><i style={{ width: `${(100 * l.found) / l.total}%` }} /></span></summary>
          <p className="hint"><a href={l.url} target="_blank" rel="noopener noreferrer">{l.title}</a>, {l.license}, read {date(l.retrieved)}. {l.gaps.length ? 'Not in the atlas:' : 'Every system on the list is in the atlas.'}</p>
          {l.gaps.length > 0 && <ul className="later">{l.gaps.map((g, i) => <li key={`${g.country}-${g.city}-${i}`}><strong>{g.name}</strong>, {g.city}<small>{countryName(g.country)}{g.reason ? `. ${g.reason}` : g.network ? '. The city is in the atlas, this mode is not' : ''}</small></li>)}</ul>}
        </details>)}</div>

        <p className="page-foot"><Link href="/">Open the atlas map</Link><span aria-hidden="true">·</span><Link href="/coverage">Full coverage and gaps</Link><span aria-hidden="true">·</span><Link href="/about">About the data</Link></p>
      </main>
    </div>
  );
}
