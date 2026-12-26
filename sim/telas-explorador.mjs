// Transparência com o Endereço Raiz, em navegador de verdade: contagem da ativação, endereços fixos, pagamentos e as
// três recuperações, nos quatro idiomas, no celular e no computador. E uma rede sem a proposta, igual a hoje.
// Uso: npm run build && node --no-warnings sim/telas-explorador.mjs [pasta das imagens]   (precisa de ws e playwright)
Object.assign(process.env, { BLOKUN_TEST_GENESIS: '1796860800', BLOKUN_TEST_POW: 'sha256', BLOKUN_TEST_MATURITY: '3', BLOKUN_TEST_RAIZ: '20,6,4' });
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = await import('playwright');
const { startRelay } = await import('./relay-local.mjs'), { buildSim } = await import('./build-sim.mjs'), { leitorRaiz } = await import('../relay/raiz.js');
const { Chain, memoryChainStore } = await import('../src/core/chain.js'), { NostrSync } = await import('../src/transport/nostr.js'), { addressToText } = await import('../src/core/address.js');
const { criarRaiz } = await import('../src/core/raiz.js'), { minerar, vazios, moedaSimples, pagar, saidaRaiz, gastarRaiz, destravar, devolver, segundoDeposito, chave, COIN } = await import('../tests/raiz-util.mjs');
const { toHex } = await import('../src/core/bytes.js'), { LANGUAGES } = await import('../src/ui/i18n.js'), { translations } = await import('../src/ui/language-catalog.js'), { zhHansTranslations } = await import('../src/ui/language-catalog-zh.js');

const PORTA = 7900 + Math.floor(Math.random() * 90), fotos = process.argv[2] ?? '/tmp/telas-explorador'; mkdirSync(fotos, { recursive: true });
const relay = await startRelay(PORTA, { livre: true, leitorRaiz: leitorRaiz() }), www = fileURLToPath(buildSim(relay.url));
const server = http.createServer((q, r) => { const p = join(www, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0])); if (!existsSync(p) || statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml' }[extname(p)] || 'application/octet-stream' }); r.end(readFileSync(p)); }).listen(PORTA + 100);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const ate = async (f, o, ms = 40_000) => { const t = Date.now(); for (;;) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; if (Date.now() - t > ms) throw new Error('não aconteceu: ' + o); await espera(250); } };
let ok = 0; const passo = (m) => { ok++; console.log('  ✓ ' + m); };
const ES = new Map(translations.map(([k, en, es]) => [k, { en, es }])), ZH = new Map(zhHansTranslations), dizer = (k, l) => l === 'pt-BR' ? k : l === 'zh-Hans' ? ZH.get(k) : ES.get(k)[l];

const c = await new Chain(memoryChainStore()).init(), guarda = new Map(), sync = new NostrSync(c, { relays: [relay.url], store: { get: (k) => guarda.get(k) ?? null, set: (k, v) => guarda.set(k, v) } }); sync.start();
const aceito = (r) => { assert.equal(r.status, 'aceito', r.reason); return r; }, comum = async (i, value) => ({ value, addr: (await chave(i)).addr });
const browser = await chromium.launch(), erros = [];
async function abrir(rota, { lingua = 'pt-BR', viewport = { width: 390, height: 844 }, raiz = '20,6,4' } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.addInitScript(([l, r]) => { Object.assign(globalThis, { BLOKUN_TEST_GENESIS: 1796860800, BLOKUN_TEST_POW: 'sha256', BLOKUN_TEST_MATURITY: 3, ...(r ? { BLOKUN_TEST_RAIZ: r } : {}) }); localStorage.setItem('blokun.language', l); }, [lingua, raiz]);
  const p = await ctx.newPage(); p.on('pageerror', (e) => erros.push(`${rota}: ${e.message}`)); await p.goto(`http://localhost:${PORTA + 100}/#${rota}`); return p;
}
const texto = (p) => p.locator('.transparency').innerText(), foto = (p, n) => p.screenshot({ path: join(fotos, n + '.png'), fullPage: true });
const cabeNaTela = async (p, o) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'passa da largura: ' + o);
const inclui = (p, trecho, o = trecho) => ate(async () => (await texto(p)).includes(trecho), o);

