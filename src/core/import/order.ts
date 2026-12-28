/** The fewest trips that together use every link of a line. A train that skips stops runs along links that are there already, so it adds none. */
export function coverTrips(trips: { stations: string[]; trips: number }[], metres: (a: string, b: string) => number, given: string[][] = []): string[][] {
  const next = new Map<string, Set<string>>(), add: string[][] = [];
  const link = (l: string[]) => l.slice(1).forEach((x, i) => next.set(l[i], (next.get(l[i]) ?? new Set()).add(x)));
  const along = (a: string, b: string) => { const limit = metres(a, b) * 1.6 + 500, best = new Map([[a, 0]]), open = [a]; while (open.length) { const u = open.shift()!; for (const v of next.get(u) ?? []) { const d = best.get(u)! + metres(u, v); if (d <= limit && d < (best.get(v) ?? Infinity)) { best.set(v, d); open.push(v); } } } return best.has(b); };
  given.forEach(link);
  for (const t of [...trips].filter((x) => x.trips >= 2).sort((a, b) => b.stations.length - a.stations.length || b.trips - a.trips)) { if (add.length > 11) break; if (t.stations.length < 2 || t.stations.slice(1).every((x, i) => along(t.stations[i], x))) continue; add.push(t.stations); link(t.stations); }
  return add;
}

/**
 * Finds variants of a line whose stops are listed in an order that no train of the operator follows, and gives the operator's
 * order. A variant is wrong when two neighbours in its list are both stops of the operator's trains, but never neighbours there.
 * Nothing is changed when a stop would be lost.
 */
export function trueOrder(ours: { stations: string[]; /** An operator's trip runs exactly like this. */ runs: boolean }[], trips: { stations: string[]; trips: number }[], metres: (a: string, b: string) => number): { drop: string[]; add: string[][] } | null {
  const pairs = new Set(trips.flatMap((t) => t.stations.slice(1).flatMap((x, i) => [`${t.stations[i]}|${x}`, `${x}|${t.stations[i]}`]))), known = new Set(trips.flatMap((t) => t.stations));
  const wrong = ours.filter((s) => !s.runs && s.stations.slice(1).some((x, i) => known.has(x) && known.has(s.stations[i]) && !pairs.has(`${s.stations[i]}|${x}`))); if (!wrong.length) return null;
  const add = coverTrips(trips.filter((x) => x.stations.length > 2), metres, ours.filter((s) => !wrong.includes(s)).map((s) => s.stations));
  const left = new Set([...ours.filter((s) => !wrong.includes(s)).flatMap((s) => s.stations), ...add.flat()]);
  if (wrong.some((s) => s.stations.some((x) => !left.has(x)))) return null;
  return { drop: wrong.map((s) => s.stations.join('>')), add };
}
