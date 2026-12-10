#!/usr/bin/env node
// Blokun — gera o app como UM arquivo HTML autocontido (dist/index.html) + PWA para blokun.org.
// Sem bundler externo, sem dependências: um mini-empacotador de módulos ES (~80 linhas).
//
//   node scripts/build-standalone.mjs
//
// Como funciona: cada módulo vira uma função registrada num mapa; `import { a } from './x.js'`
// vira `const { a } = __require('src/x.js')`; `export function a` vira `function a` + retorno.
// CSS e bibliotecas vendorizadas são embutidos inline. A política de segurança (CSP) só permite
// os scripts deste build (por impressão digital SHA-256) e só os relays do Blokun.

import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..');
const ENTRY = 'src/main.js';
const OUT = join(ROOT, 'dist', 'blokun.html');

const modules = new Map(); // caminho → código transformado
const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe2a0"/><stop offset="1" stop-color="#f3a531"/></linearGradient><linearGradient id="l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c7832a"/><stop offset="1" stop-color="#7c4c12"/></linearGradient><linearGradient id="r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e29a34"/><stop offset="1" stop-color="#9c6216"/></linearGradient></defs><rect width="512" height="512" rx="112" fill="#07080b"/><g transform="translate(64 60) scale(6)"><path d="M32 5 L56 18.5 L32 32 L8 18.5 Z" fill="url(#t)"/><path d="M8 18.5 L32 32 L32 59 L8 45.5 Z" fill="url(#l)"/><path d="M32 32 L56 18.5 L56 45.5 L32 59 Z" fill="url(#r)"/><path d="M8 27.68 L32 41.18 L56 27.68 M8 36.59 L32 50.09 L56 36.59" fill="none" stroke="#07080b" stroke-width="1.9" stroke-linejoin="round"/></g></svg>`;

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
    return `const { ${binds.join(', ')} } = __require(${JSON.stringify(target)});`;
  });
  code = code.replace(EXPORT_DECL_RE, (_, kind, name) => { exportsList.push(name); return `${kind} ${name}`; });
  code = code.replace(EXPORT_LIST_RE, (_, names) => {
    for (const n of names.split(',').map((s) => s.trim()).filter(Boolean)) exportsList.push(n.split(/\s+as\s+/).pop());
    return '';
  });
  if (/^\s*(import|export)\s/m.test(code)) throw new Error(`Sintaxe de import/export não suportada em ${path}`);
  const unique = [...new Set(exportsList)];
  modules.set(path, `__define(${JSON.stringify(path)}, function () {\n${code}\nreturn { ${unique.join(', ')} };\n});`);
}

load(ENTRY);

const runtime = `(function () {
'use strict';
const __defs = new Map(), __cache = new Map();
function __define(p, f) { __defs.set(p, f); }
function __require(p) {
  if (!__cache.has(p)) { if (!__defs.has(p)) throw new Error('Módulo ausente: ' + p); __cache.set(p, __defs.get(p)()); }
  return __cache.get(p);
}
${[...modules.values()].join('\n\n')}
__require(${JSON.stringify(ENTRY)});
})();`;

const esc = (s) => s.replace(/<\/script/gi, '<\\/script');
let html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const css = readFileSync(join(ROOT, 'src/styles.css'), 'utf8');
html = html.replace(/<link rel="stylesheet" href="src\/styles.css" \/>/, () => `<style>\n${css}\n</style>`);
html = html.replace(/<script src="(src\/vendor\/[^"]+)"><\/script>/g, (_, p) => `<script>\n${esc(readFileSync(join(ROOT, p), 'utf8'))}\n</script>`);
html = html.replace(/<script type="module" src="src\/main.js"><\/script>/, () => `<script>\n${esc(runtime)}\n</script>`);
if (/src="src\/|href="src\//.test(html)) throw new Error('Sobrou referência a arquivo externo no HTML');
// CSP: impressão digital de cada <script> embutido + relays permitidos (lidos do código da rede)
const relays = [...readFileSync(join(ROOT, 'src/transport/nostr.js'), 'utf8').match(/export const RELAYS = \[([^\]]*)\]/)[1].matchAll(/'(wss:\/\/[^']+)'/g)].map((m) => m[1]);
const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
html = html.replace('__SCRIPT_HASHES__', hashes.join(' ')).replace('__RELAYS__', relays.join(' '));

// Deterministic source/build fingerprint; not the final self-referential file hash.
const buildId=createHash('sha256').update(html).digest('hex').slice(0,16);
html=html.replace('</head>', '<meta name="blokun-build" content="'+buildId+'" />\n</head>');
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, html);
const sha = createHash('sha256').update(html).digest('hex');
writeFileSync(OUT + '.sha256', `${sha}  blokun.html\n`);
// Versão PWA para hospedar (GitHub Pages): index.html + service worker + manifest.
writeFileSync(join(ROOT, 'dist', 'index.html'), html);
writeFileSync(join(ROOT, 'dist', 'sw.js'), `// Blokun service worker — guarda o app para abrir rápido e consultar sem internet.
const CACHE = 'blokun-${sha.slice(0, 12)}';
const BUILD = '${buildId}';
const SCOPE = self.registration.scope;
const INDEX = new URL('index.html', SCOPE).href;
const ASSETS = ['manifest.webmanifest', 'icon.svg'].map(name => new URL(name, SCOPE).href);
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const files = await Promise.all([INDEX, ...ASSETS].map(async url => {
    const source = new URL(url);
    source.searchParams.set('blokun-build', BUILD);
    const response = await fetch(source, { cache: 'no-store' });
    if (!response.ok || response.url !== source.href) throw Error('Arquivo público indisponível');
    return [url, response];
  }));
  const html = await files[0][1].clone().text();
  if (!html.includes('<meta name="blokun-build" content="' + BUILD + '" />')) throw Error('Versões da PWA divergentes');
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(([url, response]) => cache.put(url, response)));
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
  if (request.mode === 'navigate' && (url.href === INDEX || url.href === SCOPE)) e.respondWith(navigation(request));
  // Sharing the installed app uses the same verified copy as the manifest and icon.
  else if (url.href === INDEX || ASSETS.includes(url.href)) e.respondWith(caches.open(CACHE).then(c => c.match(request)).then(r => r || fetch(request)));
});
`);
writeFileSync(join(ROOT, 'dist', 'icon.svg'), ICON);
writeFileSync(join(ROOT, 'dist', 'CNAME'), 'blokun.org\n');
writeFileSync(join(ROOT, 'dist', 'manifest.webmanifest'), JSON.stringify({
  name: 'Blokun', short_name: 'Blokun', description: 'Dinheiro pós-quântico, bloco a bloco',
  start_url: './', display: 'standalone', background_color: '#07080b', theme_color: '#07080b',
  icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
}, null, 2));

console.log(`✓ ${relative(ROOT, OUT)} — ${(statSync(OUT).size / 1024).toFixed(0)} KB, ${modules.size} módulos`);
console.log(`  SHA-256: ${sha}`);
console.log('✓ dist/index.html + sw.js + manifest + CNAME blokun.org');
