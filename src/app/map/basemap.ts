/** Our own quiet base map on OpenFreeMap vector tiles (OpenMapTiles schema, OpenStreetMap data, no key needed). */
import type { StyleSpecification } from 'maplibre-gl';

export const PALETTE = {
  light: { land: '#f5f5f2', green: '#e5ecdd', water: '#cfdce2', building: '#ebeae5', road: '#ffffff', major: '#ffffff', edge: '#e2e1da', rail: '#cfcdc5', border: '#bbb9af', text: '#67665f', halo: '#ffffff', waterText: '#5b7c8b' },
  dark: { land: '#232220', green: '#262b20', water: '#14181a', building: '#2b2a27', road: '#393834', major: '#45443f', edge: '#2a2926', rail: '#4b4a44', border: '#57564f', text: '#a5a39a', halo: '#191817', waterText: '#7d949d' },
};
export const FONTS = { regular: ['Noto Sans Regular'], bold: ['Noto Sans Bold'] };
export const CREDIT = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';

export function basemap(dark: boolean, world = false): StyleSpecification {
  const c = dark ? PALETTE.dark : PALETTE.light, name: any = ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']];
  const road = (id: string, cls: string[], color: string, w: number, minzoom: number): any => ({ id, type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom, filter: ['match', ['get', 'class'], cls, true, false], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-opacity': world ? 1 : 0.66, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], minzoom, w * 0.25, 13, w, 17, w * 6] } });
  return {
    version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: CREDIT } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      ...(world ? [] : [
        { id: 'green', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['match', ['get', 'class'], ['wood', 'grass'], true, false], paint: { 'fill-color': c.green, 'fill-opacity': 0.7 } },
        { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: { 'fill-color': c.green } },
      ] as any[]),
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': c.water } },
      ...(world ? [] : [
        { id: 'river', type: 'line', source: 'omt', 'source-layer': 'waterway', minzoom: 9, paint: { 'line-color': c.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 16, 5] } },
        { id: 'building', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': c.building } },
        road('road-edge', ['primary', 'secondary', 'trunk', 'motorway'], c.edge, 3.4, 9),
        road('road-small', ['minor', 'service', 'tertiary'], c.road, 1.4, 12.5),
        road('road-main', ['primary', 'secondary', 'trunk', 'motorway'], c.major, 2.2, 9),
        { id: 'rail', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 11, filter: ['==', ['get', 'class'], 'rail'], paint: { 'line-color': c.rail, 'line-width': 1 } },
      ] as any[]),
      { id: 'border', type: 'line', source: 'omt', 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': c.border, 'line-width': 0.8 } },
      ...(world ? [] : [
        { id: 'water-name', type: 'symbol', source: 'omt', 'source-layer': 'water_name', layout: { 'text-field': name, 'text-font': FONTS.regular, 'text-size': 11 }, paint: { 'text-color': c.waterText, 'text-halo-color': c.water, 'text-halo-width': 1 } },
        { id: 'place', type: 'symbol', source: 'omt', 'source-layer': 'place', filter: ['match', ['get', 'class'], ['suburb', 'town', 'city', 'village'], true, false], layout: { 'text-field': name, 'text-font': FONTS.regular, 'text-size': ['match', ['get', 'class'], 'city', 15, 'town', 12.5, 11], 'text-max-width': 7 }, paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.2 } },
      ] as any[]),
    ],
  };
}
