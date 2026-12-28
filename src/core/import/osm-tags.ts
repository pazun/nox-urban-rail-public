/** Names, colours and small tag parsers shared by the import steps. */
import { ASSIGNED } from '../palette.ts';
import type { Names, Station } from '../schema.ts';
import { cleanLineName, isLatin } from '../text.ts';

const LANGS = ['en', 'ru', 'uk', 'kk', 'zh', 'zh-Hans', 'zh-Hant', 'ja', 'ko', 'ar', 'fa', 'he', 'hi', 'es', 'fr', 'de', 'it', 'pt', 'tr', 'ka', 'hy', 'el', 'nl', 'fi', 'sv', 'be', 'lv'];
export const plain = (s: string) => s.trim().replace(/\s+(?:metro|subway|MRT|LRT|underground|tram|light rail|railway)\s+(?:station|stop)\b/i, '').replace(/\s*\((?:[^()]*\b(?:lines?|line \d+|U-Bahn|S-Bahn|Metro|Subway|Tram|Tramway|MRT|LRT|station|Overground|National Rail|M\d|L\d+|U|S|S\+U)\b[^()]*)\)$/i, '').trim() || s.trim();
/** One value where a tag lists several spellings, and no trailing "Station" that the local name does not have either. */
const single = (s: string) => s.split(/\s*;\s*/)[0] || s;
const noStation = (s: string) => { const m = /^(.+?)\s+Station$/.exec(s); return m && !/^(Central|Main|Union|Grand|North|South|East|West|Railway|Train|Bus|Coach|Tram|Metro|Power|Fire|Police|City|International|Old|New)$|\b(Railway|Bus|Train|Coach|Power|Fire|Police|Central|Terminal)$/i.test(m[1]) ? m[1] : s; };
export function namesOf(tags: Record<string, string>): Names {
  const local = single(plain(tags.name)), n: Names = { local };
  for (const l of LANGS) { const v = tags[`name:${l}`] && plain(tags[`name:${l}`]); if (v && v !== local) n[l] = l === 'en' && !isLatin(local) ? noStation(single(v)) : single(v); }
  if (!n.en && !isLatin(local)) { const v = [tags.int_name, tags['name:ja_rm'], tags['name:ja-Latn'], tags['name:zh_pinyin'], tags['name:zh-Latn-pinyin'], tags['name:ko-Latn'], tags['name:ko_rm'], tags['name:sr-Latn'], tags['name:uk-Latn']].find((x) => x && isLatin(x)); if (v && v !== local) n.latin = v.trim(); }
  return n;
}
export const altsOf = (t: Record<string, string>) => [...new Set(['alt_name', 'official_name', 'short_name', 'uic_name'].flatMap((k) => (t[k] ?? '').split(';')).map((s) => s.trim()).filter((s) => s && s.length < 80 && s !== t.name))].slice(0, 5);
export const wheelchair = (v?: string) => (v === 'yes' || v === 'designated' ? 'yes' : v === 'limited' ? 'limited' : v === 'no' ? 'no' : 'unknown') as Station['wheelchair'];
export const isoDate = (v?: string) => (v && /^\d{4}(-\d\d(-\d\d)?)?$/.test(v) ? v : undefined);
export function interval(v?: string): number | undefined {
  if (!v) return; const h = v.split(/[-;–]/)[0].trim(), m = /^(\d+):(\d\d)(?::(\d\d))?$/.exec(h);
  const s = m ? +m[1] * 3600 + +m[2] * 60 + +(m[3] ?? 0) : /^\d+(\.\d+)?$/.test(h) ? +h * 60 : 0; return s >= 60 && s <= 10800 ? s : undefined;
}
/** Route names describe one direction ("Tram 4: Gohlis => Stötteritz"). Keep what names the line. */
export function lineName(v: string): string {
  const s = cleanLineName(v); if (s) return s.replace(/^(Tram|Straßenbahn|Tramvaj|Tramwaj|Tramway|Villamos|Трамвай|Streetcar|Light Rail|Stadtbahn)\s*(?:Line|Linie|č\.|№|nr\.?)?\s*:?\s*$/i, '$1').trim();
  const m = /^(.{1,40}?)\s*[:：(]/.exec(v); return m ? m[1].trim() : v.length < 40 ? v.replace(/\s*(=>|→|->|⇒|–|—).*$/, '').trim() : '';
}
const CSS: Record<string, string> = { red: '#d8232a', blue: '#1d5fb4', green: '#1f8a3b', yellow: '#f2c300', orange: '#ee7d11', purple: '#7a3192', violet: '#7a3192', brown: '#8a5a2b', black: '#1a1a1a', white: '#ffffff', grey: '#7d7d7d', gray: '#7d7d7d', pink: '#e86aa6', cyan: '#00a5c8', magenta: '#c2187a', lime: '#8cc63f', maroon: '#7c1f2c', navy: '#1b2f6b', teal: '#00827f', olive: '#7b7a1e', silver: '#a9adb0', gold: '#c99700', aqua: '#00a5c8', turquoise: '#1fb5ad', lightblue: '#6cb6e4', darkgreen: '#0e5a2a', darkblue: '#152f73', lightgreen: '#7fc97a', skyblue: '#5fb4e5', crimson: '#c41e3a', indigo: '#3f3191', beige: '#d3c39b', salmon: '#ee8568', khaki: '#b7a85a', coral: '#f0754f' };
/** Named colours only say "red"; each gets a print-like shade. Hex values are the operator's own and stay as they are. */
export function hexOf(c?: string): string | undefined {
  if (!c) return; const s = c.trim().toLowerCase(), m = /^#?([0-9a-f]{6})$/.exec(s), t = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s);
  return m ? `#${m[1]}` : t ? `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}` : CSS[s.replace(/[\s_-]/g, '')];
}
export function stableColor(key: string): string { let h = 7; for (const ch of key) h = (h * 31 + ch.codePointAt(0)!) >>> 0; return ASSIGNED[h % ASSIGNED.length]; }

const PLATFORM = /[\s,–-]*(?:\((?=.*\)$))?\b(?:platforms?|gleis|voie|vía|binario|perron|peron|andén|spår|stanowisko)\s*(\d{1,2}[a-d]?(?:\s*[-/&]\s*\d{1,2})?)\)?$/iu;
const WAY = /\s*(?:\((?:northbound|southbound|eastbound|westbound|inbound|outbound|[ns]b|[ew]b|dir(?:ection)?\.? .+)\)|(?<=\S) (?:northbound|southbound|eastbound|westbound|inbound|outbound))$/i;
/** Streets only when the word stands alone: "Street 12" is a name, "Flinders Street 5" is a platform. */
const COUNTED = /^(?:street|st|avenue|ave|road|calle|carrera|rua|avenida)$|(?:^|\s)(?:terminal|sector|stop|station|gate|line|pier|berth|cancello|school|zone|phase|block|cité|km|no\.?|quarter|микрорайон|квартал|школа|больница|участок|проходная|цех|дом|корпус|завод|станция|кпп|ворота|километр|км|разъезд|пост)$/iu;
/** Mappers write platform numbers, directions and stop numbers into names. Riders know the place without them. */
export function splitStop(raw: string): { name: string; plat?: string; code?: string } {
  let name = raw.trim(), plat: string | undefined, code: string | undefined;
  const c = /^Stop ([A-Z]?\d+[A-Z]?)\s*[:-]\s*(?=\S{2})/i.exec(name); if (c) { code = c[1]; name = name.slice(c[0].length); }
  const p = PLATFORM.exec(name); if (p && p.index > 1) { plat = p[1].replace(/\s+/g, ''); name = name.slice(0, p.index); }
  name = name.replace(WAY, '');
  // Polish and similar pole numbers: "Sobieskiego 03".
  const z = /^(.*\p{L}.*) (0\d)$/u.exec(name); if (z) { plat ??= String(+z[2]); name = z[1]; }
  return { name: name.trim() || raw.trim(), ...(plat && { plat }), ...(code && { code }) };
}
/** "Richmond 4" next to "Richmond 7" is one station with numbered platforms. A lone "Terminal 2" is a name, and so
 * are two stops that one train calls at in turn: `routes` lists the calls of each route by position in `calls`. */