async function saidaRica() {
  const dono = await criarRaiz(new Uint8Array(32).fill(9), 3); await minerar(c, { cb: Array.from({ length: 5 }, () => saidaRaiz({ tipo: 3, endereco: dono.endereco }, 10 * COIN)).slice(0, 1).concat([{ value: 40 * COIN, addr: (await chave(900)).addr }]) });
  for (let i = 0; i < 3; i++) await minerar(c, { cb: [saidaRaiz({ tipo: 3, endereco: dono.endereco }, 50 * COIN)] });
  for (const viewport of [{ width: 360, height: 740 }, { width: 1280, height: 900 }]) { const t = await abrir('scan', { viewport }); await ate(async () => await t.locator('.nw-rich .tp-fixo').count() === 1, 'marca de fixo na lista dos maiores'); await cabeNaTela(t, 'maiores'); await t.locator('.nw-rich').screenshot({ path: join(fotos, `11-maiores-${viewport.width}.png`) }); await t.locator('.nw-rich-row').filter({ hasText: 'fixo' }).click(); await inclui(t, 'Endereço fixo'); await inclui(t, 'Recompensas de mineração'); await t.context().close(); }
  return 'lista dos maiores: marca o endereço fixo, abre e mostra as recompensas de mineração';
}

try {
  // antes, contando, aprovado e ativo, na mesma página aberta
  await vazios(c, 2); const casa = await abrir('scan'); await inclui(casa, 'a contagem começa no bloco #20'); await casa.locator('.nw-marcos').screenshot({ path: join(fotos, '01-antes.png') });
  const ms = []; for (let i = 0; i < 9; i++) ms.push(await moedaSimples(c, 100 + i)); while (c.height < 21) await vazios(c, 1); await inclui(casa, '2 / 4'); await inclui(casa, 'contagem de 6 blocos · faltam 4'); await casa.locator('.nw-marcos').screenshot({ path: join(fotos, '02-contando.png') }); await foto(casa, '02-inicio');
  while (c.height < 25) await vazios(c, 1); await inclui(casa, 'começa no bloco #32'); while (c.height < 31) await vazios(c, 1); await inclui(casa, 'desde o bloco #32'); await casa.locator('.nw-marcos').screenshot({ path: join(fotos, '03-ativo.png') }); await cabeNaTela(casa, 'início'); passo('ativação: em breve, contagem, aprovado e ativo aparecem sozinhos');

  const raiz = await criarRaiz(new Uint8Array(32).fill(3), 3), fixo = await addressToText(raiz.endereco, 3), dev = { type: 1, addr: (await chave(150)).addr };
  const p = await pagar([ms[0]], [saidaRaiz(raiz, 30 * COIN), saidaRaiz(raiz, 15 * COIN), await comum(140, 5 * COIN)]); aceito(await minerar(c, { txs: [p.bytes] })); await vazios(c, 12);
  const m = await gastarRaiz([{ txid: p.id, idx: 0, value: 30 * COIN, raiz, chave: 0 }, ms[1]], [await comum(141, 79 * COIN)], { devolucao: dev }); aceito(await minerar(c, { txs: [m.bytes], taxas: COIN }));
  const u = { txid: p.id, idx: 1, value: 15 * COIN, raiz, chave: 1 }, orfa = await gastarRaiz([{ ...u, txid: '77'.repeat(32) }], [await comum(142, COIN)]), v3 = await destravar(u, orfa); aceito(await minerar(c, { txs: [v3.bytes], taxas: 150_000 }));
  const e = await pagar([ms[2]], [{ value: 10 * COIN, addr: (await chave(101)).addr }, { value: 5 * COIN, addr: (await chave(101)).addr }, await comum(143, 35 * COIN)]); aceito(await minerar(c, { txs: [e.bytes] })); const v5 = await segundoDeposito(m, 1, [{ txid: e.id, idx: 0, value: 10 * COIN }, { txid: e.id, idx: 1, value: 5 * COIN }]); aceito(await minerar(c, { txs: [v5.bytes], taxas: 150_000 }));
  const cheia = await criarRaiz(new Uint8Array(32).fill(7), 3), r3 = { tipo: 3, endereco: cheia.endereco }, encher = async (i, q) => aceito(await minerar(c, { txs: [(await pagar([ms[i]], [...Array.from({ length: q }, () => saidaRaiz(r3, 1000)), await comum(144 + i, 50 * COIN - q * 1000)])).bytes] }));
  await encher(3, 254); await encher(4, 254); await encher(5, 4); const morto = await gastarRaiz([ms[6], ms[7]], [saidaRaiz(r3, 100 * COIN)], { devolucao: dev }), v4 = await devolver(morto, [ms[6], ms[7]]); aceito(await minerar(c, { txs: [v4.bytes], taxas: 1_000_000 })); await vazios(c, 1);
  const textoCheia = await addressToText(cheia.endereco, 3);

  const pag = await abrir(`scan/tx/${p.id}`); await ate(async () => await pag.locator('.tp-fixo').count() === 2, 'duas marcas de endereço fixo'); await foto(pag, '04-pagamento'); await pag.locator('.tp-flow .tp-link').filter({ hasText: fixo.slice(0, 10) }).first().click(); await inclui(pag, 'Endereço fixo'); assert.equal((await pag.locator('.tp-code').first().innerText()).trim(), fixo);
  await inclui(pag, '3 de 512'); assert.match(await texto(pag), /14,9985/); assert.match(await texto(pag), /Moeda destravada/); await foto(pag, '05-endereco-fixo'); passo('do pagamento ao endereço fixo: texto certo para copiar, 3 de 512 recebidos, saldo exato');
  await pag.locator('.tp-share').click(); await espera(300); const linkado = await pag.evaluate(() => navigator.clipboard.readText()); assert.ok(linkado.endsWith(`#scan/endereco/${fixo}`), linkado); passo('link do endereço fixo pode ser compartilhado');
  const casa2 = await abrir('scan'); await ate(async () => (await texto(casa2)).includes(`#${c.height}`), 'cadeia inteira'); await casa2.locator('.tp-search-input').fill(fixo.toUpperCase()); await casa2.locator('.tp-search-input').press('Enter'); await inclui(casa2, '3 de 512'); passo('busca aceita endereço fixo');

  await vazios(c, 1); const rico = await saidaRica(); passo(rico);
  const telas = [['06-misto', `scan/tx/${m.id}`, 'Se não puder valer, volta para', '1'], ['07-destravada', `scan/tx/${v3.id}`, 'Uma moeda presa voltou para o mesmo endereço fixo.', '0,0015'], ['08-devolucao', `scan/tx/${v4.id}`, 'O pagamento original não podia mais valer. As moedas voltaram para quem pagou.', '0,01'],
    ['09-segundo', `scan/tx/${v5.id}`, 'O endereço de uso único já tinha feito um envio. O novo depósito foi para o dono.', '0,0015'], ['10-cheio', `scan/endereco/${textoCheia}`, 'Cheio: não recebe mais pagamentos', null]];
  for (const { code } of LANGUAGES) {
    for (const [nome, rota, frase, taxa] of telas) for (const viewport of code === 'pt-BR' ? [{ width: 390, height: 844 }, { width: 1280, height: 900 }] : [{ width: 360, height: 740 }]) {
      const t = await abrir(rota, { lingua: code, viewport }); await inclui(t, dizer(frase, code), `${code}: ${frase}`); await cabeNaTela(t, `${nome} ${code}`);
      if (code === 'pt-BR' && taxa) await inclui(t, `taxa ${taxa} BLUN`); if (code !== 'pt-BR') assert.doesNotMatch(await texto(t), /origem|Conferindo|Endereço|Pagamento|Devolução|fixo/, `${nome} em ${code} sem português`); await foto(t, `${nome}-${code}-${viewport.width}`); await t.context().close();
    }
    if (code === 'pt-BR') { const t = await abrir(`scan/endereco/${textoCheia}`); await inclui(t, '+0,00004 BLUN', 'depósito pequeno com o valor inteiro'); await t.context().close(); }
    passo(`${code}: pagamento misto, três recuperações e endereço cheio`);
  }
  const antes = await abrir('scan', { raiz: null, lingua: 'pt-BR' }); await inclui(antes, 'Distribuição da mineração'); await espera(2500); assert.doesNotMatch(await texto(antes), /endereço fixo|Em breve/i); assert.equal(await antes.locator('.nw-marcos .tp-stat').count(), 4); passo('rede sem a proposta: nada novo na tela');
  assert.deepEqual(erros, []); passo('nenhum erro nas páginas');
  console.log(`\n${ok} passos da Transparência passaram · imagens em ${fotos}`);
} catch (x) {
  console.log('  ✗ ' + x.message.split('\n')[0]); console.log(x.stack.split('\n').filter((l) => l.includes('telas-explorador')).slice(0, 2).join('\n')); console.log('erros:', erros.slice(0, 5));
  const ab = browser.contexts().flatMap((q) => q.pages()).at(-1); if (ab) { await foto(ab, 'erro').catch(() => {}); console.log((await ab.locator('body').innerText().catch(() => '')).replace(/\n+/g, ' | ').slice(0, 900)); }
  process.exitCode = 1;
}
await browser.close(); sync.destroy(); server.close(); relay.close(); process.exit();
