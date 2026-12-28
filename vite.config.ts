import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: [
    { find: '@core', replacement: fileURLToPath(new URL('./src/core', import.meta.url)) },
    // The package hides this file behind its exports map, and MapLibre needs its URL.
    { find: /^rtl-text-plugin\.js/, replacement: fileURLToPath(new URL('./node_modules/@mapbox/mapbox-gl-rtl-text/dist/mapbox-gl-rtl-text.js', import.meta.url)) },
  ] },
  optimizeDeps: { exclude: ['maplibre-gl'] },
  worker: { format: 'es' },
  server: { port: 5283, proxy: { '/api': 'http://127.0.0.1:8897' } },
  build: { target: 'es2023', chunkSizeWarningLimit: 1200 },
});
