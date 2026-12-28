/** Bundle the server and its two command-line tools into dist-server/, so that production needs Node and no node_modules. */
import { cpSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

rmSync('dist-server', { recursive: true, force: true });
await build({
  entryPoints: ['server/index.ts', 'server/admin.ts', 'server/backup.ts'], outdir: 'dist-server', bundle: true, splitting: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning', legalComments: 'none',
  // Some dependencies are CommonJS and call require().
  banner: { js: "import { createRequire as __nodeRequire } from 'node:module'; const require = __nodeRequire(import.meta.url);" },
});
cpSync('server/migrations', 'dist-server/migrations', { recursive: true });
