import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright';
import { addressToText } from '../src/core/address.js';
import { encodeBlock, hashMeetsTarget } from '../src/core/block.js';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { COIN, NETWORKS } from '../src/core/params.js';
import { KIND_TX } from '../src/transport/nostr.js';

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

async function recoveryFixture() {
  const net = { ...NETWORKS.principal, genesisTime: 1_735_689_600, pow: { algo: 'sha256' }, powLimitBits: 16, coinbaseMaturity: 2 };
  let now = net.genesisTime;
  const chain = await new Chain(memoryChainStore(), { net, clock: () => now }).init();
  const store = memoryKeyStore();
  let failSignedWrite = false;
  const wallet = new KeyWallet({ ...store, save(state) {
    if (failSignedWrite && state.sent.length) throw new Error('gravação interrompida');
    store.save(state);
  } });
  await wallet.createNew();
  await wallet.setPin(pin);
  wallet.state.backedUp = true;
  const blocks = [];
  for (let height = 1; height <= net.coinbaseMaturity; height++) {
    now += net.blockTime;
    const template = await chain.template(await wallet.minerAddress(), 'simulação de retomada');
    const header = Buffer.from(template.headerBytes);
    let nonce = 0;
    do { header.writeUInt32BE(nonce++, header.length - 4); }
    while (!hashMeetsTarget(createHash('sha256').update(header).digest(), template.target));
    const bytes = encodeBlock({ ...template.header, nonce: header.subarray(-8) }, template.txs);
    const result = await chain.addBlock(bytes);
    assert.equal(result.status, 'aceito');
    blocks.push({ hex: result.hex, height, bytes: [...bytes] });
  }
  const recipient = new KeyWallet(memoryKeyStore());
  await recipient.createNew();
  const dest = await recipient.newAddress();
  failSignedWrite = true;
  await assert.rejects(wallet.pay(chain, dest, 5 * COIN, 1000, { channel: 'internet' }), /gravação interrompida/);
  const state = store.load();
  const [payment] = wallet.pendingPayments('internet');
  failSignedWrite = false;
  const original = await wallet.resumePayment(chain, payment.txidHex, 'internet');
  return { net, state, blocks, address: await addressToText(dest), txidHex: original.txidHex, signature: Buffer.from(original.bytes).toString('base64') };
}

async function verifyRecovery(engine, viewport, fixture) {
  active = candidate;
  online = true;
  const { net, state, blocks, address, txidHex, signature } = fixture;
  const key = `blokun.keys.${net.id}`;
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ locale: 'pt-BR', viewport,
      storageState: { cookies: [], origins: [{ origin: new URL(url).origin, localStorage: [{ name: key, value: JSON.stringify(state) }] }] } });
    await context.addInitScript(({ genesisTime, maturity }) => {
      globalThis.BLOKUN_TEST_GENESIS = genesisTime;
      globalThis.BLOKUN_TEST_MATURITY = maturity;
      globalThis.BLOKUN_TEST_POW = 'sha256';
    }, { genesisTime: net.genesisTime, maturity: net.coinbaseMaturity });
    await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
    const published = new Set();
    await context.routeWebSocket(/^wss?:/, socket => socket.onMessage(data => {
      const [type, event] = JSON.parse(data);
      if (type === 'REQ') socket.send(JSON.stringify(['EOSE', event]));
      if (type !== 'EVENT') return;
      if (event.kind === KIND_TX) published.add(event.content);
      socket.send(JSON.stringify(['OK', event.id, true, '']));
    }));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(15_000);
    const button = name => page.getByRole('button', { name, exact: true });
    const title = text => page.getByText(text, { exact: true });
    await page.goto(url);
    await button(/^entrar$/i).waitFor();
    await page.evaluate(({ name, rows }) => new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 3);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('blocks', { keyPath: 'hex' });
        request.result.createObjectStore('payments', { keyPath: 'hex' });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const transaction = request.result.transaction('blocks', 'readwrite');
        for (const row of rows) transaction.objectStore('blocks').put({ ...row, bytes: Uint8Array.from(row.bytes) });
        transaction.oncomplete = () => { request.result.close(); resolve(); };
        transaction.onabort = () => reject(transaction.error);
      };
    }), { name: `blokun-${net.id}`, rows: blocks });
    await button(/^entrar$/i).click();
    await title('digite sua senha').waitFor();
    await page.keyboard.type(pin);
    await button('Mineração').waitFor();
    assert.equal(published.size, 0, 'Abrir a carteira não autoriza o envio.');
    await button('Transferir').click();
    const send = page.getByRole('region', { name: 'Enviar pela internet' });
    await send.getByRole('button', { name: 'Retomar pagamento · 5 BLUN' }).click();
    assert.equal((await send.locator('.payment-review code').textContent()).trim(), address);
    assert.equal(await send.locator('.payment-review-amount').textContent(), '5 BLUN');
    await send.getByRole('button', { name: 'Enviar', exact: true }).click();
    await title('Enviar 5 BLUN').waitFor();
    await page.keyboard.type('750414');
    await title('senha errada').waitFor();
    assert.equal(published.size, 0);
    await page.keyboard.type(pin);
    await page.locator('[data-receipt-status="published"]').waitFor();
    const persisted = await page.evaluate(name => JSON.parse(localStorage.getItem(name)), key);
    assert.equal(persisted.paymentIntents.length, 0);
    assert.equal(persisted.sent.length, 1);
    assert.equal(persisted.sent[0].txidHex, txidHex);
    assert.equal(persisted.sent[0].bytes, signature);
    assert.deepEqual([...published], [signature]);
    assert.deepEqual(errors, []);
    console.log(`✓ ${engine.name()} ${viewport.width}px · retomada após reabrir, PIN obrigatório e publicação do mesmo pagamento no relay simulado`);
  } finally { await browser.close(); }
}

