// A galeria do Blokun Art abre sozinha quando nasce a primeira Blokita. O relay daqui é de mentira; as contas são as de verdade.
//   npm run build && npm ci --prefix sim && node --test tests/ui/galeria.test.mjs     NAVEGADORES=chromium,webkit  FOTOS=pasta
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { compactToTarget, powHash } from '../../src/core/block.js';
import { bytesToBig, concatBytes, u32be, u64be } from '../../src/core/bytes.js';

const pw = createRequire(new URL('../../sim/package.json', import.meta.url))('playwright'), dist = new URL('../../dist/', import.meta.url), FOTOS = process.env.FOTOS;
const base = 'https://blokun.org/', TIPOS = { html: 'text/html; charset=utf-8', js: 'text/javascript', woff2: 'font/woff2', svg: 'image/svg+xml', webp: 'image/webp' };
/** O site montado, servido no endereço de verdade: assim valem as mesmas travas de segurança da página publicada. */
const site = (rota) => {
  const { pathname } = new URL(rota.request().url()); if (pathname === '/vazio') return rota.fulfill({ contentType: TIPOS.html, body: '<!doctype html><title>x</title>' });
  let f = new URL('.' + pathname, dist); if (existsSync(f) && statSync(f).isDirectory()) f = new URL('index.html', f.href.replace(/\/?$/, '/'));
  return existsSync(f) ? rota.fulfill({ body: readFileSync(f), headers: { 'content-type': TIPOS[f.pathname.split('.').pop()] ?? 'application/octet-stream', 'access-control-allow-origin': '*' } }) : rota.fulfill({ status: 404, body: '' });
};

// ---------- blocos com a mesma forma dos da rede e alvo fácil, para o teste minerar em segundos
const REDE = { pow: { algo: 'argon2id', memoryKiB: 4096, time: 1, parallelism: 1 } }, BITS = 0x207fffff, enc = new TextEncoder(), sha = (u) => createHash('sha256').update(u).digest(), AGORA = Math.floor(Date.now() / 1000);
async function bloco(prev, h, { texto = '/raiz2/', tipo = 5, quem = 7, quer = 0, hora } = {}) {
  const coinbase = concatBytes(Uint8Array.of(1, 0), u32be(h), Uint8Array.of(texto.length), enc.encode(texto), Uint8Array.of(1), u64be(5000000000), Uint8Array.of(tipo), new Uint8Array(sha('dono' + quem)));
  for (let n = 0; ; n++) {
    const cab = concatBytes(Uint8Array.of(1), prev, new Uint8Array(sha(coinbase)), u32be(hora ?? AGORA - 3000 + (h - 3488) * 1), u32be(BITS), u64be(n));
    if (quer) { const f = Number(compactToTarget(BITS) * 1000n / bytesToBig(await powHash(cab, REDE))) / 1000; if (f < quer || f > quer * 40) continue; }
    return { h, hash: new Uint8Array(sha(cab)), bytes: concatBytes(cab, u32be(1), coinbase) };
  }
}
const janela = []; let pai = new Uint8Array(32).fill(5); for (let h = 3199; h < 3488; h++) { const b = await bloco(pai, h, { hora: AGORA - (3488 - h) * 600 - 9000 }); janela.push(b); pai = b.hash; }
const FORCAS = [1, 30, 2, 9, 1, 3, 130, 1, 5, 1, 2, 14, 1, 1, 40, 2], nascidas = []; for (const [i, quer] of FORCAS.entries()) { const b = await bloco(pai, 3488 + i, { quer, quem: i % 5, hora: AGORA - (FORCAS.length - i) * 590 }); nascidas.push(b); pai = b.hash; }
const evento = (b) => ({ id: Buffer.from(b.hash).toString('hex'), kind: 4747, tags: [['t', 'blokun-1'], ['x', Buffer.from(b.hash).toString('hex')], ['h', String(b.h)]], content: Buffer.from(b.bytes).toString('base64') });

/** O relay: entrega o que tem, avisa bloco novo e pode falhar. */
class Relay {
  constructor(blocos) { this.b = [...blocos]; this.ouvem = new Set(); this.mudo = false; this.pedidos = 0; }
  liga(ws) {
    ws.onMessage((m) => { const [tipo, id, f] = JSON.parse(m); if (tipo === 'CLOSE') return this.ouvem.forEach((o) => o.id === id && o.ws === ws && this.ouvem.delete(o)); if (this.mudo) return; this.pedidos++;
      let l = f.kinds.includes(4747) ? [...this.b].reverse() : []; if (f['#h']) l = l.filter((b) => f['#h'].includes(String(b.h))); if (f['#x']) l = l.filter((b) => f['#x'].includes(Buffer.from(b.hash).toString('hex')));
      for (const b of l.slice(0, f.limit ?? 500)) ws.send(JSON.stringify(['EVENT', id, evento(b)])); ws.send(JSON.stringify(['EOSE', id])); this.ouvem.add({ ws, id }); });
  }
  nasce(b) { this.b.push(b); for (const { ws, id } of this.ouvem) if (/^(espera|ponta)$/.test(id)) try { ws.send(JSON.stringify(['EVENT', id, evento(b)])); } catch { /* fechada */ } }
}

