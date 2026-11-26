import { build } from 'esbuild';
import { cpSync, readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
// Bundle our own workspace code (incl. @stocksprout/shared TS sources);
// keep third-party dependencies external (installed in the container).
const external = Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@stocksprout/'));

await build({
  entryPoints: ['src/server.ts'],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  outfile: 'dist/server.js',
  sourcemap: true,
  external,
});
cpSync('src/db/migrations', 'dist/migrations', { recursive: true });
console.log('API built to dist/');
