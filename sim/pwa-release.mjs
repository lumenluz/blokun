import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';

const pin = '750413';
const files = {
  'index.html': 'text/html', 'sw.js': 'text/javascript',
  'manifest.webmanifest': 'application/manifest+json',
  'icon.svg': 'image/svg+xml', 'icon-maskable.svg': 'image/svg+xml',
  'apple-touch-icon.png': 'image/png', 'nucleo-192.png': 'image/png', 'nucleo.png': 'image/png',
};
let online = true;

async function readRelease(directory) {
  const assets = new Map(await Promise.all(Object.entries(files).map(async ([name, type]) => {
    return [name, { type, bytes: await readFile(join(directory, name)) }];
  })));
  const build = assets.get('index.html').bytes.toString().match(/name="blokun-build" content="([a-f0-9]{16})"/)?.[1];
  assert.ok(build && assets.get('sw.js').bytes.toString().includes(`const BUILD = '${build}';`), 'HTML e service worker da versão precisam coincidir.');
  return { assets, build };
}

const candidate = await readRelease(fileURLToPath(new URL('../dist/', import.meta.url)));
const published = process.argv[2] ? await readRelease(process.argv[2]) : null;
let active = candidate;

const server = createServer((req, res) => {
  const name = req.url.split('?')[0].slice(1) || 'index.html';
  const asset = active.assets.get(name);
  if (!online || !asset) { res.writeHead(online ? 404 : 503); res.end(); return; }
  res.writeHead(200, { 'content-type': asset.type, 'cache-control': 'no-store' });
  res.end(asset.bytes);
}).listen(0, '127.0.0.1');
await once(server, 'listening');
const url = `http://127.0.0.1:${server.address().port}/`;

async function verify(engine, viewport, initial, upgrading = false) {
  active = initial;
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
    const words = page.locator('.wallet-security .phrase > span');
    const readWords = async () => {
      await words.first().waitFor();
      assert.equal(await words.count(), 17);
      return words.evaluateAll(rows => rows.map(row => row.lastChild.textContent.trim()).join(' '));
    };
    const openExisting = async () => {
      await button(/^entrar$/i).click();
      await title('digite sua senha').waitFor();
      await page.keyboard.type(pin);
      await button('Mineração').waitFor();
    };
    const verifyRelease = async build => {
      assert.equal(await page.locator('meta[name="blokun-build"]').getAttribute('content'), build);
      const deadline = Date.now() + 15_000;
      do {
        const installed = await page.evaluate(async expected => {
          if (navigator.serviceWorker.controller?.state !== 'activated') return false;
          const cachedPage = await caches.match(new URL('index.html', location.origin));
          return (await cachedPage?.text())?.includes(`name="blokun-build" content="${expected}"`) === true;
        }, build);
        if (installed) return;
        await wait(100);
      } while (Date.now() < deadline);
      assert.fail(`A PWA não ativou o cache da versão ${build}.`);
    };

    await page.goto(url);
    await page.getByRole('heading', { name: 'Blokun', exact: true }).waitFor();
    await verifyRelease(initial.build);
    await button('Criar carteira nova').click();
    await title('crie uma senha de 6 números').waitFor();
    await page.keyboard.type(pin);
    await title('repita a senha').waitFor();
    await page.keyboard.type(pin);
    const originalWords = await readWords();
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

    if (upgrading) {
      active = candidate;
      // Simula a checagem de versão que o navegador agenda para a PWA instalada.
      await page.evaluate(async () => (await navigator.serviceWorker.ready).update().then(() => {}));
      assert.ok((await page.reload()).ok());
      await verifyRelease(candidate.build);
      await openExisting();
      await button('Carteira').click();
      await button('Frase secreta').click();
      await title('senha para mostrar as palavras').waitFor();
      await page.keyboard.type(pin);
      assert.ok((await readWords()) === originalWords, 'A atualização precisa preservar a identidade da carteira.');
      console.log(`✓ ${engine.name()} ${viewport.width}px · carteira existente aberta no candidato com o mesmo PIN e as mesmas 17 palavras (${initial.build} → ${candidate.build})`);
    }

    await button('Fechar carteira').click();
    await button('Ocultar saldo').click();
    assert.equal(await page.locator('.universe-balance-value').textContent(), '••••');
    await button('Carteira').click();
    assert.equal(await page.locator('.wallet-balance').textContent(), '•••• BLUN');

    online = false;
    assert.ok((await page.reload()).ok(), 'A PWA deve reabrir quando a origem retorna 503.');
    await verifyRelease(candidate.build);
    await openExisting();
    await button('Mostrar saldo').click();
    assert.notEqual(await page.locator('.universe-balance-value').textContent(), '••••');
    assert.deepEqual(errors, []);
    console.log(`✓ ${engine.name()} ${viewport.width}px · abertura, PIN, 17 palavras, QR, saldo ocultável e reabertura com origem indisponível`);
  } finally { await browser.close(); }
}

try {
  for (const [engine, viewport] of [[chromium, { width: 1440, height: 900 }], [webkit, { width: 390, height: 844 }]]) {
    await verify(engine, viewport, candidate);
    if (published) await verify(engine, viewport, published, true);
  }
} finally { server.close(); }
