import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { unpackNetwork } from '../../src/core/pack.ts';
import { CoverageUpdatesSchema } from '../../src/core/coverage-updates.ts';
import { Router } from '../../src/core/routing.ts';
import { lineFeatures } from '../../src/app/map/geodata.ts';

const read = (f: string) => JSON.parse(readFileSync('data/' + f + '.json','utf8'));
it('reports this subset, never the full production inventory or external verification ledger', () => {
  const c = read('catalog'), audit = CoverageUpdatesSchema.parse(read('catalog/coverage-updates'));
  expect(audit.audit.totals.networks).toBe(c.length);
  expect(audit.audit.totals.openStations).toBe(c.reduce((n:number,e:{counts:{stations:number}})=>n+e.counts.stations,0));
  expect(audit.audit.totals.verification).toEqual({inventoried:c.length,sampled:0,verified:0,corrected:0,blocked:0});
  expect(c.length).toBeGreaterThan(0);
  expect(c.every((e:{timetable:boolean})=>!e.timetable)).toBe(true);
  expect(audit.changes).toHaveLength(0);
});
it('plans a journey and produces geographic rails from an included open-source sample', () => {
  const net=unpackNetwork(read('networks/aalborg')), g = read('geometry/aalborg');
  const route = new Router(net).plan(net.stations[0].id, net.stations[2].id);
  expect(route.journeys).not.toHaveLength(0);
  expect(lineFeatures(net,g,false,new Set()).features.length).toBeGreaterThan(0);
  expect(net.services.every(s=>!s.timetable)).toBe(true);
});
