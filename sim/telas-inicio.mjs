// A tela inicial em computador, celular e paisagem, parada e minerando. Uso: npm run build && node sim/telas-inicio.mjs [pasta das imagens]
Object.assign(process.env, { BLOKUN_TEST_GENESIS: '1796860800', BLOKUN_TEST_POW: 'sha256' });
import assert from 'node:assert/strict'; import http from 'node:http'; import { mkdirSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs'; import { extname, join } from 'node:path'; import { fileURLToPath } from 'node:url';
const { chromium } = await import('playwright'), { startRelay } = await import('./relay-local.mjs'), { buildSim } = await import('./build-sim.mjs');
const fotos = process.argv[2] ?? '/tmp/telas-inicio', PORTA = 7700 + Math.floor(Math.random() * 90); mkdirSync(fotos, { recursive: true });
const relay = await startRelay(PORTA, { livre: true }), www = fileURLToPath(buildSim(relay.url)), f = join(www, 'index.html');
{ let s = readFileSync(f, 'utf8'); const alvo = /!!\(miner\.running&&miner\.workers\?\.length\)/g; assert.ok(s.match(alvo)?.length >= 2, 'ponto de teste da mineração'); s = s.replace(alvo, '!!(globalThis.fingirMinerar||(miner.running&&miner.workers?.length))'); for (const n of ['blokun-pool-zip-sha256', 'blokun-linux-miner-sha256']) if (!new RegExp(`<meta name="${n}" content="[0-9a-f]{64}"`).test(s)) s = s.replace('</head>', () => `<meta name="${n}" content="${'ab'.repeat(32)}"></head>`); writeFileSync(f, s); }
const server = http.createServer((q, r) => { const p = join(www, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0])); if (!existsSync(p) || statSync(p).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml' }[extname(p)] || 'application/octet-stream' }); r.end(readFileSync(p)); }).listen(PORTA + 100);
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), espera = (ms) => new Promise((r) => setTimeout(r, ms)), erros = [];
for (const [nome, width, height, dsf, reducedMotion] of [['computador', 1440, 709, 1], ['grande', 1920, 1080, 1], ['celular', 390, 844, 2], ['pequeno', 360, 640, 2], ['paisagem', 844, 390, 2], ['sem-movimento', 390, 844, 1, 'reduce']]) {
  const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: dsf, reducedMotion }), p = await ctx.newPage(); p.on('pageerror', (e) => erros.push(`${nome}: ${e.message}`));
  await ctx.addInitScript(() => Object.assign(globalThis, { BLOKUN_TEST_GENESIS: 1796860800, BLOKUN_TEST_POW: 'sha256' }));
  await p.goto(`http://localhost:${PORTA + 100}/`); await espera(1200); await p.getByRole('button', { name: 'Criar carteira nova' }).click(); await espera(1200);
  for (let k = 0; k < 2; k++) { for (const d of '123456') await p.keyboard.press(d); await espera(1500); } await p.getByRole('button', { name: 'Anotei no papel' }).click(); await espera(900);
  await p.locator('.wallet-close').first().click().catch(() => {}); await espera(1200); await p.screenshot({ path: join(fotos, nome + '-parada.png') });
  await p.evaluate(() => { globalThis.fingirMinerar = true; }); await espera(2600); await p.screenshot({ path: join(fotos, nome + '-minerando.png') });
  // nada por cima de nada: atalhos, botões e aviso não se cruzam nem saem da tela
  const r = await p.evaluate(() => Object.fromEntries(['.universe-mining-actions', '.universe-dock', '.universe-tools', '.universe-hero-brand', '.universe-miner-shortcuts', '.risk-chip'].map((s) => { const e = document.querySelector(s), q = e?.getBoundingClientRect(); return [s, e && !e.hidden && q.width ? [q.left, q.top, q.right, q.bottom].map(Math.round) : null]; })));
  const cruza = (a, c) => a && c && a[0] < c[2] && c[0] < a[2] && a[1] < c[3] && c[1] < a[3]; console.log(nome, JSON.stringify(r)); assert.ok(!cruza(r['.universe-mining-actions'], r['.universe-dock']), `${nome}: atalhos sobre os botões`); assert.ok(!cruza(r['.universe-mining-actions'], r['.universe-tools']), `${nome}: atalhos sobre o menu`);
  assert.ok(!cruza(r['.universe-miner-shortcuts'], r['.risk-chip']), `${nome}: atalhos sobre o medidor`);
  const q = await p.evaluate(() => new Promise((fim) => { let n = 0; const t0 = performance.now(), a = () => { n++; performance.now() - t0 < 2000 ? requestAnimationFrame(a) : fim(Math.round(n / 2)); }; requestAnimationFrame(a); })); console.log(`  ${q} quadros por segundo`);
  await ctx.close();
}
assert.deepEqual(erros, []); console.log('✓ tela inicial em 6 tamanhos, sem erro e sem sobreposição · imagens em ' + fotos); await b.close(); server.close(); relay.stop?.(); process.exit();
