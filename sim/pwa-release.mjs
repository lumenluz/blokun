import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { addressFromText, addressToText } from '../src/core/address.js';
import { encodeBlock, hashMeetsTarget } from '../src/core/block.js';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { COIN, NETWORKS } from '../src/core/params.js';
import { toHex } from '../src/core/bytes.js';
import { PROJECT_PAYMENT_BATCHES, projectRecipients } from '../src/ui/project-addresses.js';
import { KIND_BLOCK, KIND_TX } from '../src/transport/nostr.js';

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
  try { assets.set('version.json', { type: 'application/json', bytes: await readFile(join(directory, 'version.json')) }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const build = assets.get('index.html').bytes.toString().match(/name="blokun-build" content="([a-f0-9]{16})"/)?.[1];
  assert.ok(build && assets.get('sw.js').bytes.toString().includes(`const BUILD = '${build}';`), 'HTML e service worker da versão precisam coincidir.');
  return { assets, build };
}

const candidate = await readRelease(fileURLToPath(new URL('../dist/', import.meta.url)));
assert.equal(JSON.parse(candidate.assets.get('version.json').bytes).build, candidate.build);
const published = process.argv[2] ? await readRelease(process.argv[2]) : null;
let active = candidate;
let cachedIndex = null;
let versionedIndexReady = true;
let finishStaleProbe = null;
let updateProbes = 0;

const server = createServer((req, res) => {
  const endpoint = new URL(req.url, 'http://localhost');
  const name = endpoint.pathname.slice(1) || 'index.html';
  const versioned = endpoint.searchParams.has('blokun-update');
  if (name === 'index.html' && versioned) updateProbes++;
  const install = endpoint.searchParams.get('blokun-build') === candidate.build;
  const asset = name === 'index.html' && cachedIndex && (!(versioned || install) || !versionedIndexReady)
    ? cachedIndex : active.assets.get(name);
  if (!online || !asset) { res.writeHead(online ? 404 : 503); res.end(); return; }
  res.writeHead(200, { 'content-type': asset.type, 'cache-control': 'no-store' });
  if (name === 'index.html' && versioned && !versionedIndexReady) {
    // A resposta de uma CDN atrasada já chegou, mas o corpo ainda está sendo baixado.
    const firstChunk = 2048;
    res.write(asset.bytes.subarray(0, firstChunk));
    finishStaleProbe = () => {
      finishStaleProbe = null;
      res.end(asset.bytes.subarray(firstChunk));
    };
    return;
  }
  res.end(asset.bytes);
}).listen(0, '127.0.0.1');
await once(server, 'listening');
const url = `http://127.0.0.1:${server.address().port}/`;

async function verify(engine, viewport, initial, upgrading = false) {
  active = initial;
  online = true;
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ reducedMotion: 'reduce', locale: 'pt-BR', viewport });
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
      await button('Menu').click();
      await button('Segurança e backup').click();
      await button('Frase secreta').click();
      await title('senha para mostrar as palavras').waitFor();
      await page.keyboard.type(pin);
      assert.ok((await readWords()) === originalWords, 'A atualização precisa preservar a identidade da carteira.');
      console.log(`✓ ${engine.name()} ${viewport.width}px · carteira existente aberta no candidato com o mesmo PIN e as mesmas 17 palavras (${initial.build} → ${candidate.build})`);
    }

    await button('Fechar carteira').click();
    if (!upgrading && candidate.assets.get('index.html').bytes.includes('name="blokun-linux-miner-sha256"')) {
      await page.evaluate(() => {
        globalThis.testClipboard = { allowed: true, value: null };
        Object.defineProperty(globalThis, 'ClipboardItem', { configurable: true, value: class {
          constructor(content) { this.content = content; }
          getType(type) { return this.content[type]; }
        } });
        async function write(value) {
          if (!testClipboard.allowed) throw new DOMException('clipboard', 'NotAllowedError');
          testClipboard.value = value;
        }
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: write, async write([item]) {
          await write(await (await item.getType('text/plain')).text());
        } } });
        document.execCommand = () => false;
      });
      const cloud = button(/minerar na nuvem: copiar comando/i);
      await cloud.click();
      await page.waitForFunction(() => !document.querySelector('.universe-cloud-shortcut[aria-busy="true"]'), null, { timeout: 90_000 });
      const { command, addresses } = await page.evaluate(() => ({
        command: globalThis.testClipboard.value,
        addresses: JSON.parse(localStorage.getItem('blokun.keys.blokun-1')).pcMiningAddresses?.slice(0, 100),
      }));
      assert.ok(command, 'O navegador precisa entregar o comando ao clipboard quando autorizado.');
      const included = command.match(/\bblk1[a-z0-9]{60}\b/g) ?? [];
      assert.equal(included.length, 100);
      assert.deepEqual(included, addresses, 'O comando precisa conter os endereços da carteira aberta na tela.');
      assert.ok(command.includes('sha256sum') && command.endsWith('./minerar-gpu.sh # Blokun'));
      await page.evaluate(() => { globalThis.testClipboard.allowed = false; });
      await cloud.click();
      const dialog = page.getByRole('dialog', { name: 'Copie o comando e cole no terminal do servidor.' });
      await dialog.waitFor();
      assert.equal(await dialog.locator('textarea').inputValue(), command);
      async function expectScript(downloadButton) {
        const pending = page.waitForEvent('download');
        await downloadButton.click();
        const file = await pending;
        assert.equal(file.suggestedFilename(), 'minerar-blokun.sh');
        assert.equal(await readFile(await file.path(), 'utf8'), '#!/usr/bin/env bash\n' + command + '\n');
      }
      await expectScript(dialog.getByRole('button', { name: 'Baixar script Linux', exact: true }));
      await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
      await button('Carteira').click();
      await button('Menu').click();
      await button('Minerador do computador').click();
      await expectScript(button('Baixar script Linux'));
      await button('Fechar carteira').click();
      // carteira que copiou o comando antes da regra atual da pool: vê o aviso; copiar de novo resolve
      const aviso = page.locator('.miner-update');
      assert.equal(await aviso.isVisible(), false, 'quem acabou de copiar não vê o aviso');
      await page.evaluate(() => { const chave = 'blokun.keys.blokun-1', estado = JSON.parse(localStorage.getItem(chave)); delete estado.pcMinerRegra; localStorage.setItem(chave, JSON.stringify(estado)); });
      await page.reload();
      await openExisting();
      await aviso.waitFor(); assert.match(await aviso.locator('p').textContent(), /já não divide com a pool/);
      const caixa = await aviso.boundingBox();
      assert.ok(caixa.x >= 0 && caixa.x + caixa.width <= viewport.width && caixa.y >= 0 && caixa.y + caixa.height <= viewport.height, 'o aviso cabe na tela');
      if (process.env.FOTO_AVISO) await page.screenshot({ path: `${process.env.FOTO_AVISO}-${engine.name()}-${viewport.width}.png` });
      await aviso.getByRole('button', { name: 'Copiar comando da nuvem' }).click();
      await aviso.waitFor({ state: 'hidden' });
      const copia = page.locator('.server-command-dialog');
      if (await copia.isVisible()) await copia.getByRole('button', { name: 'Fechar', exact: true }).click();
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('blokun.keys.blokun-1')).pcMinerRegra), 4);
      // quem segue a regra 2, ou baixou a 3 com o sinal antigo, ainda divide: o aviso diz até quando
      for (const regra of [2, 3]) {
        await page.evaluate((r) => { const chave = 'blokun.keys.blokun-1', estado = JSON.parse(localStorage.getItem(chave)); estado.pcMinerRegra = r; localStorage.setItem(chave, JSON.stringify(estado)); }, regra);
        await page.reload(); await openExisting(); await aviso.waitFor();
        assert.match(await aviso.locator('p').textContent(), /antes do bloco #3\.200/); if (process.env.FOTO_AVISO) await page.screenshot({ path: `${process.env.FOTO_AVISO}-regra${regra}-${engine.name()}-${viewport.width}.png` });
        await aviso.getByRole('button', { name: 'Já atualizei' }).click(); await aviso.waitFor({ state: 'hidden' });
      }
      console.log(`✓ ${engine.name()} ${viewport.width}px · cópia e download do script Linux com os mesmos 100 endereços da carteira`);
    }
    await button('Ocultar saldo').click();
    assert.equal(await page.locator('.universe-balance-value').textContent(), '••••');
    await button('Carteira').click();
    assert.equal(await page.locator('.wallet-balance').textContent(), '•••• BLUN');

    online = false;
    const offlineVersion = new URL(page.url());
    offlineVersion.searchParams.set('blokun-update', candidate.build);
    assert.ok((await page.goto(offlineVersion.href)).ok(), 'A PWA deve reabrir em uma navegação de atualização quando a origem retorna 503.');
    await verifyRelease(candidate.build);
    await openExisting();
    await button('Mostrar saldo').click();
    assert.notEqual(await page.locator('.universe-balance-value').textContent(), '••••');
    assert.deepEqual(errors, []);
    console.log(`✓ ${engine.name()} ${viewport.width}px · abertura, PIN, 17 palavras, QR, saldo ocultável e reabertura com origem indisponível`);
  } finally { await browser.close(); }
}