async function verifyPoolOnAndroid() {
  active = candidate;
  online = true;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ ...devices['Pixel 7'], locale: 'pt-BR', reducedMotion: 'reduce' });
    await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
    let conectado = false;
    await context.routeWebSocket(/^wss?:/, socket => {
      if (!conectado) return socket.close();
      socket.onMessage(data => {
        const [tipo, id] = JSON.parse(data);
        if (tipo === 'REQ') socket.send(JSON.stringify(['EOSE', id]));
        if (tipo === 'EVENT') socket.send(JSON.stringify(['OK', id.id, true, '']));
      });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Criar carteira nova').click();
    await page.getByText('crie uma senha de 6 números', { exact: true }).waitFor();
    await page.keyboard.type(pin);
    await page.getByText('repita a senha', { exact: true }).waitFor();
    await page.keyboard.type(pin);
    await button('Anotei no papel').click();
    await button('Fechar carteira').click();

    await page.clock.install();
    await button('Mineração').click();
    await page.waitForFunction(() => Boolean(JSON.parse(localStorage.getItem('blokun.keys.blokun-1'))?.['pool.pool.lista']));
    await page.clock.runFor(93_000);
    const indicacao = page.locator('.universe-mine-state');
    await indicacao.filter({ hasText: 'A pool não respondeu a tempo' }).waitFor();
    assert.equal(await button('Mineração').getAttribute('aria-pressed'), 'false');
    await button('Pool de mineração').click();
    await button('Minerar sozinho').click();
    await indicacao.filter({ hasText: /solo ·/ }).waitFor();
    await button('Parar mineração solo').click();
    await page.waitForFunction(() => document.querySelector('.main-mine').getAttribute('aria-pressed') === 'false');

    conectado = true;
    await button('Minerar na pool').click();
    await page.clock.runFor(65_000);
    await indicacao.filter({ hasText: /pool ·/ }).waitFor();
    assert.deepEqual(errors, []);
    console.log('✓ Chromium Android emulado · falha visível, solo por escolha e nova conexão à pool');
  } finally { await browser.close(); }
}

try {
  const fixture = await recoveryFixture();
  for (const [engine, viewport] of [[chromium, { width: 1440, height: 900 }], [webkit, { width: 390, height: 844 }]]) {
    await verify(engine, viewport, candidate);
    if (published) await verify(engine, viewport, published, true);
    await verifyRecovery(engine, viewport, fixture);
  }
  await verifyPoolOnAndroid();
} finally { server.close(); }
