// Ana süreç, köprü (preload) ve arayüzü esbuild ile paketler. Çekirdek ve yetenekler pakete gömülür.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/renderer', { recursive: true });
const common = { bundle: true, sourcemap: 'linked', target: 'es2022', logLevel: 'warning', legalComments: 'none' };
await build({ ...common, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs', platform: 'node', format: 'cjs', external: ['electron', 'electron-updater', 'bufferutil', 'utf-8-validate'] });
await build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.cjs', platform: 'node', format: 'cjs', external: ['electron'] });
await build({ ...common, entryPoints: ['src/renderer/app.ts'], outfile: 'dist/renderer/app.js', platform: 'browser', format: 'esm' });
for (const f of ['index.html', 'style.css', 'clap-worklet.js']) cpSync(`src/renderer/${f}`, `dist/renderer/${f}`);
console.log('✓ derlendi → dist/');