async function mineFixtureBlock(chain, wallet) {
  const template = await chain.template(await wallet.minerAddress(), 'simulação de retomada');
  const header = Buffer.from(template.headerBytes);
  let nonce = 0;
  do { header.writeUInt32BE(nonce++, header.length - 4); }
  while (!hashMeetsTarget(createHash('sha256').update(header).digest(), template.target));
  const bytes = encodeBlock({ ...template.header, nonce: header.subarray(-8) }, template.txs);
  const result = await chain.addBlock(bytes);
  assert.equal(result.status, 'aceito');
  return { hex: result.hex, height: chain.height, bytes: [...bytes] };
}

async function recoveryFixture() {
  const net = { ...NETWORKS.principal, trabalhoMinimo: null, genesisTime: 1_735_689_600, pow: { algo: 'sha256' }, powLimitBits: 16, coinbaseMaturity: 2 };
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
    blocks.push(await mineFixtureBlock(chain, wallet));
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

async function seedBlocks(page, net, blocks) {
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
}

async function verifyRecovery(engine, viewport, fixture) {
  active = candidate;
  online = true;
  const { net, state, blocks, address, txidHex, signature } = fixture;
  const key = `blokun.keys.${net.id}`;
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ reducedMotion: 'reduce', locale: 'pt-BR', viewport,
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
    await seedBlocks(page, net, blocks);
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

async function balanceFixture(net) {
  let now = net.genesisTime;
  const chain = await new Chain(memoryChainStore(), { net, clock: () => now }).init();
  const wallet = new KeyWallet(memoryKeyStore());
  const sender = new KeyWallet(memoryKeyStore());
  const phrase = await wallet.createNew();
  await sender.createNew();
  await wallet.setPin(pin);
  const addresses = [await wallet.newAddress()];
  const oldState = JSON.stringify(wallet.state);
  addresses.push(await wallet.newAddress());

  const restored = new KeyWallet(memoryKeyStore());
  await restored.restore(phrase);
  await restored.setPin(pin);
  const blocks = [];
  async function mine() {
    now += net.blockTime;
    blocks.push(await mineFixtureBlock(chain, sender));
  }
  for (let i = 0; i < net.coinbaseMaturity; i++) await mine();
  for (const address of addresses) {
    const { bytes } = await sender.pay(chain, address, COIN, 0, { channel: 'internet' });
    assert.equal((await chain.addTx(bytes)).status, 'aceita');
    await mine();
  }
  return { net, blocks, oldState, restoredState: JSON.stringify(restored.state) };
}

async function verifyBalanceCatchup(engine, viewport, { net, blocks, oldState, restoredState }) {
  active = published ?? candidate;
  online = true;
  const browser = await engine.launch();
  try {
    let relayAvailable = false;
    const latest = blocks.at(-1);
    const event = { kind: KIND_BLOCK, tags: [['t', net.id], ['x', latest.hex], ['h', String(latest.height)]],
      content: Buffer.from(latest.bytes).toString('base64') };
    async function openWallet(state, storedBlocks) {
      const context = await browser.newContext({ reducedMotion: 'reduce', locale: 'pt-BR', viewport,
        storageState: { cookies: [], origins: [{ origin: new URL(url).origin, localStorage: [
          { name: `blokun.keys.${net.id}`, value: state },
        ] }] } });
      await context.addInitScript(({ genesisTime, maturity }) => {
        globalThis.BLOKUN_TEST_GENESIS = genesisTime;
        globalThis.BLOKUN_TEST_MATURITY = maturity;
        globalThis.BLOKUN_TEST_POW = 'sha256';
      }, { genesisTime: net.genesisTime, maturity: net.coinbaseMaturity });
      await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
      await context.routeWebSocket(/^wss?:/, socket => socket.onMessage(message => {
        const [type, id, filter] = JSON.parse(message);
        if (!relayAvailable || type !== 'REQ') return;
        if (!filter['#h'] || filter['#h'].includes(String(latest.height))) {
          socket.send(JSON.stringify(['EVENT', id, event]));
        }
        socket.send(JSON.stringify(['EOSE', id]));
      }));
      const page = await context.newPage();
      await page.goto(url);
      await page.getByRole('button', { name: /^entrar$/i }).waitFor();
      await seedBlocks(page, net, storedBlocks);
      return page;
    }
    async function unlockWallet(page) {
      await page.getByRole('button', { name: /^entrar$/i }).click();
      await page.getByText('digite sua senha', { exact: true }).waitFor();
      await page.keyboard.type(pin);
      await page.getByRole('button', { name: 'Carteira', exact: true }).click();
    }
    async function expectBalance(page, amount, count) {
      await page.locator('.wallet-balance').getByText(`${amount} BLUN`, { exact: true }).waitFor();
      const menu = page.getByRole('button', { name: 'Menu', exact: true });
      if (await menu.isVisible()) {
        await menu.click();
        await page.getByRole('button', { name: 'Movimentações', exact: true }).click();
      } else {
        await page.locator('.wallet-history').getByText('Movimentações', { exact: true }).click();
      }
      await page.getByRole('button', { name: `Transferências (${count})`, exact: true }).waitFor();
    }

    const old = await openWallet(oldState, blocks.slice(0, -1));
    await unlockWallet(old);
    await expectBalance(old, 1, 1);
    active = candidate;
    await old.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    await old.reload();
    await unlockWallet(old);
    await old.getByText(`Saldo local até o bloco #${latest.height - 1}`, { exact: true }).waitFor();
    relayAvailable = true;
    await old.evaluate(() => dispatchEvent(new Event('online')));
    await expectBalance(old, 2, 2);
    await old.getByText(`Saldo local até o bloco #${latest.height}`, { exact: true }).waitFor({ state: 'hidden' });

    const fresh = await openWallet(restoredState, blocks);
    await unlockWallet(fresh);
    await expectBalance(fresh, 2, 2);
    console.log(`✓ ${engine.name()} ${viewport.width}px · após atualizar e recuperar a rede, a carteira existente e a restaurada mostram os mesmos 2 BLUN e 2 pagamentos`);
  } finally { await browser.close(); }
}

async function verifyProjectMenuOwnership() {
  const fee = toHex(await addressFromText(PROJECT_PAYMENT_BATCHES[0].first));
  const donations = toHex(await addressFromText(PROJECT_PAYMENT_BATCHES[1].first));
  const wallet = { ready: true, master: {}, state: {}, isMine: hex => hex === fee };
  assert.deepEqual([...await projectRecipients(wallet)], [['pool-fee', fee]]);
  wallet.isMine = hex => hex === donations;
  assert.deepEqual([...await projectRecipients(wallet)], [['donations', donations]]);
  wallet.isMine = () => false;
  assert.equal((await projectRecipients(wallet)).size, 0);
  console.log('✓ lotes do projeto só aparecem para a finalidade reconhecida na carteira aberta');
}

/** Aparelho que ainda não viu o trabalho conhecido da rede: nada confirmado, nada pago, nada minerado. Ao alcançar, tudo volta sozinho. */
async function verifyMinimumWork(engine, viewport, { net, blocks, oldState }) {
  active = candidate; online = true;
  const minimo = (blocks.length + 0.5) * 2 ** net.powLimitBits; // só o último bloco alcança (o bloco zero também conta trabalho)
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ reducedMotion: 'reduce', locale: 'pt-BR', viewport,
      storageState: { cookies: [], origins: [{ origin: new URL(url).origin, localStorage: [{ name: `blokun.keys.${net.id}`, value: oldState }] }] } });
    await context.addInitScript(({ genesisTime, maturity, trabalho }) => {
      Object.assign(globalThis, { BLOKUN_TEST_GENESIS: genesisTime, BLOKUN_TEST_MATURITY: maturity, BLOKUN_TEST_POW: 'sha256', BLOKUN_TEST_TRABALHO: trabalho });
    }, { genesisTime: net.genesisTime, maturity: net.coinbaseMaturity, trabalho: minimo });
    await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
    let entregar = false; const enviados = [], ultimo = blocks.at(-1);
    const evento = { kind: KIND_BLOCK, tags: [['t', net.id], ['x', ultimo.hex], ['h', String(ultimo.height)]], content: Buffer.from(ultimo.bytes).toString('base64') };
    await context.routeWebSocket(/^wss?:/, socket => socket.onMessage(data => {
      const [type, id] = JSON.parse(data);
      if (type === 'EVENT') { if (id.kind === KIND_TX) enviados.push(id); socket.send(JSON.stringify(['OK', id.id, true, ''])); }
      if (type !== 'REQ') return;
      if (entregar) socket.send(JSON.stringify(['EVENT', id, evento]));
      socket.send(JSON.stringify(['EOSE', id]));
    }));
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(20_000);
    const button = name => page.getByRole('button', { name, exact: true });
    const foto = async nome => { if (process.env.FOTO_TRABALHO) await page.screenshot({ path: `${process.env.FOTO_TRABALHO}-${nome}-${engine.name()}-${viewport.width}.png` }); };
    await page.goto(url); await button(/^entrar$/i).waitFor();
    await seedBlocks(page, net, blocks.slice(0, -1));
    await button(/^entrar$/i).click(); await page.getByText('digite sua senha', { exact: true }).waitFor(); await page.keyboard.type(pin);
    await button('Carteira').click();
    await page.locator('.wallet-balance').getByText(/^0(,0+)? BLUN$/).waitFor();
    await page.getByText(/1 pendentes/).first().waitFor(); await foto('carteira');
    const texto = await page.locator('body').innerText();
    assert.ok(!/[1-9]\d* confirmaç/.test(texto), 'nenhuma confirmação pode aparecer');
    assert.ok(!texto.includes('Verificado via internet')); assert.ok(!/confirmado no bloco/i.test(texto));
    const menu = button('Menu');
    if (await menu.isVisible()) { await menu.click(); await button('Movimentações').click(); } else await page.locator('.wallet-history').getByText('Movimentações', { exact: true }).click();
    await button('Transferências (1)').waitFor(); await page.locator('.wallet-entry').getByText(/0 confirmações/).first().waitFor(); await foto('historico');
    await page.locator('.wallet-entry').first().click(); await page.getByText('Aguardando validação').first().waitFor(); await foto('recibo');
    assert.equal(await page.getByText('Recebido', { exact: true }).count(), 0, 'o recibo não pode dizer Recebido');
    await button('Voltar ao universo').click();
    await button('Transferir').click();
    const send = page.getByRole('region', { name: 'Enviar pela internet' });
    if (await send.count() === 0) await button('Enviar').first().click();
    const destino = await addressToText(await (async () => { const w = new KeyWallet(memoryKeyStore()); await w.createNew(); return w.newAddress(); })());
    await send.getByLabel('Endereço do destinatário').fill(destino); await send.getByLabel('Valor em BLUN').fill('0,5');
    await send.getByRole('button', { name: /^(Revisar|Continuar)/ }).click();
    await send.getByText('O aparelho ainda está baixando a cadeia. Tente de novo quando terminar.').waitFor(); await foto('enviar');
    assert.equal(enviados.length, 0);
    // Minerar sozinho ou na pool: não começa.
    await button('Voltar ao universo').click(); await button('Mineração').click();
    await page.getByText(/^Baixando a cadeia: #\d+/).first().waitFor(); await foto('minerar');
    entregar = true; await page.evaluate(() => dispatchEvent(new Event('online')));
    if (!await page.locator('.wallet-balance').isVisible()) await button('Carteira').click();
    await page.locator('.wallet-balance').getByText('2 BLUN', { exact: true }).waitFor(); await foto('depois');
    assert.deepEqual(errors, []);
    console.log(`✓ ${engine.name()} ${viewport.width}px · abaixo do trabalho conhecido: saldo pendente, sem confirmação e sem pagar; ao alcançar, o saldo volta sozinho`);
  } finally { await browser.close(); }
}