for (const nome of (process.env.NAVEGADORES ?? 'chromium').split(',')) {
  const celular = pw.devices[nome === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const abrir = async (t, relay, { caminho = 'pt/exposicao/', aparelho = celular, antes } = {}) => {
    const b = await pw[nome].launch(nome === 'chromium' ? { ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } : {}); t.after(() => b.close());
    const ctx = await b.newContext({ ...aparelho, locale: 'pt-BR' }); await ctx.route('https://blokun.org/**', site); await ctx.routeWebSocket(/^wss?:/, (ws) => relay.liga(ws)); if (antes) await ctx.addInitScript(antes);
    const p = await ctx.newPage(), erros = []; p.on('pageerror', (e) => erros.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') erros.push(m.text()); }); const baixados = []; p.on('request', (q) => baixados.push(new URL(q.url()).pathname)); await p.goto(base + caminho); return { p, erros, baixados };
  };
  const aberta = (p, ms = 25000) => p.waitForFunction(() => document.documentElement.classList.contains('galeria') && document.querySelector('.gv-card .cb'), null, { timeout: ms });

  test(`antes do bloco 3.488 a sala de espera não baixa a galeria · ${nome}`, async (t) => {
    const { p, erros, baixados } = await abrir(t, new Relay(janela.slice(0, 200))); await p.waitForFunction(() => document.querySelector('#numero')?.textContent && !document.querySelector('#relogio').classList.contains('mudo')); await p.waitForTimeout(800);
    assert.ok(!baixados.includes('/arte/galeria.js')); assert.equal(await p.locator('.galeria').count(), 0); assert.deepEqual(erros, []);
  });
  test(`a primeira Blokita nasce com a página aberta e a sala vira galeria sozinha · ${nome}`, async (t) => {
    const r = new Relay(janela), { p, erros } = await abrir(t, r); await p.waitForFunction(() => document.querySelector('#numero')?.textContent === '1'); assert.equal(await p.locator('.galeria').count(), 0);
    r.nasce(nascidas[0]); await aberta(p); assert.match(await p.locator('.gv-nome').textContent(), /#3\.488$/); assert.equal(await p.locator('.gl').count(), 1); assert.equal(await p.locator('#palco').count(), 0); assert.equal(await p.locator('.gl-mais').isHidden(), true);
    await p.waitForSelector('.gv-card .cb.acesa'); r.nasce(nascidas[1]); await p.waitForFunction(() => /#3\.489$/.test(document.querySelector('.gv-nome').textContent), null, { timeout: 20000 }); assert.equal(await p.locator('.gl').count(), 2); assert.deepEqual(erros, []);
  });
  test(`sem os 130 avisos nada nasce, e a galeria não abre · ${nome}`, async (t) => {
    let q = new Uint8Array(32).fill(6); const l = []; for (let h = 3199; h < 3500; h++) { const b = await bloco(q, h, { texto: h >= 3200 && h < 3215 ? 'nada' : '/raiz2/' }); l.push(b); q = b.hash; }
    const { p, erros, baixados } = await abrir(t, new Relay(l)); await p.waitForFunction(() => /Tudo pronto/.test(document.querySelector('#ate')?.textContent)); await p.waitForTimeout(2500); assert.ok(baixados.includes('/arte/galeria.js')); assert.equal(await p.locator('.galeria').count(), 0); assert.deepEqual(erros, []);
  });
  test(`galeria cheia: doze cards, mais antigas, escolha, verso e largura · ${nome}`, async (t) => {
    const r = new Relay([...janela, ...nascidas]), { p, erros } = await abrir(t, r); await aberta(p); assert.match(await p.locator('.gv-nome').textContent(), /#3\.503$/); assert.equal(await p.locator('.gl').count(), 12);
    const casa = await p.locator('.gv-card').evaluate((e) => ({ width: e.offsetWidth, height: e.offsetHeight, dentro: e.firstChild.offsetHeight })); assert.ok(Math.abs(casa.dentro - casa.height) < 2, JSON.stringify(casa)); assert.ok(Math.abs(casa.width / casa.height - 5 / 7) < .01 && casa.width > 200, JSON.stringify(casa)); assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'nada passa da largura');
    if (FOTOS) { await p.waitForSelector('.cb.em3d', { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(2500); await p.screenshot({ path: `${FOTOS}/galeria-${nome}-topo.png` }); }
    await p.locator('.gl-mais').scrollIntoViewIfNeeded(); await p.locator('.gl-mais').click(); await p.waitForFunction(() => document.querySelectorAll('.gl').length === 16); assert.equal(await p.locator('.gl-mais').isHidden(), true);
    const ordem = await p.locator('.gl').evaluateAll((l) => l.map((c) => c.b.h)); assert.deepEqual(ordem, Array.from({ length: 16 }, (_, i) => 3503 - i)); const g = p.locator('.gl').nth(15); await g.scrollIntoViewIfNeeded(); await p.waitForFunction(() => document.querySelectorAll('.gl')[15].classList.contains('chegou'), null, { timeout: 30000 });
    if (FOTOS) { await p.waitForTimeout(6000); await p.locator('#nascidas').screenshot({ path: `${FOTOS}/galeria-${nome}-grade.png` }); }
    await g.click(); await p.waitForFunction(() => /#3\.488$/.test(document.querySelector('.gv-nome').textContent), null, { timeout: 20000 }); assert.equal(await p.locator('.gv-seta').nth(1).isDisabled(), true); assert.equal(await p.evaluate(() => location.hash), '#3488');
    // quem está vendo outra peça recebe o aviso, sem perder o que via
    r.nasce(await bloco(nascidas.at(-1).hash, 3504, { quer: 1, hora: AGORA })); await p.locator('.gv-aviso').waitFor({ state: 'visible', timeout: 20000 }); assert.match(await p.locator('.gv-nome').textContent(), /#3\.488$/); assert.equal(await p.locator('.gl').count(), 17); await p.locator('.gv-aviso').click(); await p.waitForFunction(() => /#3\.504$/.test(document.querySelector('.gv-nome').textContent)); assert.deepEqual(erros, []);
  });
  test(`endereço com a altura abre aquela peça · ${nome}`, async (t) => {
    const { p } = await abrir(t, new Relay([...janela, ...nascidas]), { caminho: 'en/exhibition/#3490' }); await aberta(p); await p.waitForFunction(() => /#3,490$/.test(document.querySelector('.gv-nome').textContent)); assert.ok(!/Achada|Nasceu|Toque|Minerar/.test(await p.locator('#cena').innerText()), 'tudo em inglês');
  });
  test(`prova falsa não vira peça · ${nome}`, async (t) => {
    let ruim; for (let i = 0; !ruim; i++) { const b = await bloco(nascidas[0].hash, 3489, { quem: i }); if (compactToTarget(BITS) < bytesToBig(await powHash(b.bytes.slice(0, 81), REDE))) ruim = b; }
    const { p } = await abrir(t, new Relay([...janela, nascidas[0], ruim])); await p.waitForTimeout(6000); assert.equal(await p.locator('.gv-nome').filter({ hasText: '3.489' }).count(), 0);
  });
  test(`aparelho sem 3D: o card aparece com o vulto, sem erro e sem ficar vazio · ${nome}`, async (t) => {
    const { p, erros } = await abrir(t, new Relay([...janela, ...nascidas.slice(0, 3)]), { antes: () => { const o = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, ...a) { return /webgl/.test(k) ? null : o.call(this, k, ...a); }; } }); await aberta(p); await p.waitForSelector('.gv-card .cb.acesa', { timeout: 15000 }); assert.deepEqual(erros, []);
  });
  test(`relay cai no meio e volta: a galeria se abre mesmo assim · ${nome}`, async (t) => {
    const r = new Relay([...janela, ...nascidas.slice(0, 2)]); let quedas = 0; const liga = r.liga.bind(r); r.liga = (ws) => { if (quedas++ < 2) return ws.close(); liga(ws); }; const { p } = await abrir(t, r); await aberta(p, 60000);
  });
  test(`dentro do app, num quadro isolado, a galeria também abre · ${nome}`, async (t) => {
    const { p, erros } = await abrir(t, new Relay([...janela, ...nascidas.slice(0, 4)]), { caminho: 'vazio' }); await p.setContent(`<iframe sandbox="allow-scripts" style="width:100%;height:760px;border:0" src="${base}pt/exposicao/"></iframe>`); const f = p.frameLocator('iframe'); await f.locator('.gv-card .cb.acesa').waitFor({ timeout: 30000 }); assert.equal(await f.locator('.gv .sair').isVisible(), false); assert.match(await f.locator('.gv-nome').textContent(), /#3\.491$/); assert.deepEqual(erros.filter((e) => !/accelerometer|deviceorientation/i.test(e)), [], 'no quadro o card responde ao dedo, sem o sensor do aparelho');
  });
  if (FOTOS) test(`foto no computador · ${nome}`, async (t) => { const { p } = await abrir(t, new Relay([...janela, ...nascidas]), { aparelho: { viewport: { width: 1440, height: 900 } } }); await aberta(p); await p.waitForSelector('.cb.em3d', { timeout: 60000 }); await p.waitForTimeout(3000); await p.screenshot({ path: `${FOTOS}/galeria-pc.png` }); await p.locator('#nascidas').scrollIntoViewIfNeeded(); await p.waitForTimeout(25000); await p.locator('#nascidas').screenshot({ path: `${FOTOS}/galeria-pc-grade.png` }); });
}
