// Masaüstü küresini (apps/desktop/src/renderer/orb.js) telefonda WebView içinde çalışacak tek bir HTML'e çevirir.
// Küre her platformda aynı kod: masaüstünde değişince bunu çalıştırın: npm run gen:orb -w @jarvis/mobile
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function buildOrbHtml(orbSource) {
  const js = orbSource.replace(/^export\s+/gm, '');
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>html,body{margin:0;height:100%;background:#030609;overflow:hidden;touch-action:none}canvas{display:block;width:100vw;height:100vh}</style>
</head><body><canvas id="orb"></canvas><script>
${js}
var __lvl = 0;
var orb = new Orb(document.getElementById('orb'), function () { return __lvl; });
orb.start();
window.setOrb = function (state, level) { orb.setState(state); __lvl = level || 0; };
window.pulseOrb = function () { orb.pulse(); };
</script></body></html>`;
}

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
export const ORB_SRC = here('../../desktop/src/renderer/orb.js');
export const OUT = here('../src/orb-html.generated.ts');

export function render() {
  const html = buildOrbHtml(readFileSync(ORB_SRC, 'utf8'));
  return `// OTOMATİK ÜRETİLDİ: scripts/gen-orb.mjs — elle değiştirmeyin.\nexport const ORB_HTML = ${JSON.stringify(html)};\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(OUT, render());
  console.log('orb-html.generated.ts yazıldı');
}
