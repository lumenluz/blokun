// Rode com: npm ci --prefix sim && node --test tests/ui/previas-blokitas.test.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { monolitos } from '../../scripts/monolitos.mjs';

const { chromium, devices } = createRequire(new URL('../../sim/package.json', import.meta.url))('playwright');
const paginas = monolitos(() => '');

async function abrir(t, caminho, placa) {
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
  const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'pt-BR', reducedMotion: 'reduce' });
  await ctx.routeWebSocket(/^wss?:/, s => s.close());
  await ctx.addInitScript(placa);
  const pagina = await ctx.newPage();
  await pagina.goto(`http://127.0.0.1:${servidor.address().port}/${caminho}`);
  return pagina;
}

for (const caminho of ['pt/exposicao/', 'carteira']) {
  test(`prévia continua visível quando WebGL2 é recusado · ${caminho}`, async t => {
    const p = await abrir(t, caminho, () => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(tipo, ...opcoes) {
        return tipo === 'webgl2' ? null : original.call(this, tipo, ...opcoes);
      };
    });
    const quadro = caminho === 'carteira' ? p.frameLocator('iframe') : p;
    await quadro.locator('#prateleira .pv .selo-previa').first().waitFor({ timeout: 2000 });
    const estado = quadro.locator('[data-estado-arte]');
    await estado.waitFor({ timeout: 4000 });
    assert.match(await estado.textContent(), /3D.*indisponível/);
    assert.equal(await quadro.locator('#prateleira .pv.acesa').count(), 0);
    if (caminho === 'carteira') {
      const f = p.frames().find(x => x.url().endsWith('#carteira'));
      assert.equal(await f.evaluate(() => { try { return localStorage.length; } catch (e) { return e.name; } }), 'SecurityError');
    }
  });
}

test('a primeira peça da prateleira ganha do palco e a placa descansa ao perder o quadro', async t => {
  const p = await abrir(t, 'pt/exposicao/', () => {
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
        enable() {}, scissor() {}, drawArrays() { x.fillStyle = '#6a7b86'; x.fillRect(0, 0, canvas.width, canvas.height); },
      };
      globalThis.perderQuadro = () => { perdeu = true; canvas.dispatchEvent(new Event('webglcontextlost')); };
      return gl;
    };
  });
  await p.locator('#prateleira .pv.acesa').first().waitFor({ timeout: 5500 });
  assert.ok((await p.evaluate(() => levantamentos[0])) <= 160, 'o primeiro desenho deve ser a miniatura leve');
  await p.evaluate(() => { perderQuadro(); document.querySelector('#formas').scrollIntoView(); });
  await p.locator('[data-estado-arte]').waitFor({ timeout: 4000 });
  assert.ok(await p.locator('#formas .pc .selo-previa').first().isVisible());
});
