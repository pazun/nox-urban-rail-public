/** RFC 4180 CSV: quoted fields, embedded newlines, BOM, and semicolon or tab files from spreadsheets. */
export function parseCsv(text: string): Record<string, string>[] {
  const t = text.replace(/^\ufeff/, '');
  const nl = t.indexOf('\n'), first = nl < 0 ? t : t.slice(0, nl);
  const sep = [',', ';', '\t'].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  const head = (rows.shift() ?? []).map((h) => h.trim());
  return rows.filter((r) => r.some((c) => c.trim() !== '')).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
export function splitCsvLine(l: string): string[] {
  if (!l.includes('"')) return l.split(',');
  const out: string[] = []; let cell = '', q = false;
  for (let i = 0; i < l.length; i++) { const c = l[i]; if (q) { if (c === '"') { if (l[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cell); cell = ''; } else cell += c; }
  out.push(cell); return out;
}
export function gtfsTime(s: string): number | null { const m = /^\s*(\d{1,3}):(\d\d)(?::(\d\d))?\s*$/.exec(s ?? ''); return m ? +m[1] * 3600 + +m[2] * 60 + +(m[3] ?? 0) : null; }
