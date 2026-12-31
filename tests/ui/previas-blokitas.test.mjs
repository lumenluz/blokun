// As prévias aparecem na hora e sem placa de vídeo, no Chromium e no WebKit (o motor do iPhone).
// Rode com: npm run build && npm ci --prefix sim && node --test tests/ui/previas-blokitas.test.mjs     NAVEGADORES=chromium,webkit
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const pw = createRequire(new URL('../../sim/package.json', import.meta.url))('playwright'), dist = new URL('../../dist/', import.meta.url);
const servidor = createServer((q, r) => {
  let f = new URL('.' + new URL(q.url, 'http://x').pathname, dist); if (existsSync(f) && statSync(f).isDirectory()) f = new URL('index.html', f.href.replace(/\/?$/, '/'));
  if (!existsSync(f)) { r.statusCode = 404; return r.end(); }
  r.setHeader('Content-Type', { html: 'text/html; charset=utf-8', js: 'text/javascript', woff2: 'font/woff2', svg: 'image/svg+xml', webp: 'image/webp' }[f.pathname.split('.').pop()] ?? 'application/octet-stream'); r.end(readFileSync(f));
}).listen(0, '127.0.0.1');
await once(servidor, 'listening'); servidor.unref(); const base = `http://127.0.0.1:${servidor.address().port}/`;
/** Antes de nascer, nenhuma cor e pouca luz: foi assim que o Batista aprovou. */
const escura = (i) => { const f = getComputedStyle(i).filter; return /grayscale\(1\)/.test(f) && +f.match(/brightness\(([\d.]+)\)/)[1] <= .45; };
/** A imagem chegou e está à vista? */
const chegou = (i) => i.complete && i.naturalWidth > 0 && getComputedStyle(i).opacity !== '0' && i.getBoundingClientRect().width > 40;

for (const nome of (process.env.NAVEGADORES ?? 'chromium').split(',')) {
  const aparelho = pw.devices[nome === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const abrir = async (t, caminho, antes) => {
    const b = await pw[nome].launch(nome === 'chromium' && process.env.CHROME ? { executablePath: process.env.CHROME, args: ['--no-sandbox'] } : {}); t.after(() => b.close());
    const ctx = await b.newContext({ ...aparelho, locale: 'pt-BR' }); if (ctx.routeWebSocket) await ctx.routeWebSocket(/^wss?:/, (s) => s.close());
    await ctx.addInitScript(() => { globalThis.placa = 0; const o = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, ...a) { if (/webgl/.test(k)) { globalThis.placa++; return null; } return o.call(this, k, ...a); }; });
    if (antes) await ctx.addInitScript(antes);
    const p = await ctx.newPage(), erros = []; p.on('pageerror', (e) => erros.push(e.message)); await p.goto(base + caminho); return { p, erros };
  };
  test(`exposição: todas as prévias à vista em até 1,5 s, sem placa de vídeo · ${nome}`, async (t) => {
    const { p, erros } = await abrir(t, 'pt/exposicao/'); await p.waitForFunction(() => { const l = [...document.querySelectorAll('#prateleira img')]; return l.length === 12 && l.every((i) => i.complete && i.naturalWidth) && document.querySelector('#clara').naturalWidth && !document.querySelector('#palco').classList.contains('troca'); }, null, { timeout: 8000 });
    const ms = await p.evaluate(() => performance.now()); assert.ok(ms < 1500, `${ms.toFixed(0)} ms`); for (let i = 0; i < 12; i++) { assert.ok(await p.locator('#prateleira img').nth(i).evaluate(chegou), `prévia ${i}`); assert.ok(await p.locator('#prateleira img').nth(i).evaluate(escura), `prévia ${i} clara`); } assert.ok(await p.locator('#sombra').evaluate(escura), 'palco claro');
    await p.locator('#formas').scrollIntoViewIfNeeded(); await p.waitForFunction(() => document.querySelector('#formas img').naturalWidth > 0);
    assert.equal(await p.evaluate(() => globalThis.placa), 0, 'a espera não usa a placa'); assert.deepEqual(erros, []); console.log(`    ${nome}: prontas em ${ms.toFixed(0)} ms`);
  });
  test(`palco aparece em página que abre escondida, sem esperar a próxima troca · ${nome}`, async (t) => {
    const { p } = await abrir(t, 'pt/exposicao/', () => { globalThis.some = true; Object.defineProperty(document, 'hidden', { get: () => globalThis.some }); });
    await p.waitForTimeout(1200); await p.evaluate(() => { globalThis.some = false; document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForFunction(() => document.querySelector('#clara').naturalWidth > 0 && !document.querySelector('#palco').classList.contains('troca'), null, { timeout: 1500 });
  });
  test(`rolagem livre enquanto a luz passa · ${nome}`, async (t) => {
    const { p } = await abrir(t, 'pt/exposicao/'); await p.locator('#prateleira .pv').nth(11).waitFor({ state: 'attached' });
    const pior = await p.evaluate(() => new Promise((ok) => { let antes = performance.now(), m = 0, n = 0; const q = (t) => { m = Math.max(m, t - antes); antes = t; scrollTo(0, n * 12); if (++n < 60) requestAnimationFrame(q); else ok(m); }; requestAnimationFrame(q); })); assert.ok(pior < 250, `parou ${pior.toFixed(0)} ms`); console.log(`    ${nome}: maior parada ${pior.toFixed(0)} ms`);
  });
  test(`carteira: as seis prévias aparecem na aba, sem quadro e sem placa · ${nome}`, async (t) => {
    const { p, erros } = await abrir(t, ''); await p.getByRole('button', { name: 'Criar carteira nova' }).click({ timeout: 15000 }); await p.waitForTimeout(1200); for (let k = 0; k < 2; k++) { for (const d of '123456') await p.keyboard.press(d); await p.waitForTimeout(1500); }
    await p.getByRole('button', { name: 'Anotei no papel' }).click({ timeout: 20000 }); const t0 = Date.now(); await p.getByRole('tab', { name: 'Blokitas' }).click(); const c = p.locator('.wallet-blokitas-vagas img'); await p.waitForFunction(() => { const l = [...document.querySelectorAll('.wallet-blokitas-vagas img')]; return l.length === 6 && l.every((i) => i.naturalWidth); }, null, { timeout: 3000 }); const ms = Date.now() - t0;
    for (let i = 0; i < 6; i++) { assert.ok(await c.nth(i).evaluate(chegou), `prévia ${i}`); assert.ok(await c.nth(i).evaluate(escura), `prévia ${i} clara`); const q = await c.nth(i).boundingBox(); assert.ok(q.width > 50 && Math.abs(q.width - q.height) < 2, `quadrada e visível: ${JSON.stringify(q)}`); const casa = await c.nth(i).evaluate((e) => { const r = e.parentElement.getBoundingClientRect(); return [r.width, r.height]; }); assert.ok(Math.abs(casa[0] - casa[1]) < 3, `casa ${casa}`); }
    assert.equal(await p.locator('.wallet-blokitas iframe').count(), 0); assert.equal(await p.evaluate(() => globalThis.placa), 0); assert.deepEqual(erros, []); if (process.env.FOTOS) await p.screenshot({ path: `${process.env.FOTOS}/carteira-${nome}.png` }); console.log(`    ${nome}: aba aberta em ${ms} ms`);
  });
}
