import cyr from '@fontsource-variable/sofia-sans-semi-condensed/files/sofia-sans-semi-condensed-cyrillic-wght-normal.woff2?url';
import ext from '@fontsource-variable/sofia-sans-semi-condensed/files/sofia-sans-semi-condensed-latin-ext-wght-normal.woff2?url';
import lat from '@fontsource-variable/sofia-sans-semi-condensed/files/sofia-sans-semi-condensed-latin-wght-normal.woff2?url';
import { sceneToSvg } from '@core/layout/export.ts';
import type { Bundle } from '@core/schema.ts';
import { pickName } from '@core/text.ts';

function save(blob: Blob, name: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30_000); }
export const exportJson = (b: Bundle) => save(new Blob([JSON.stringify(b, null, 1)], { type: 'application/json' }), `${b.network.id}.nox.json`);
export const credit = (b: Bundle) => { const osm = b.network.sources.some((s) => /openstreetmap/i.test(`${s.id} ${s.title}`)); return `Nox Urban Rail${osm ? '. Data © OpenStreetMap contributors, ODbL' : b.network.sources.length ? `. Data: ${b.network.sources.map((s) => s.title).slice(0, 3).join(', ')}` : ''}`; };
/** The file carries its own font, so it looks the same in any viewer. */
async function svg(b: Bundle, o: { lang: string; dark: boolean }): Promise<string> {
  const face = await Promise.all([[lat, 'U+0000-00FF,U+2000-206F,U+20AC'], [ext, 'U+0100-02BA,U+1E00-1EFF'], [cyr, 'U+0400-052F']].map(async ([u, r]) => { const d = new Uint8Array(await (await fetch(u)).arrayBuffer()); let s = ''; for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192)); return `@font-face{font-family:'Sofia Sans Semi Condensed';font-weight:1 1000;src:url(data:font/woff2;base64,${btoa(s)}) format('woff2');unicode-range:${r}}`; }));
  return sceneToSvg(b.network, b.layout, { ...o, title: pickName(b.network.city, o.lang), credit: credit(b) }).replace(/^(<svg[^>]*>)/, (m) => `${m}<style>${face.join('')}</style>`);
}
export const exportSvg = async (b: Bundle, o: { lang: string; dark: boolean }) => save(new Blob([await svg(b, o)], { type: 'image/svg+xml' }), `${b.network.id}.svg`);
export async function exportPng(b: Bundle, o: { lang: string; dark: boolean }, scale = 2) {
  const text = await svg(b, o), url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' })), img = new Image();
  try {
    img.src = url; await img.decode(); await new Promise((r) => setTimeout(r, 120)); // the embedded font settles after decoding
    // Browsers refuse very large canvases, so big networks get a smaller scale.
    const k = Math.min(scale, 12_000 / Math.max(img.width, img.height), Math.sqrt(100e6 / (img.width * img.height))), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png')); if (!blob) throw new Error('This browser could not draw the image. Export SVG instead.');
    save(blob, `${b.network.id}.png`);
  } finally { URL.revokeObjectURL(url); }
}
