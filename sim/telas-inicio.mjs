// A tela inicial em computador, celular e paisagem, parada e minerando. Uso: npm run build && node sim/telas-inicio.mjs [pasta das imagens]
Object.assign(process.env, { BLOKUN_TEST_GENESIS: '1796860800', BLOKUN_TEST_POW: 'sha256' });
import assert from 'node:assert/strict'; import http from 'node:http'; import { mkdirSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs'; import { extname, join } from 'node:path'; import { fileURLToPath } from 'node:url';
const { chromium } = await import('playwright'), { startRelay } = await import('./relay-local.mjs'), { buildSim } = await import('./build-sim.mjs');
const fotos = process.argv[2] ?? '/tmp/telas-inicio', PORTA = 7700 + Math.floor(Math.random() * 90); mkdirSync(fotos, { recursive: true });
const relay = await startRelay(PORTA, { livre: true }), www = fileURLToPath(buildSim(relay.url)), f = join(www, 'index.html');
{ let s = readFileSync(f, 'utf8'); const alvo = /!!\(miner\.running&&miner\.workers\?\.length\)/g; assert.ok(s.match(alvo)?.length >= 2, 'ponto de teste da mineração'); s = s.replace(alvo, '!!(globalThis.fingirMinerar||(miner.running&&miner.workers?.length))'); for (const n of ['blokun-pool-zip-sha256', 'blokun-linux-miner-sha256']) if (!new RegExp(`<meta name="${n}" content="[0-9a-f]{64}"`).test(s)) s = s.replace('</head>', () => `<meta name="${n}" content="${'ab'.repeat(32)}"></head>`); writeFileSync(f, s); }
const server = http.createServer((q, r) => { const p = join(www, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0])); if (!existsSync(p) || statSync(p).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml' }[extname(p)] || 'application/octet-stream' }); r.end(readFileSync(p)); }).listen(PORTA + 100);
const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), espera = (ms) => new Promise((r) => setTimeout(r, ms)), erros = [];
for (const [nome, width, height, dsf, reducedMotion] of [['computador', 1440, 709, 1], ['grande', 1912, 856, 1], ['notebook', 1280, 600, 1], ['celular', 390, 844, 2], ['pequeno', 360, 640, 2], ['paisagem', 844, 390, 2], ['sem-movimento', 390, 844, 1, 'reduce']]) {
  const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: dsf, reducedMotion }), p = await ctx.newPage(); p.on('pageerror', (e) => erros.push(`${nome}: ${e.message}`));
  await ctx.addInitScript(() => Object.assign(globalThis, { BLOKUN_TEST_GENESIS: 1796860800, BLOKUN_TEST_POW: 'sha256' }));
  await p.goto(`http://localhost:${PORTA + 100}/`); await espera(1200); await p.getByRole('button', { name: 'Criar carteira nova' }).click(); await espera(1200);
  for (let k = 0; k < 2; k++) { for (const d of '123456') await p.keyboard.press(d); await espera(1500); } await p.getByRole('button', { name: 'Anotei no papel' }).click(); await espera(900);
  await p.locator('.wallet-close').first().click().catch(() => {}); await espera(1200); await p.screenshot({ path: join(fotos, nome + '-parada.png') });
  await p.evaluate(() => { globalThis.fingirMinerar = true; }); await espera(2600); await p.screenshot({ path: join(fotos, nome + '-minerando.png') });
  // nada por cima de nada: atalhos, botões e aviso não se cruzam nem saem da tela
  const r = await p.evaluate(() => Object.fromEntries(['.universe-mining-actions', '.universe-dock', '.universe-tools', '.universe-hero-brand', '.universe-miner-shortcuts', '.universe-mine-state', '.risk-chip'].map((s) => { const e = document.querySelector(s), q = e?.getBoundingClientRect(); return [s, e && !e.hidden && q.width ? [q.left, q.top, q.right, q.bottom].map(Math.round) : null]; })));
  const cruza = (a, c) => a && c && a[0] < c[2] && c[0] < a[2] && a[1] < c[3] && c[1] < a[3]; console.log(nome, JSON.stringify(r)); assert.ok(!cruza(r['.universe-mining-actions'], r['.universe-dock']), `${nome}: atalhos sobre os botões`); for (const parte of ['.universe-mine-state', '.universe-miner-shortcuts']) assert.ok(!cruza(r[parte], r['.universe-tools']), `${nome}: ${parte} sobre o menu`); { const q = r['.universe-miner-shortcuts']; if (q && width < 768) assert.ok(Math.abs((q[0] + q[2]) / 2 - width / 2) <= 2, `${nome}: atalhos fora do centro`); }
  assert.ok(!cruza(r['.universe-miner-shortcuts'], r['.risk-chip']), `${nome}: atalhos sobre o medidor`);
  const desktop = width >= 768 && height > 470;
  const marca = await p.locator('.universe-canvas').evaluate((canvas) => {
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    const escala = height / canvas.clientHeight;
    let topo = height, base = -1, fora = 0, fundo = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const alfa = pixels[(y * width + x) * 4 + 3];
        if (alfa >= 32 && (x < width * .1 || x > width * .9)) fundo++;
        if (alfa < 240) continue;
        topo = Math.min(topo, y);
        base = y;
        if (Math.abs(x - width / 2) > 150 * escala) fora++;
      }
    }
    return { altura: (base - topo + 1) / escala, fora, fundo };
  });
  if (desktop) {
    assert.ok(marca.altura >= 180 && marca.altura <= 262, `${nome}: marca com ${marca.altura}px`);
    assert.equal(marca.fora, 0, `${nome}: elementos opacos fora da marca central`);
    assert.ok(marca.fundo > 0, `${nome}: os blocos animados do fundo aparecem nas bordas`);
    const status = r['.universe-mine-state'], atalhos = r['.universe-miner-shortcuts'];
    assert.ok(status && atalhos, `${nome}: status e atalhos visíveis`);
    assert.ok(Math.abs(atalhos[1] - status[3] - 24) <= 2, `${nome}: distância do status aos atalhos`);
  } else {
    assert.equal(marca.fundo, 0, `${nome}: as bordas do fundo ficam livres no celular`);
  }
  const q = await p.evaluate(() => new Promise((fim) => { let n = 0; const t0 = performance.now(), a = () => { n++; performance.now() - t0 < 2000 ? requestAnimationFrame(a) : fim(Math.round(n / 2)); }; requestAnimationFrame(a); })); console.log(`  ${q} quadros por segundo`);
  // com o aviso de minerador antigo: inteiro na tela, fora dos botões, do menu e do rodapé
  await p.evaluate(() => { globalThis.fingirMinerar = false; const k = 'blokun.keys.blokun-1', e = JSON.parse(localStorage.getItem(k)); e.pcMiningAddresses = ['x']; delete e.pcMinerRegra; localStorage.setItem(k, JSON.stringify(e)); }); await p.reload(); await espera(1200); await p.getByRole('button', { name: /^entrar$/i }).click(); await espera(1200);
  for (const d of '123456') await p.keyboard.press(d); await espera(2200); await p.locator('.wallet-close').first().click({ timeout: 800 }).catch(() => {}); await espera(1500); await p.screenshot({ path: join(fotos, nome + '-aviso.png') });
  const a = await p.evaluate(() => ['.miner-update', '.universe-dock', '.universe-tools', '.risk-chip'].map((s) => { const e = document.querySelector(s), q = e.getBoundingClientRect(); return e.hidden || !q.width ? null : [q.left, q.top, q.right, q.bottom].map(Math.round); })); console.log('  aviso', JSON.stringify(a));
  if (height > 480) { assert.ok(a[0], `${nome}: o aviso aparece`); for (const x of a.slice(1)) assert.ok(!cruza(a[0], x), `${nome}: aviso encoberto`); assert.ok(a[0][0] >= 0 && a[0][2] <= width); }
  await ctx.close();
}
assert.deepEqual(erros, []); console.log('✓ tela inicial em 6 tamanhos, sem erro e sem sobreposição · imagens em ' + fotos); await b.close(); server.close(); relay.stop?.(); process.exit();
