// Blokun · simulador de ponta a ponta: 3 "aparelhos" (navegadores separados) + relay local.
//  A minera, paga B; o app de A confirma sozinho; B vê "Recebido"; C (sem carteira) confere na Transparência.
// Uso: npm run build && node sim/simular.mjs   (precisa de: npm i --no-save ws playwright)
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startRelay } from './relay-local.mjs';
import { buildSim } from './build-sim.mjs';

const PIN = '123456', VALOR = '5';
const relay = await startRelay(7777);
const www = fileURLToPath(buildSim(relay.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  let p = www + decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  if (!existsSync(p) || statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); r.end(readFileSync(p));
}).listen(5310);
const URL0 = 'http://localhost:5310/';
const t0 = Date.now(), T = () => `${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s`;
const results = [];
const step = (ok, msg) => { results.push([ok, msg]); console.log(`${T()}  ${ok ? '✓' : '✗'} ${msg}`); };
const browser = await chromium.launch();
const errors = [];

async function device(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(() => { globalThis.BLOKUN_TEST_GENESIS = 1796860800; globalThis.BLOKUN_TEST_POW = 'sha256'; globalThis.BLOKUN_TEST_MATURITY = 10; });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await p.goto(URL0); await p.waitForTimeout(1200);
  return p;
}
async function wallet(p) {
  await p.getByRole('button', { name: 'Criar carteira nova' }).click(); await p.waitForTimeout(1200);
  for (let k = 0; k < 2; k++) { for (const d of PIN) await p.keyboard.press(d); await p.waitForTimeout(1500); }
  await p.waitForTimeout(2000);
  // A carteira abre sozinha mostrando as palavras: confirma e fecha o painel.
  await p.getByRole('button', { name: 'Anotei no papel' }).click({ timeout: 8000 });
  await p.getByRole('button', { name: 'Fechar carteira' }).click(); await p.waitForTimeout(600);
}
const text = (p) => p.locator('body').innerText();
async function until(fn, ms, every = 1500) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn().catch(() => null); if (v) return v; await new Promise((r) => setTimeout(r, every)); } return null; }

try {
  const A = await device('A'), B = await device('B');
  await wallet(A); await wallet(B);
  step(true, 'A e B criaram carteiras (PIN)');

  await B.getByRole('button', { name: 'Receber' }).first().click();
  const addrB = (await until(async () => (await B.locator('code.payment-address').first().innerText()).trim() || null, 20000))?.trim();
  step(!!addrB?.startsWith('blk1'), `B mostrou endereço ${addrB?.slice(0, 14)}…`);

  await A.getByRole('button', { name: 'Mineração' }).click();
  const saldo = await until(async () => { const s = await A.locator('.universe-balance-value').innerText(); return s && s !== '0,00' && s !== '—' ? s : null; }, 300000, 3000);
  step(!!saldo, `A minerou até ter saldo liberado: ${saldo} BLUN`);
  await A.getByRole('button', { name: 'Mineração' }).click(); await A.waitForTimeout(1500);
  const altA = await A.locator('#height, .net-height').first().innerText().catch(() => '?');

  const relayBlocks = (relay.count().find((r) => r.kind === 4747) || {}).n || 0;
  step(relayBlocks > 0, `relay guardou ${relayBlocks} blocos publicados por A`);

  await A.getByRole('button', { name: 'Transferir' }).first().click(); await A.waitForTimeout(1500);
  await A.locator('input[placeholder^="blk1"]').fill(addrB);
  await A.locator('input[placeholder="0,00"]').fill(VALOR);
  await A.getByRole('button', { name: 'Revisar envio' }).click(); await A.waitForTimeout(800);
  await A.getByRole('button', { name: /^Enviar$/ }).click(); await A.waitForTimeout(1000);
  for (const d of PIN) await A.keyboard.press(d);
  const enviado = await until(async () => /Enviado|Aguardando|confirma/i.test(await text(A)) && !/Conecte a internet/.test(await text(A)), 30000);
  step(!!enviado, `A enviou ${VALOR} BLUN para B (assinado com PIN)`);

  const recebido = await until(async () => /Recebido/.test(await text(B)), 120000);
  step(!!recebido, 'B abriu sozinho a tela "Recebido"');
  await B.screenshot({ path: fileURLToPath(new URL('./sim-B-recebido.png', import.meta.url)) });

  const confirmado = await until(async () => /1 confirmação|confirmações/.test(await text(B)) && !/Aguardando o próximo bloco/.test(await text(B)), 240000, 3000);
  step(!!confirmado, 'pagamento entrou em bloco sem ninguém apertar a mineração (confirmação automática de A)');
  await B.screenshot({ path: fileURLToPath(new URL('./sim-B-confirmado.png', import.meta.url)) });

  const C = await device('C');
  await C.goto(URL0 + '#scan'); await C.waitForTimeout(500); await C.reload();
  const alt = await until(async () => { const v = await C.locator('.tp-stat b').first().innerText(); return v && v !== '#0' ? v : null; }, 60000);
  step(!!alt, `C, sem carteira, baixou a cadeia pelo relay: altura ${alt} (A estava em ${altA})`);
  await C.screenshot({ path: fileURLToPath(new URL('./sim-C-transparencia.png', import.meta.url)), fullPage: true });
} catch (e) {
  step(false, `parou: ${e.message.split('\n')[0]}`);
} finally {
  if (errors.length) step(false, `erros de página: ${errors.slice(0, 3).join(' | ')}`);
  console.log(`\nrelay: ${relay.stats.blocks} blocos e ${relay.stats.txs} pagamentos recebidos · ${JSON.stringify(relay.count())}`);
  console.log(`${results.filter((r) => r[0]).length}/${results.length} passos ok em ${T().trim()}`);
  await browser.close(); server.close(); relay.close();
  process.exit(results.every((r) => r[0]) ? 0 : 1);
}
