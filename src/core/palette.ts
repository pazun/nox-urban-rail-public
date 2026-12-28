/** Colours for lines whose operator colour is unknown. Chosen to stay apart from each other in both themes. */
export const ASSIGNED = ['#0f3f93', '#d6336c', '#2b8a3e', '#e8590c', '#7048e8', '#0c8599', '#a06000', '#c2255c', '#1c7ed6', '#5c940d', '#862e9c', '#495057'];
/** Eighteen hues for networks that publish no line colours, spaced so that neighbours in the list never look alike. */
const SPREAD = ['#1c6dd0', '#d62f3a', '#1f9148', '#ee8a12', '#7b3fb5', '#0a97a6', '#c2417f', '#8a5a2b', '#5a9e1f', '#2b3f8f', '#e2622b', '#4d5a66', '#d4a514', '#9c1f3f', '#2f7f74', '#a06fd6', '#6b7d1c', '#ec6d9a'];
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
/** Perceived difference between two colours, 0 to about 765 ("redmean"). */
export function colorGap(a: string, b: string): number { const [r, g, u] = rgb(a), [x, y, z] = rgb(b), m = (r + x) / 2; return Math.sqrt((2 + m / 256) * (r - x) ** 2 + 4 * (g - y) ** 2 + (2 + (255 - m) / 256) * (u - z) ** 2); }
/** Colours for the lines in `todo`, chosen so that lines sharing track or stops stay easy to tell apart. */
export function assignColors(todo: string[], near: (id: string) => Map<string, number>, known: Map<string, string>): Map<string, string> {
  const out = new Map<string, string>(), used = new Map<string, number>(), order = [...todo].sort((a, b) => [...near(b).values()].reduce((s, x) => s + x, 0) - [...near(a).values()].reduce((s, x) => s + x, 0) || (a < b ? -1 : 1));
  for (const c of known.values()) used.set(c, 1);
  for (const id of order) {
    let best = SPREAD[0], bs = Infinity;
    SPREAD.forEach((c, i) => { let s = (used.get(c) ?? 0) * 3 + i * 0.01; for (const [o, w] of near(id)) { const k = out.get(o) ?? known.get(o); if (k) s += w * Math.max(0, 1 - colorGap(c, k) / 230) * 10; } if (s < bs) { bs = s; best = c; } });
    out.set(id, best); used.set(best, (used.get(best) ?? 0) + 1);
  }
  return out;
}
const lum = (h: string) => {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
export const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Text colour that reads best on a line badge. */
export const inkOn = (bg: string) => (contrast(bg, '#ffffff') >= 3 || contrast(bg, '#ffffff') >= contrast(bg, '#262523') ? '#ffffff' : '#262523');
/** Line colour adjusted for the background it is drawn on: very pale lines darken on paper, very dark lines lighten at night. */
export function onCanvas(h: string, dark: boolean): string {
  const bg = dark ? '#191817' : '#ffffff';
  let c = h;
  for (let i = 0; i < 8 && contrast(c, bg) < (dark ? 1.9 : 1.35); i++) c = mix(c, dark ? '#ffffff' : '#262523', 0.12);
  return c;
}
export function mix(a: string, b: string, t: number): string {
  const f = (i: number) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0');
  return '#' + f(1) + f(3) + f(5);
}
