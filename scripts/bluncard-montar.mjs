// Junta o Bluncard num arquivo só, src/bluncard/pronto.js. O site não depende de instalar nada: o arquivo pronto vai no
// repositório, com a marca das fontes na primeira linha, e tests/bluncard.test.mjs acusa se alguém mudar uma fonte sem refazer.
//   npm i --no-save three@0.188.0 esbuild@0.28.2 && node scripts/bluncard-montar.mjs
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const D = new URL('../src/bluncard/', import.meta.url), UI = new URL('../src/ui/', import.meta.url), FORA = ['card-blokita.js', 'logo-paths.js', 'dom.js'];
export function marca() { const h = createHash('sha256'); for (const f of readdirSync(D).filter((f) => (f.endsWith('.js') || f.endsWith('.json')) && f !== 'pronto.js').sort()) h.update(f + '\0').update(readFileSync(new URL(f, D))); for (const f of FORA) h.update(f + '\0').update(readFileSync(new URL(f, UI))); return h.digest('hex'); }
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  // o card é o mesmo da Carteira; aqui ele leva só as palavras que usa, no idioma da página
  const { translations } = await import('../src/ui/language-catalog.js'), card = readFileSync(new URL('card-blokita.js', UI), 'utf8') + readFileSync(new URL('../src/monolito/motor.js', import.meta.url), 'utf8') + readFileSync(new URL('foco.js', D), 'utf8'), palavras = Object.fromEntries(translations.filter(([pt]) => card.includes(`'${pt}'`)).map(([pt, en]) => [pt, en]));
  const idioma = { name: 'idioma', setup(b) { b.onLoad({ filter: /src\/ui\/i18n\.js$/ }, () => ({ loader: 'js', contents: `const P=${JSON.stringify(palavras)};export const language=()=>document.documentElement.lang==='en'?'en':'pt-BR';export const t=(s,v={})=>((language()==='en'&&P[s])||s).replace(/\\{(\\w+)\\}/g,(_,k)=>v[k]??'');` })); } };
  const { build } = await import('esbuild'), r = await build({ plugins: [idioma], entryPoints: [new URL('jogo.js', D).pathname], bundle: true, minify: true, write: false, format: 'esm', target: 'es2022', charset: 'utf8', legalComments: 'none' });
  writeFileSync(new URL('pronto.js', D), `// fontes ${marca()} · three.js 0.188.0 (MIT, src/vendor/LICENSE-three.txt)\n${r.outputFiles[0].text}`); console.log('pronto.js', Math.round(r.outputFiles[0].text.length / 1024), 'KB');
}
