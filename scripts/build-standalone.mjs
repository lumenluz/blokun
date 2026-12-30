#!/usr/bin/env node
// Blokun — gera o app como UM arquivo HTML autocontido (dist/index.html) + PWA para blokun.org.
// Sem bundler externo, sem dependências: um mini-empacotador de módulos ES (~80 linhas).
//
//   node scripts/build-standalone.mjs
//   node scripts/build-standalone.mjs --testnet  (prévia separada em sim/www/localization)
//
// Como funciona: cada módulo vira uma função registrada num mapa; `import { a } from './x.js'`
// vira `const { a } = __require('src/x.js')`; `export function a` vira `function a` + retorno.
// CSS e bibliotecas vendorizadas são embutidos inline. A política de segurança (CSP) só permite
// os scripts deste build (por impressão digital SHA-256) e só os relays do Blokun.

import { REGRA_POOL } from '../src/pool/regra.js';
import { readFileSync, writeFileSync, mkdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { ETIQUETAS_INICIO, paginas } from './paginas.mjs';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');
const ENTRY = 'src/main.js';
const testnet = process.argv.includes('--testnet');
const DIST = join(ROOT, testnet ? 'sim/www/localization' : 'dist');
const OUT = join(DIST, 'blokun.html');

const modules = new Map(); // caminho → código transformado
const exportados = new Map(), usados = []; // confere no fim: nome importado que não saiu do outro módulo viraria undefined sem aviso
const { logoSVG } = await import('../src/ui/brand.js');
const ICON = logoSVG(512);
const INSTALL_ICONS = [
  { src: 'nucleo-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: 'nucleo.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: 'icon-maskable.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
];
const PNG_ICONS = ['apple-touch-icon.png', ...INSTALL_ICONS.filter(icon => icon.type === 'image/png').map(icon => icon.src)];
const APP_ASSETS = ['manifest.webmanifest', 'icon.svg', 'icon-maskable.svg', ...PNG_ICONS];

const IMPORT_RE = /import\s*\{([\s\S]*?)\}\s*from\s*['"](.+?)['"];?/g;
const EXPORT_DECL_RE = /^export\s+(async\s+function|function|class|const|let)\s+([A-Za-z_$][\w$]*)/gm;
const EXPORT_LIST_RE = /^export\s*\{([^}]*)\};?\s*$/gm;

function load(path) {
  if (modules.has(path)) return;
  modules.set(path, null); // marca para evitar ciclos
  let code = readFileSync(join(ROOT, path), 'utf8');
  const exportsList = [];

  code = code.replace(IMPORT_RE, (_, names, spec) => {
    const target = posix.normalize(posix.join(posix.dirname(path), spec));
    load(target);
    const binds = names.split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/\s+as\s+/, ': '));
    for (const b of binds) usados.push([path, target, b.split(':')[0].trim()]);
    return `const { ${binds.join(', ')} } = __require(${JSON.stringify(target)});`;
  });
  code = code.replace(EXPORT_DECL_RE, (_, kind, name) => { exportsList.push(name); return `${kind} ${name}`; });
  code = code.replace(EXPORT_LIST_RE, (_, names) => {
    for (const n of names.split(',').map((s) => s.trim()).filter(Boolean)) exportsList.push(n.split(/\s+as\s+/).pop());
    return '';
  });
  if (/^\s*(import|export)\s/m.test(code)) throw new Error(`Sintaxe de import/export não suportada em ${path}`);
  const unique = [...new Set(exportsList)];
  exportados.set(path, new Set(unique));
  modules.set(path, `__define(${JSON.stringify(path)}, function () {\n${code}\nreturn { ${unique.join(', ')} };\n});`);
}

load(ENTRY);
for (const [de, alvo, nome] of usados) if (!exportados.get(alvo)?.has(nome)) throw new Error(`${de} importa ${nome}, que ${alvo} não exporta (um nome por export const)`);

const runtime = `(function () {
'use strict';
const __defs = new Map(), __cache = new Map();
function __define(p, f) { __defs.set(p, f); }
function __require(p) {
  if (!__cache.has(p)) { if (!__defs.has(p)) throw new Error('Módulo ausente: ' + p); __cache.set(p, __defs.get(p)()); }
  return __cache.get(p);
}
${[...modules.values()].join('\n\n')}
${testnet ? "globalThis.BLOKUN_TEST_NET = 'teste';" : ''}
__require(${JSON.stringify(ENTRY)});
})();`;

const esc = (s) => s.replace(/<\/script/gi, '<\\/script');
let html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const css = readFileSync(join(ROOT, 'src/styles.css'), 'utf8');
// Antes do estilo e do programa: buscadores e prévias de link leem só o começo da página.
html = html.replace(/ *<!-- ETIQUETAS -->/, () => testnet ? '' : ETIQUETAS_INICIO);
// O favicon também está no HTML que abre direto do arquivo baixado.
html = html.replace('href="icon.svg"', `href="data:image/svg+xml,${encodeURIComponent(ICON)}"`);
html = html.replace(/<link rel="stylesheet" href="src\/styles.css" \/>/, () => `<style>\n${css}\n</style>`);
html = html.replace(/<script src="(src\/vendor\/[^"]+)"><\/script>/g, (_, p) => `<script>\n${esc(readFileSync(join(ROOT, p), 'utf8'))}\n</script>`);
html = html.replace(/<script type="module" src="src\/main.js"><\/script>/, () => `<script>\n${esc(runtime)}\n</script>`);
if (/src="src\/|href="src\//.test(html)) throw new Error('Sobrou referência a arquivo externo no HTML');
// CSP: impressão digital de cada <script> embutido + relays permitidos (lidos do código da rede)
const relays = [...readFileSync(join(ROOT, 'src/transport/nostr.js'), 'utf8').match(/export const RELAYS = \[([^\]]*)\]/)[1].matchAll(/'(wss:\/\/[^']+)'/g)].map((m) => m[1]);
const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
html = html.replace('__SCRIPT_HASHES__', hashes.join(' ')).replace('__RELAYS__', relays.join(' '));

