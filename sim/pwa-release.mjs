import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { chromium, webkit } from 'playwright';

const pin = '750413';
const files = {
  'index.html': 'text/html', 'sw.js': 'text/javascript',
  'manifest.webmanifest': 'application/manifest+json',
  'icon.svg': 'image/svg+xml', 'icon-maskable.svg': 'image/svg+xml',
  'apple-touch-icon.png': 'image/png', 'nucleo-192.png': 'image/png', 'nucleo.png': 'image/png',
};
let online = true;
const assets = new Map(await Promise.all(Object.entries(files).map(async ([name, type]) => {
  return [name, { type, bytes: await readFile(new URL(`../dist/${name}`, import.meta.url)) }];
})));

const server = createServer((req, res) => {
  const name = req.url.split('?')[0].slice(1) || 'index.html';
  const asset = assets.get(name);
  if (!online || !asset) { res.writeHead(online ? 404 : 503); res.end(); return; }
  res.writeHead(200, { 'content-type': asset.type, 'cache-control': 'no-store' });
  res.end(asset.bytes);
}).listen(0, '127.0.0.1');
await once(server, 'listening');
const url = `http://127.0.0.1:${server.address().port}/`;

async function verify(engine, viewport) {
  online = true;
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ locale: 'pt-BR', viewport });
    await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
    await context.routeWebSocket(/^wss?:/, socket => socket.close());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(15_000);
    const title = text => page.getByText(text, { exact: true });
    const button = name => page.getByRole('button', { name, exact: true });

    await page.goto(url);
    await page.getByRole('heading', { name: 'Blokun', exact: true }).waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    const build = await page.locator('meta[name="blokun-build"]').getAttribute('content');
    assert.match(build, /^[a-f0-9]{16}$/);
    await button('Criar carteira nova').click();
    await title('crie uma senha de 6 números').waitFor();
    await page.keyboard.type(pin);
    await title('repita a senha').waitFor();
    await page.keyboard.type(pin);
    await page.locator('.wallet-security .phrase > span').first().waitFor();
    assert.equal(await page.locator('.wallet-security .phrase > span').count(), 17);
    await button('Anotei no papel').click();
    await button('Mostrar QR do endereço').click();
    const qr = page.locator('.payment-address-qr');
    await qr.waitFor();
    const address = (await page.locator('.payment-address').first().textContent()).trim();
    assert.match(address, /^blk1/);
    const scanned = await qr.evaluate(canvas => {
      const { width, height } = canvas;
      const pixels = canvas.getContext('2d').getImageData(0, 0, width, height);
      return globalThis.jsQR(pixels.data, width, height)?.data;
    });
    assert.equal(scanned, address);

    online = false;
    assert.ok((await page.reload()).ok(), 'A PWA deve reabrir quando a origem retorna 503.');
    assert.equal(await page.locator('meta[name="blokun-build"]').getAttribute('content'), build);
    await button(/^entrar$/i).click();
    await title('digite sua senha').waitFor();
    await page.keyboard.type(pin);
    await button('Mineração').waitFor();
    assert.deepEqual(errors, []);
    console.log(`✓ ${engine.name()} ${viewport.width}px · abertura, PIN, 17 palavras, QR e reabertura com origem indisponível`);
  } finally { await browser.close(); }
}

try {
  await verify(chromium, { width: 1440, height: 900 });
  await verify(webkit, { width: 390, height: 844 });
} finally { server.close(); }