export function splitCalls<T extends { name: string; c: [number, number]; plat?: string; tags?: Record<string, string> }>(calls: T[], far: (a: [number, number], b: [number, number]) => number, routes: number[][] = []): (T & { code?: string })[] {
  const a = calls.map((x) => ({ x, s: splitStop(x.name) })), by = new Map<string, { n: string; c: [number, number] }[]>(), tail = (v: string) => { const m = /^(.*\p{L}\S*) (\d{1,2})$/u.exec(v); return m && m[1].length > 3 && !COUNTED.test(m[1]) ? m : null; };
  for (const { x, s } of a) { const m = tail(s.name), k = (m ? m[1] : s.name).replace(/ station$/i, ''); if (k) by.set(k, [...(by.get(k) ?? []), { n: m ? m[2] : '', c: x.c }]); }
  const inTurn = new Set<string>(); for (const r of routes) { const seen = new Map<string, { n: string; c: [number, number] }>(); for (const i of r) { const m = a[i] && tail(a[i].s.name); if (!m) continue; const o = seen.get(m[1]); /* Arrival and departure poles of one terminus lie close together and carry two-digit numbers. */ if (o && o.n !== m[2] && (+o.n < 10 || +m[2] < 10 || far(o.c, a[i].x.c) > 400)) inTurn.add(m[1].replace(/ station$/i, '')); seen.set(m[1], { n: m[2], c: a[i].x.c }); } }
  return a.map(({ x, s }) => {
    let { name, plat } = s; const m = tail(name), k = m?.[1].replace(/ station$/i, '');
    if (m && !inTurn.has(k!) && by.get(k!)!.some((o) => o.n !== m[2] && far(o.c, x.c) < 400)) { name = m[1]; plat ??= m[2]; }
    if (name === x.name) return x;
    const tags = x.tags && Object.fromEntries(Object.entries(x.tags).map(([t, v]) => { if (!/^(name|int_name|alt_name|official_name)/.test(t)) return [t, v]; const w = splitStop(v).name; return [t, m && plat === m[2] && w.endsWith(` ${m[2]}`) ? w.slice(0, -m[2].length - 1) : w]; }));
    return { ...x, name, ...(tags && { tags }), ...((x.plat ?? plat) && { plat: x.plat ?? plat }), ...(s.code && { code: s.code }) };
  });
}
