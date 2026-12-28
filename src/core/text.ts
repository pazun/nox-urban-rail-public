import type { Names } from './schema.ts';

/** Fold case, accents, punctuation and common spelling variants so that "Kyiv-Pas." and "KYIV PAS" match. */
export function fold(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g, '').toLowerCase()
    .replace(/ß/g, 'ss').replace(/ı/g, 'i').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/æ/g, 'ae').replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const CYR: Record<string, string> = Object.fromEntries('а a,б b,в v,г g,д d,е e,ж zh,з z,и i,й y,к k,л l,м m,н n,о o,п p,р r,с s,т t,у u,ф f,х kh,ц ts,ч ch,ш sh,щ shch,ъ ,ы y,ь ,э e,ю yu,я ya,і i,ї yi,є ye,ґ g,ә a,ғ g,қ q,ң n,ө o,ұ u,ү u,һ h,ў u,ђ dj,ј j,љ lj,њ nj,ћ c,џ dz,ѓ g,ќ k'.split(',').map((x) => { const [a, b = ''] = x.split(' '); return [a, b]; }));
const GRE: Record<string, string> = Object.fromEntries('α a,β v,γ g,δ d,ε e,ζ z,η i,θ th,ι i,κ k,λ l,μ m,ν n,ξ x,ο o,π p,ρ r,σ s,ς s,τ t,υ y,φ f,χ ch,ψ ps,ω o'.split(',').map((x) => x.split(' ') as [string, string]));
const GEO: Record<string, string> = Object.fromEntries('ა a,ბ b,გ g,დ d,ე e,ვ v,ზ z,თ t,ი i,კ k,ლ l,მ m,ნ n,ო o,პ p,ჟ zh,რ r,ს s,ტ t,უ u,ფ p,ქ k,ღ gh,ყ q,შ sh,ჩ ch,ც ts,ძ dz,წ ts,ჭ ch,ხ kh,ჯ j,ჰ h'.split(',').map((x) => x.split(' ') as [string, string]));
const ARM: Record<string, string> = Object.fromEntries('ա a,բ b,գ g,դ d,ե e,զ z,է e,ը y,թ t,ժ zh,ի i,լ l,խ kh,ծ ts,կ k,հ h,ձ dz,ղ gh,ճ ch,մ m,յ y,ն n,շ sh,ո o,չ ch,պ p,ջ j,ռ r,ս s,վ v,տ t,ր r,ց ts,ւ v,փ p,ք k,օ o,ֆ f,և ev'.split(',').map((x) => x.split(' ') as [string, string]));
const MAP = { ...CYR, ...GRE, ...GEO, ...ARM };
/** Letter-by-letter Latin form for alphabetic scripts. Returns null for scripts that need a dictionary (Han, Kana, Arabic...). */
export function transliterate(s: string): string | null {
  let out = '';
  for (const ch of s) {
    const low = ch.toLowerCase(), l = low in MAP ? low : low.normalize('NFD')[0]; // ά, ώ: accents carry no letter of their own
    if (l in MAP) { const t = MAP[l]; out += ch === low ? t : t.charAt(0).toUpperCase() + t.slice(1); }
    else if (/\p{Script=Latin}|[\p{N}\p{P}\p{S}\p{Z}\p{M}]/u.test(ch)) out += ch;
    else return null;
  }
  return out;
}
export const isLatin = (s: string) => !/[^\p{Script=Latin}\p{N}\p{P}\p{S}\p{Z}\p{M}]/u.test(s);

/** Pick a display name. `en` prefers English, then any romanisation, then the local name. */
export function pickName(n: Names, lang: string): string {
  if (lang === 'local') return n.local;
  if (n[lang]) return n[lang];
  if (lang === 'en' && !isLatin(n.local)) return n.latin ?? n['zh-Latn'] ?? n['ja-Latn'] ?? n['ko-Latn'] ?? transliterate(n.local) ?? n.local;
  return n.local;
}
/** Every folded form a person might type for this place. */
export function searchKeys(n: Names, extra: string[] = []): string[] {
  const all = new Set<string>();
  for (const v of [...Object.values(n), ...extra]) {
    if (!v) continue;
    all.add(fold(v));
    const t = transliterate(v);
    if (t) all.add(fold(t));
  }
  all.delete('');
  return [...all];
}
/** 0 = no match; higher is better. Exact > prefix > word prefix > substring > one-typo. */
export function matchScore(keys: string[], q: string): number {
  if (!q) return 0;
  let best = 0;
  for (const k of keys) {
    let s = 0;
    if (k === q) s = 100;
    else if (k.startsWith(q)) s = 80 - Math.min(20, k.length - q.length);
    else if (k.includes(' ' + q)) s = 55;
    else if (k.includes(q)) s = q.length > 1 || /[^a-z0-9]/.test(q) ? 40 : 0;
    else if (q.length >= 5 && k.split(' ').concat(k).some((w) => within1(w.slice(0, q.length + 1), q))) s = 15;
    if (s > best) best = s;
  }
  return best;
}
function within1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, e = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++e > 1) return false;
    if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
  }
  return e + (a.length - i) + (b.length - j) <= 1;
}

/**
 * Line names in open data often describe one direction of travel: "U1 Oberlaa <=> Leopoldau", "Ring (Clockwise)".
 * Keep the part that names the line. Returns null when nothing but the route is left.
 */
export function cleanLineName(name: string): string | null {
  const arrow = /<?[=-]+>|<[=-]+>?|[→←⇄⇆↔⇔⇒⟷]|\|\|/, dir = /clockwise|\b(north|south|east|west)bound\b|uhrzeiger|\bdirection\b|внутрен|внешн|\binternal?o?\b|\bexternal?o?\b|\bintern[eo]\b|\bextern[eo]\b|\b(inner|outer) (loop|rail)/i;
  let s = name.replace(/\(([^()]|\([^()]*\))*\)/g, (p) => (arrow.test(p) || dir.test(p) || /[^\s(]–[^\s)]/.test(p) ? ' ' : p));
  if (arrow.test(s)) { const i = s.search(/\s*[:：]\s/); const head = i > 0 ? s.slice(0, i) : ''; if (!head || arrow.test(head)) return null; s = head; }
  return s.replace(/[↺↻]/g, '').replace(/\s+/g, ' ').trim() || null;
}

/** "Track 1 (All Trains)" or "Platform 8-9" is the sign on a platform, not the name of a station. */
export const isPlatformSign = (s: string) => /^(platforms?|tracks?|gleise?|bahnsteig|voies?|quai|peron|andén|binario|spoor|plattform)\s+(?:[A-Z]?\d|[A-Z]\b)/i.test(s) || /^\d{1,2}$/.test(s);
