// Rode com: npm ci --prefix sim && node --test tests/ui/previas-blokitas.test.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { monolitos } from '../../scripts/monolitos.mjs';

const { chromium, devices, webkit } = createRequire(new URL('../../sim/package.json', import.meta.url))('playwright');
const paginas = monolitos(() => '');

async function abrir(t, caminho, placa, ajuste) {
  const servidor = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/carteira') {
      res.setHeader('Content-Type', 'text/html');
      return res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><iframe style="width:100%;height:320px" sandbox="allow-scripts" src="/pt/exposicao/#carteira" title="Blokitas"></iframe>');
    }
    const conteudo = paginas.get(path.slice(1).replace(/\/$/, '/index.html'));
    if (!conteudo) { res.statusCode = 404; return res.end(); }
    res.setHeader('Content-Type', path.endsWith('.woff2') ? 'font/woff2' : 'text/html; charset=utf-8');
    res.end(conteudo);
  }).listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  t.after(() => servidor.close());
  const browser = process.env.WEBKIT
    ? await webkit.launch({ executablePath: process.env.WEBKIT })
    : await chromium.launch({
      executablePath: process.env.CHROME,
      args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ ...devices[process.env.WEBKIT ? 'iPhone 13' : 'Pixel 7'], locale: 'pt-BR', reducedMotion: 'reduce' });
  await ctx.routeWebSocket(/^wss?:/, s => s.close());
  await ctx.addInitScript(placa, ajuste);
  const pagina = await ctx.newPage();
  await pagina.goto(`http://127.0.0.1:${servidor.address().port}/${caminho}`);
  return pagina;
}

async function assinaturaVisivel(quadro) {
  return quadro.locator('#prateleira .pv canvas').evaluateAll(canvases => canvases.slice(0, 6).map(c => {
    const { width, height } = c, rect = c.getBoundingClientRect();
    const pixels = c.getContext('2d')?.getImageData(0, 0, width, height).data ?? [];
    let claro = 0, escuro = 0, assinatura = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] && Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 96) {
        claro++;
        assinatura += i;
      } else escuro++;
    }
    return Number(getComputedStyle(c).opacity) > .5 && rect.height > 40 && claro > 12 && escuro > 12 ? assinatura : 0;
  }));
}

for (const caminho of ['pt/exposicao/', 'carteira']) {
  test(`há formas distintas quando WebGL2 é recusado · ${caminho}`, async t => {
    const p = await abrir(t, caminho, () => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(tipo, ...opcoes) {
        return tipo === 'webgl2' ? null : original.call(this, tipo, ...opcoes);
      };
    });
    const quadro = caminho === 'carteira' ? p.frameLocator('iframe') : p;
    const estado = quadro.locator('[data-estado-arte]');
    await estado.waitFor({ timeout: 4000 });
    assert.match(await estado.textContent(), /3D.*indisponível/);
    assert.equal(await quadro.locator('#prateleira .pv.acesa').count(), 0);
    const formas = (await assinaturaVisivel(quadro)).filter(Boolean);
    assert.ok(new Set(formas).size >= 2, 'a bandeja deve mostrar pelo menos duas silhuetas visivelmente diferentes');
    if (caminho === 'carteira') {
      const f = p.frames().find(x => x.url().endsWith('#carteira'));
      assert.equal(await f.evaluate(() => { try { return localStorage.length; } catch (e) { return e.name; } }), 'SecurityError');
    }
  });
}

test('a grade da carteira tem altura mesmo se a proporção automática falhar', async t => {
  const p = await abrir(t, 'carteira', () => {});
  const quadro = p.frameLocator('iframe');
  const f = p.frames().find(x => x.url().endsWith('#carteira'));
  await f.addStyleTag({ content: '.carteira .pv { aspect-ratio: auto !important; }' });
  const alturas = await quadro.locator('#prateleira .pv').evaluateAll(els => els.slice(0, 6).map(el => el.getBoundingClientRect().height));
  assert.equal(alturas.length, 6);
  assert.ok(alturas.every(h => h >= 55), `a grade não pode colapsar: ${alturas.join(', ')}`);
});

function placaDeTeste({ semPixels = false } = {}) {
  const original = HTMLCanvasElement.prototype.getContext;
  globalThis.levantamentos = [];
  HTMLCanvasElement.prototype.getContext = function(tipo, ...opcoes) {
    if (tipo !== 'webgl2') return original.call(this, tipo, ...opcoes);
    const canvas = this, x = original.call(this, '2d');
    let perdeu = false;
    const gl = {
      createBuffer: () => ({}), bindBuffer() {}, bufferData() {}, createProgram: () => ({}),
      createShader: () => ({}), deleteShader() {}, deleteProgram() {}, shaderSource() {}, compileShader() {}, attachShader() {}, bindAttribLocation() {}, linkProgram() {},
      getExtension: () => null, getProgramParameter: () => true, getUniformLocation: () => ({}),
      fenceSync: () => ({}), flush() {}, clientWaitSync: () => 0x911a, deleteSync() {},
      isContextLost: () => perdeu, viewport() { levantamentos.push(canvas.width); }, useProgram() {},
      enableVertexAttribArray() {}, vertexAttribPointer() {}, uniform2f() {}, uniform1fv() {}, uniform3fv() {}, uniform1i() {}, uniform1f() {},
      enable() {}, scissor() {}, drawArrays() {
        if (semPixels) return;
        x.fillStyle = '#a0adb8';
        x.fillRect(canvas.width / 4, canvas.height / 4, canvas.width / 2, canvas.height / 2);
      },
    };
    globalThis.perderQuadro = () => { perdeu = true; canvas.dispatchEvent(new Event('webglcontextlost')); };
    return gl;
  };
}

test('a primeira peça da prateleira ganha do palco e a placa descansa ao perder o quadro', async t => {
  const p = await abrir(t, 'pt/exposicao/', placaDeTeste);
  await p.locator('#prateleira .pv.acesa').first().waitFor({ timeout: 5500 });
  assert.ok((await p.evaluate(() => levantamentos[0])) <= 60, 'o primeiro desenho deve ser a miniatura leve');
  await p.evaluate(() => { perderQuadro(); document.querySelector('#formas').scrollIntoView(); });
  await p.locator('[data-estado-arte]').waitFor({ timeout: 4000 });
  assert.ok(await p.locator('#formas .pc.silhueta canvas').first().isVisible());
});

test('uma cópia do quadro sem pixels não substitui a prévia visível', async t => {
  const p = await abrir(t, 'carteira', placaDeTeste, { semPixels: true });
  const quadro = p.frameLocator('iframe');
  await quadro.locator('[data-estado-arte]').waitFor({ timeout: 4000 });
  assert.ok((await assinaturaVisivel(quadro)).filter(Boolean).length > 2);
  assert.equal(await quadro.locator('.pv.acesa').count(), 0);
});

test('a carteira mostra pixels de miniaturas desenhadas pelo WebGL2', async t => {
  const p = await abrir(t, 'carteira', () => { Math.random = () => .618; });
  const quadro = p.frameLocator('iframe');
  await quadro.locator('#prateleira .pv.acesa').nth(1).waitFor({ timeout: 7000 });
  assert.ok((await assinaturaVisivel(quadro)).slice(0, 2).every(Boolean), 'as duas primeiras miniaturas têm contraste e altura');
});
