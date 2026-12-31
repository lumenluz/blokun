// O que buscadores e prévias de link recebem. O Google lê só os primeiros 2 MB de uma página e
// descarta o resto; o app passa disso, então o texto precisa vir antes do programa.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';

execFileSync(process.execPath, ['scripts/build-standalone.mjs'], { stdio: 'pipe' });
const LIMITE = 2 * 1024 * 1024;
const ler = (f) => (assert.ok(existsSync('dist/' + f), `falta ${f}`), readFileSync('dist/' + f));
const lido = (f) => ler(f).subarray(0, LIMITE).toString();
const texto = (html) => html.slice(html.indexOf('<body')).replace(/<(script|style)\b[\s\S]*?(<\/\1>|$)/g, ' ').replace(/<noscript>[\s\S]*?<\/noscript>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const meta = (html, nome) => html.match(new RegExp(`<meta (?:name|property)="${nome}" content="([^"]+)"`))?.[1];
const local = (url) => (assert.ok(url?.startsWith('https://blokun.org/'), `endereço completo: ${url}`), url.slice(19));

const casos = [['index.html', 'https://blokun.org/', 60], ['en/index.html', 'https://blokun.org/en/', 1500], ['pt/index.html', 'https://blokun.org/pt/', 1500],
  ['en/exhibition/index.html', 'https://blokun.org/en/exhibition/', 1200], ['pt/exposicao/index.html', 'https://blokun.org/pt/exposicao/', 1200],
  ['en/bluncard/index.html', 'https://blokun.org/en/bluncard/', 1200], ['pt/bluncard/index.html', 'https://blokun.org/pt/bluncard/', 1200]];
for (const [arquivo, endereco, minimo] of casos) {
  const html = lido(arquivo), t = texto(html);
  assert.ok(t.length >= minimo, `${arquivo}: o buscador recebe ${t.length} letras de texto, precisa de ${minimo}`);
  assert.equal((html.match(/<h1\b/g) || []).length, 1, `${arquivo}: um título principal`);
  assert.equal(html.match(/<link rel="canonical" href="([^"]+)"/)?.[1], endereco);
  for (const [lingua, url] of /bluncard/.test(arquivo) ? [['en', 'en/bluncard/'], ['pt', 'pt/bluncard/'], ['x-default', 'en/bluncard/']] : /exposicao|exhibition/.test(arquivo) ? [['en', 'en/exhibition/'], ['pt', 'pt/exposicao/'], ['x-default', 'en/exhibition/']] : [['en', 'en/'], ['pt', 'pt/'], ['x-default', '']])
    assert.ok(html.includes(`<link rel="alternate" hreflang="${lingua}" href="https://blokun.org/${url}" />`), `${arquivo}: ${lingua}`);
  assert.ok(meta(html, 'description').length <= 165, `${arquivo}: descrição curta`);
  // WhatsApp, Telegram e X leem só o começo da página.
  const comeco = html.slice(0, 8192);
  for (const p of ['og:title', 'og:description', 'og:url', 'og:image', 'og:image:alt', 'twitter:card']) assert.ok(meta(comeco, p), `${arquivo}: ${p} no começo`);
  assert.equal(meta(html, 'og:url'), endereco);
  const imagem = local(meta(html, 'og:image')), bytes = ler(imagem);
  assert.ok(bytes.length < 300_000, `${imagem}: ${bytes.length} bytes`);
  assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff], 'prévia em JPEG');
  for (const [, href] of html.matchAll(/(?:href|src)="\/([^"#]*)[^"]*"/g)) {
    const f = href === '' || href.endsWith('/') ? href + 'index.html' : href;
    assert.ok(existsSync('dist/' + f), `${arquivo}: link quebrado /${href}`);
  }
  console.log(`  ✓ ${arquivo}: ${t.length} letras de texto dentro do que o Google lê`);
}

// As páginas de apresentação não rodam programa nem falam com ninguém.
for (const f of ['en/index.html', 'pt/index.html']) {
  const html = ler(f).toString();
  assert.ok(statSync('dist/' + f).size < 60_000, `${f}: leve`);
  assert.ok(/Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'"/.test(html));
  assert.ok(!/<script(?! type="application\/ld\+json")|\son\w+="/.test(html), `${f}: sem programa`);
  for (const [, j] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(j);
}

const mapa = ler('sitemap.xml').toString();
assert.deepEqual([...mapa.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), casos.map((c) => c[1]));
assert.ok(ler('robots.txt').toString().includes('Sitemap: https://blokun.org/sitemap.xml'));
assert.ok(!/Disallow: \/\S*/.test(ler('robots.txt').toString()));

// O app instalado continua cuidando só da própria página: as novas passam direto.
const sw = ler('sw.js').toString();
assert.ok(!sw.includes('/en/') && !sw.includes('og-'), 'a carteira não guarda as páginas de apresentação');
console.log('  ✓ mapa, robôs e carteira instalada');