const poolZip = join(DIST, 'blokun-minerador-pool-windows-x64.zip');
if (!testnet && existsSync(poolZip)) {
  const poolHash = createHash('sha256').update(readFileSync(poolZip)).digest('hex');
  html = html.replace('</head>', '<meta name="blokun-pool-zip-sha256" content="' + poolHash + '" />\n</head>');
}
const linuxMiner = join(DIST, 'blokun-official-miner-linux-x64.tar.gz');
if (!testnet && existsSync(linuxMiner)) {
  const linuxHash = createHash('sha256').update(readFileSync(linuxMiner)).digest('hex');
  html = html.replace('</head>', '<meta name="blokun-linux-miner-sha256" content="' + linuxHash + '" />\n</head>');
}

// Deterministic source/build fingerprint; not the final self-referential file hash.
const buildId=createHash('sha256').update(html).digest('hex').slice(0,16);
html=html.replace('</head>', '<meta name="blokun-build" content="'+buildId+'" />\n</head>');
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, html);
const sha = createHash('sha256').update(html).digest('hex');
writeFileSync(OUT + '.sha256', `${sha}  blokun.html\n`);
// Versão PWA para hospedar (GitHub Pages): index.html + service worker + manifest.
writeFileSync(join(DIST, 'index.html'), html);
writeFileSync(join(DIST, 'version.json'), JSON.stringify({ build: buildId, regraPool: REGRA_POOL }) + '\n');
writeFileSync(join(DIST, 'sw.js'), `// Blokun service worker — guarda o app para abrir rápido e consultar sem internet.
const CACHE = 'blokun-${sha.slice(0, 12)}';
const BUILD = '${buildId}';
const SCOPE = self.registration.scope;
const INDEX = new URL('index.html', SCOPE).href;
const ASSETS = ${JSON.stringify(APP_ASSETS)}.map(name => new URL(name, SCOPE).href);
self.addEventListener('install', (e) => e.waitUntil((async () => {
  async function fetchAsset(url) {
    const source = new URL(url);
    source.searchParams.set('blokun-build', BUILD);
    const response = await fetch(source, { cache: 'no-store' });
    if (!response.ok || response.url !== source.href) throw Error('Arquivo público indisponível');
    return response;
  }
  const page = await fetchAsset(INDEX);
  const html = await page.clone().text();
  if (!html.includes('<meta name="blokun-build" content="' + BUILD + '" />')) throw Error('Versões da PWA divergentes');
  const cache = await caches.open(CACHE);
  await cache.put(INDEX, page);
  await Promise.all(ASSETS.map(async url => cache.put(url, await fetchAsset(url))));
  await self.skipWaiting();
})()));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(k => k !== CACHE && /^blokun-[a-f0-9]{12}$/.test(k)).map(k => caches.delete(k)));
  await self.clients.claim();
})()));
async function navigation(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(INDEX);
  if (cached && self.navigator.onLine === false) return localDocument(cached);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), cached ? 3500 : 15000);
  try {
    const response = await fetch(request, { cache: 'no-store', signal: controller.signal });
    if (response.status < 500 || !cached) return response;
  } catch (error) {
    if (!cached) throw error;
  } finally { clearTimeout(timeout); }
  return localDocument(cached);
}
function localDocument(response) {
  // A navegação é para a URL pedida. A cópia foi armazenada a partir de uma URL com versão.
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
self.addEventListener('fetch', (e) => {
  const request = e.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.hash = '';
  if (request.mode === 'navigate') {
    // Uma queda de rede entre a checagem e a navegação ainda abre a cópia local.
    url.searchParams.delete('blokun-update');
    if (url.href === INDEX || url.href === SCOPE) e.respondWith(navigation(request));
  // Sharing the installed app uses the same verified copy as the manifest and icon.
  } else if (url.href === INDEX || ASSETS.includes(url.href)) e.respondWith(caches.open(CACHE).then(c => c.match(request)).then(r => r || fetch(request)));
});
`);
writeFileSync(join(DIST, 'icon.svg'), ICON);
writeFileSync(join(DIST, 'icon-maskable.svg'), logoSVG(512, { tile: true }));
for (const name of PNG_ICONS) {
  writeFileSync(join(DIST, name), readFileSync(join(ROOT, 'src/assets', name)));
}
if (!testnet) {
  writeFileSync(join(DIST, 'CNAME'), 'blokun.org\n');
  for (const [nome, conteudo] of paginas()) {
    mkdirSync(dirname(join(DIST, nome)), { recursive: true });
    writeFileSync(join(DIST, nome), conteudo);
  }
}
writeFileSync(join(DIST, 'manifest.webmanifest'), JSON.stringify({
  name: testnet ? 'Blokun · Testnet' : 'Blokun', short_name: testnet ? 'Blokun Testnet' : 'Blokun', description: 'Dinheiro pós-quântico, bloco a bloco',
  start_url: './', display: 'standalone', background_color: '#07080b', theme_color: '#07080b',
  icons: INSTALL_ICONS,
}, null, 2));

console.log(`✓ ${relative(ROOT, OUT)} — ${(statSync(OUT).size / 1024).toFixed(0)} KB, ${modules.size} módulos`);
console.log(`  SHA-256: ${sha}`);
console.log('✓ ' + relative(ROOT, DIST) + '/index.html + sw.js + manifest' + (testnet ? ' · testnet' : ' + CNAME blokun.org'));