async function verifyAutomaticUpdate(engine, viewport, { net, oldState }) {
  // A release with the new update client, but a different deterministic build identifier.
  const previous = { build: '1234567890abcdef', assets: new Map(candidate.assets) };
  for (const name of ['index.html', 'sw.js', 'version.json']) {
    const asset = candidate.assets.get(name);
    const bytes = Buffer.from(asset.bytes.toString().replace(candidate.build, previous.build)
      .replace(/const CACHE = 'blokun-[a-f0-9]{12}'/, "const CACHE = 'blokun-1234567890ab'"));
    previous.assets.set(name, { ...asset, bytes });
  }
  active = previous;
  online = true;
  const browser = await engine.launch();
  try {
    const key = `blokun.keys.${net.id}`;
    const context = await browser.newContext({ reducedMotion: 'reduce', viewport, locale: 'pt-BR', storageState: { cookies: [], origins: [
      { origin: new URL(url).origin, localStorage: [{ name: key, value: oldState }] },
    ] } });
    await context.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
    await context.routeWebSocket(/^wss?:/, socket => socket.close());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(15_000);
    const button = name => page.getByRole('button', { name, exact: true });
    const label = text => page.getByText(text, { exact: true });
    const build = () => page.locator('meta[name="blokun-build"]').getAttribute('content');
    const storedLock = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)).lock, key);
    async function unlock() {
      await button(/^entrar$/i).click();
      await label('digite sua senha').waitFor();
      await page.keyboard.type(pin);
      await button('Carteira').waitFor();
    }

    await page.goto(url);
    await unlock();
    assert.equal(await build(), previous.build);
    await button('Carteira').click();
    await button('Menu').click();
    await button('Movimentações').waitFor();
    assert.equal(await button('Lotes de endereços do projeto').isVisible(), false);
    assert.equal(await button('Remover carteira deste aparelho').isVisible(), false);
    if (process.env.BLOKUN_UI_SCREENSHOTS) {
      await page.screenshot({ path: `sim/menu-${engine.name()}.png` });
    }
    await button('Segurança e backup').click();
    await button('Remover carteira deste aparelho').waitFor();
    await button('Voltar ao menu').click();
    await button('Sincronizar carteira').click();
    await button('Verificar atualização').click();
    await label('Você já está na versão mais recente.').waitFor();

    const lock = await storedLock();
    cachedIndex = previous.assets.get('index.html');
    active = candidate;
    versionedIndexReady = false;
    const probes = updateProbes;
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await label('Nova versão disponível').waitFor();
    assert.equal(await build(), previous.build);
    assert.equal(updateProbes, probes, 'Uma carteira aberta não deve tentar substituir a página.');
    await button('Fechar carteira').click();
    await page.locator('summary[aria-label="Operações"]').click();
    const staleResponse = page.waitForResponse(r => r.url().includes('blokun-update='));
    await button('Trancar').click();
    await label('digite sua senha').waitFor();
    await staleResponse;
    assert.equal(await build(), previous.build, 'O HTML antigo não deve disparar um recarregamento.');
    versionedIndexReady = true;
    assert.ok(finishStaleProbe, 'A primeira consulta ainda precisa estar em andamento.');
    await page.evaluate(() => dispatchEvent(new Event('online')));
    finishStaleProbe();
    await page.waitForFunction(expected => document.querySelector('meta[name="blokun-build"]')?.content === expected, candidate.build);
    assert.equal(new URL(page.url()).searchParams.has('blokun-update'), false);
    assert.deepEqual(await storedLock(), lock);
    await unlock();
    assert.deepEqual(errors, []);
    console.log(`✓ ${engine.name()} ${viewport.width}px · menu, atualização automática na volta da rede, bloqueio com HTML defasado e mesmo PIN após trancar`);
  } finally {
    finishStaleProbe?.();
    cachedIndex = null;
    versionedIndexReady = true;
    await browser.close();
  }
}

try {
  await verifyProjectMenuOwnership();
  const fixture = await recoveryFixture();
  const balance = await balanceFixture(fixture.net);
  for (const [engine, viewport] of [[chromium, { width: 1440, height: 900 }], [webkit, { width: 390, height: 844 }]]) {
    await verify(engine, viewport, candidate);
    if (published) await verify(engine, viewport, published, true);
    await verifyRecovery(engine, viewport, fixture);
    await verifyBalanceCatchup(engine, viewport, balance);
    await verifyMinimumWork(engine, viewport, balance);
    await verifyAutomaticUpdate(engine, viewport, balance);
  }
} finally { server.close(); }
