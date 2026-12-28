import type { Line, NetworkDoc } from './schema.ts';

// Reviewed passenger corridors only. Never infer through-running from proximity or colour.
// https://jtys.sz.gov.cn/jtzx/wycx/dtcx/dtxl/content/post_12601089.html
const corridors: Record<string, Record<string, string>> = {
  shenzhen: { '2': '2-8', '8': '2-8' },
};

export function throughLine(net: NetworkDoc, line: Line) {
  const id = corridors[net.id]?.[line.id];
  if (!id || line.status !== 'open') return;
  const full = net.lines.find(l => l.id === id && l.status === 'open' && l.operatorId === line.operatorId);
  if (!full) return;
  const paths = (key: string) => net.services.filter(s => s.status === 'open' && s.lineId === key).map(s => s.stations);
  const parts = paths(line.id), runs = paths(id);
  if (parts.length && parts.every(p => runs.some(r => r.length > p.length &&
    r.some((x,i) => x === p[0] && p.every((y,j) => r[i+j] === y))))) return full;
}
