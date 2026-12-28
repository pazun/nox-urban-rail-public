import 'maplibre-gl/dist/maplibre-gl.css';
import rtlUrl from 'rtl-text-plugin.js?url';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

maplibregl.setWorkerUrl(workerUrl);
if (maplibregl.getRTLTextPluginStatus() === 'unavailable') maplibregl.setRTLTextPlugin(new URL(rtlUrl, location.href).href, true).catch(() => { /* Arabic and Hebrew labels stay unshaped */ });
export { maplibregl };
export const hasWebGL = () => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } };
