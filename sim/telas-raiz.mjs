// Endereço Raiz nas telas, com navegadores de verdade: antes da ativação, receber e enviar com endereço fixo, valor que a
// rede recusaria, moedas presas e recuperação, e carteira restaurada só com as 17 palavras.
// Uso: npm run build && node --no-warnings sim/telas-raiz.mjs [pasta das imagens]   (precisa de ws e playwright)
Object.assign(process.env, { BLOKUN_TEST_GENESIS: '1796860800', BLOKUN_TEST_POW: 'sha256', BLOKUN_TEST_MATURITY: '3', BLOKUN_TEST_RAIZ: '1,4,4' });
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = await import('playwright');
const { startRelay } = await import('./relay-local.mjs'), { buildSim } = await import('./build-sim.mjs'), { leitorRaiz } = await import('../relay/raiz.js');
const { Chain, memoryChainStore } = await import('../src/core/chain.js'), { NostrSync } = await import('../src/transport/nostr.js'), { lerEndereco, addressToText } = await import('../src/core/address.js');
const { criarRaiz } = await import('../src/core/raiz.js'), { minerar, vazios, moedaSimples, pagar, saidaRaiz, chave, COIN } = await import('../tests/raiz-util.mjs');
const { toHex } = await import('../src/core/bytes.js'), { lerArquivoEnderecos } = await import('../src/pool/enderecos.js');

const PIN = '123456', PORTA = 7800 + Math.floor(Math.random() * 90), fotos = process.argv[2] ?? '/tmp/telas-raiz'; mkdirSync(fotos, { recursive: true });
const relay = await startRelay(PORTA, { livre: true, leitorRaiz: leitorRaiz() }), www = fileURLToPath(buildSim(relay.url));
{ // só no simulador: o teste consegue fazer uma recuperação falhar, para conferir que o motivo aparece
  const f = join(www, 'index.html'), s = readFileSync(f, 'utf8'), alvo = 'await wallet.destravarPresas(chain)'; assert.equal(s.split(alvo).length, 2);
  // e a raiz de 65.536 usa 1 chave por galho em vez de 64: segundos, não minutos (a de verdade: sim/raiz-grande.mjs)
  const galho = 'nucleo.galho(mestra, corte, parte)'; assert.equal(s.split(galho).length, 2);
  writeFileSync(f, s.replace(galho, 'nucleo.galho(mestra, corte === 6 ? 0 : corte, parte)').replace(alvo, "await (globalThis.recusarEnvios ? Promise.reject(new Error('motivo do teste')) : wallet.destravarPresas(chain))"));
}
const server = http.createServer((q, r) => { const p = join(www, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0])); if (!existsSync(p) || statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml' }[extname(p)] || 'application/octet-stream' }); r.end(readFileSync(p)); }).listen(PORTA + 100);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const ate = async (f, o, ms = 60_000) => { const t = Date.now(); for (;;) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; if (Date.now() - t > ms) throw new Error('não aconteceu: ' + o); await espera(300); } };
let ok = 0; const passo = (m) => { ok++; console.log('  ✓ ' + m); };

// o minerador do teste: cadeia no Node, publicada no mesmo relay
const c = await new Chain(memoryChainStore()).init(), guarda = new Map(), sync = new NostrSync(c, { relays: [relay.url], store: { get: (k) => guarda.get(k) ?? null, set: (k, v) => guarda.set(k, v) } }); sync.start();
const minerarFila = async () => { const t = await c.template((await chave(900)).addr); return minerar(c, { txs: t.txs.slice(1), taxas: t.fees }); };

const browser = await chromium.launch(), erros = [];
async function aparelho(nome, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => { Object.assign(globalThis, { BLOKUN_TEST_GENESIS: 1796860800, BLOKUN_TEST_POW: 'sha256', BLOKUN_TEST_MATURITY: 3, BLOKUN_TEST_RAIZ: '1,4,4' }); const Real = Worker; /* só os motores de criar raiz são de verdade */ globalThis.Worker = class { constructor(u) { const x = new XMLHttpRequest(); x.open('GET', u, false); x.send(); if (!x.responseText.includes('blokun/raiz/folha')) throw new Error('quem minera é o teste'); globalThis.motoresCriados = (globalThis.motoresCriados ?? 0) + 1; return new Real(u); } }; });
  const p = await ctx.newPage(); p.nome = nome; p.on('pageerror', (e) => { if (e.message !== 'quem minera é o teste') erros.push(`${nome}: ${e.message}`); }); /* o app minera sozinho para confirmar o próprio envio: aqui é o teste que minera */ p.on('console', (m) => { if (m.text().includes('Endereço fixo')) erros.push(`${nome}: ${m.text()}`); });
  await p.goto(`http://localhost:${PORTA + 100}/`); await espera(1200); return p;
}
const pin = async (p) => { for (const d of PIN) await p.keyboard.press(d); };
async function criar(p) { await p.getByRole('button', { name: 'Criar carteira nova' }).click(); await espera(1200); for (let k = 0; k < 2; k++) { await pin(p); await espera(1500); } await p.getByRole('button', { name: 'Anotei no papel' }).waitFor({ timeout: 20_000 });
  const texto = await p.locator('body').innerText(); await p.getByRole('button', { name: 'Anotei no papel' }).click(); return texto; }
const foto = (p, n) => p.screenshot({ path: join(fotos, n + '.png') });
const cartao = (p) => p.locator('.wallet-address-card'), endereco = (p) => ate(async () => { const t = (await cartao(p).locator('code').innerText()).trim(); return t.startsWith('blk1') ? t : null; }, 'endereço na tela');
const resumo = (p) => p.locator('.wallet-summary').innerText();
const abrirCarteira = (p) => p.evaluate(() => dispatchEvent(new CustomEvent('blokun:go', { detail: 'cofre' })));

try {
  await vazios(c, 1); const A = await aparelho('A'), B = await aparelho('B'), textoA = await criar(A); await criar(B); await espera(1000); await foto(A, '01-antes');
  const antes = await lerEndereco(await endereco(A)); assert.equal(antes.tipo, 1); assert.equal(await A.getByText('Usar endereço', { exact: false }).count() ? await A.getByText('Usar endereço', { exact: false }).first().isVisible() : false, false);
  passo('antes da ativação: tudo como hoje, sem nada novo na tela');

  const ms = []; for (let i = 0; i < 7; i++) ms.push(await moedaSimples(c, 10 + i)); await vazios(c, 5); assert.equal(c.estadoRaiz().estado, 'ativa');
  const fixoDe = (p) => ate(async () => { const t = await endereco(p), e = await lerEndereco(t); return e.tipo === 3 ? { texto: t, endereco: e.addr, tipo: 3 } : null; }, 'endereço fixo', 120_000), a = await fixoDe(A), b = await fixoDe(B);
  assert.match(await cartao(A).innerText(), /Endereço fixo · vale para muitos pagamentos/); await foto(A, '02-fixo'); passo('com a ativação, o endereço fixo aparece sozinho');

  for (const [i, v] of [[0, 30], [1, 10]]) { await minerar(c, { txs: [(await pagar([ms[i]], [saidaRaiz(a, v * COIN), { value: (50 - v) * COIN, addr: (await chave(50 + i)).addr }])).bytes] }); await ate(async () => (await cartao(A).innerText()).includes(`+${v}`), `recebimento de ${v}`); assert.equal(await endereco(A), a.texto); }
  await foto(A, '03-recebeu'); await vazios(c, 12); await ate(async () => /^40\b/.test((await resumo(A)).trim()), 'saldo 40'); passo('dois pagamentos no mesmo endereço: cada um aparece, o endereço continua, e o saldo chega a 40');
  await A.getByRole('button', { name: 'Usar endereço de uso único' }).click(); await ate(async () => (await lerEndereco(await endereco(A))).tipo === 1, 'uso único'); await A.getByRole('button', { name: 'Usar endereço fixo' }).click(); await ate(async () => await endereco(A) === a.texto, 'volta ao fixo'); passo('quem prefere pode usar um endereço de uso único, e voltar');

  const ir = (p, tela) => p.evaluate((d) => dispatchEvent(new CustomEvent('blokun:go', { detail: d })), tela);
  const enviar = async (p, para, valor) => { await ir(p, 'universo'); await espera(600); await ir(p, 'enviar'); await ate(() => p.locator('input[placeholder^="blk1"]').isVisible(), 'tela de envio');
    await p.locator('input[placeholder^="blk1"]').fill(para); await p.locator('input[placeholder="0,00"]').fill(valor); await p.getByRole('button', { name: 'Revisar envio' }).click(); await espera(700); };
  const confirmar = async (p) => { await p.getByRole('button', { name: /^Enviar$/ }).last().click(); await espera(800); await pin(p); };
  // o relay deste teste não guarda o histórico de assinaturas: moeda de endereço fixo só sai se a pessoa mandar
  const mesmoAssim = async (p) => { const m = p.getByRole('button', { name: 'Enviar mesmo assim' }); await ate(() => m.isVisible(), 'pergunta antes de enviar'); assert.equal(c.mempool.size, 0, 'nada saiu antes da resposta'); await m.click(); await espera(800); await pin(p); };
  await enviar(A, b.texto, '0,009'); await foto(A, '04-revisao'); assert.ok((await A.locator('.payment-review code').innerText()).trim() === b.texto, 'a revisão mostra o endereço fixo inteiro'); await confirmar(A);
  await ate(async () => /pelo menos 0,01 BLUN/.test(await A.locator('.payment-review').innerText()), 'recusa do valor mínimo'); assert.equal(c.mempool.size, 0); await A.getByRole('button', { name: 'Editar' }).click(); passo('valor que a rede recusaria: avisa antes de assinar');
  await A.locator('input[placeholder="0,00"]').fill('15'); await A.getByRole('button', { name: 'Revisar envio' }).click(); await espera(700); assert.equal(await A.getByRole('button', { name: 'Enviar mesmo assim' }).isVisible(), false); await confirmar(A); await ate(async () => /conferir o histórico/.test(await A.locator('.payment-review').innerText()), 'aviso do histórico', 30_000); await foto(A, '04b-historico'); await mesmoAssim(A); passo('sem relay que guarde o histórico: avisa, nada sai, e a pessoa decide');
  await ate(() => c.mempool.size === 1, 'pagamento no relay'); assert.equal([...c.mempool.values()][0].tx.version, 2); await ate(async () => /\+15/.test(await cartao(B).innerText()), 'B vê chegar'); await minerarFila(); await vazios(c, 12);
  await ate(async () => /^15\b/.test((await resumo(B)).trim()), 'saldo de B'); await foto(B, '05-b-recebeu'); passo('A paga o endereço fixo de B pela tela; B vê chegar e o saldo confirma');

  // moedas presas: o destino enche enquanto o pagamento de A espera
  const cheia = await criarRaiz(new Uint8Array(32).fill(7), 3), r3 = { tipo: 3, endereco: cheia.endereco };
  for (const [i, q] of [[2, 254], [3, 254]]) await minerar(c, { txs: [(await pagar([ms[i]], Array.from({ length: q }, () => saidaRaiz(r3, COIN / 100)).concat([{ value: 50 * COIN - q * COIN / 100, addr: (await chave(60 + i)).addr }]))).bytes] });
  await minerar(c, { txs: [(await pagar([ms[4]], [saidaRaiz(r3, COIN / 100), saidaRaiz(r3, COIN / 100), saidaRaiz(r3, COIN / 100), { value: 50 * COIN - 3 * COIN / 100, addr: (await chave(66)).addr }])).bytes] });
  // 40 precisa das duas moedas de A: a de raiz (30) volta pelo destravamento e a comum (quase 25), pela devolução, num toque só.
  await minerar(c, { txs: [(await pagar([ms[6]], [saidaRaiz(a, 30 * COIN), { value: 20 * COIN, addr: (await chave(67)).addr }])).bytes] }); await vazios(c, 12); await abrirCarteira(A); await ate(async () => /^(54,99|55\b)/.test((await resumo(A)).trim()), 'A alcança a cadeia e vê o saldo novo');
  await enviar(A, await addressToText(cheia.endereco, 3), '40'); await confirmar(A); await mesmoAssim(A); await ate(() => c.mempool.size === 1, 'pagamento esperando');
  await minerar(c, { txs: [(await pagar([ms[5]], [saidaRaiz(r3, 50 * COIN)])).bytes] }); await vazios(c, 1);
  const A2 = A; await A2.goto(A2.url().split('#')[0]).catch(() => {}); await espera(1500);
  await A2.getByRole('button', { name: /entrar/i }).first().click().catch(() => {}); await espera(800); await pin(A2); await espera(2500); await abrirCarteira(A2);
  await ate(async () => /para recuperar/.test(await resumo(A2)), 'aviso de moedas presas', 90_000); await foto(A2, '06-presas'); const total = async (p) => await resumo(p);
  await A2.evaluate(() => { globalThis.recusarEnvios = true; }); const recusa = '.raiz-texto';
  await A2.locator('.raiz-recuperar').click(); await espera(2500); assert.match(await A2.locator(recusa).innerText(), /motivo do teste/, 'a recusa fica escrita na tela'); assert.equal(await A2.locator('.raiz-recuperar').isEnabled(), true);
  await A2.evaluate(() => { globalThis.recusarEnvios = false; });
  await A2.locator('.raiz-recuperar').click(); await ate(() => [3, 4].every((v) => [...c.mempool.values()].some((m) => m.tx.version === v)), 'as duas recuperações no relay'); await ate(async () => /entra no próximo bloco/.test(await total(A2)), 'aviso de recuperação enviada'); await foto(A2, '07-recuperando');
  await minerarFila(); await vazios(c, 12); let fim = await ate(async () => { const t = (await total(A2)).trim(); return /^54,99/.test(t) && !/recuperar/.test(t) ? t : null; }, 'saldo recuperado'); await foto(A2, '08-recuperado'); assert.doesNotMatch(await A2.locator('.raiz-aviso').innerText(), /Recupera/, 'depois do bloco, o aviso de recuperação enviada some'); passo('envio que morreu: o saldo mostra, um toque recupera, e o valor volta · ' + fim.split('\n')[0]);

  // quem minera ganha as duas raízes da pool, criadas em segundo plano
  const minerador = async (p) => { await abrirCarteira(p); await p.locator('.universe-wallet').getByRole('button', { name: 'Menu' }).click(); await p.getByRole('button', { name: 'Minerador do computador' }).click(); }, estadoPool = (p) => p.locator('.wallet-miner .mining-address-status').innerText();
  const baixar = async (p) => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 120_000 }), p.getByRole('button', { name: 'Baixar endereços (enderecos.txt)' }).click()]); return lerArquivoEnderecos(readFileSync(await d.path(), 'utf8')); };
  await minerador(A2); assert.equal((await baixar(A2)).raizes.length, 0, 'quem nunca minerou ainda não tem as raízes');
  await vazios(c, 1); const andou = await ate(async () => { const m = /endereço fixo 1 da pool · (\d+)%/.exec(await estadoPool(A2)); return m && +m[1] >= 60 ? +m[1] : null; }, 'progresso da raiz da pool', 120_000); await foto(A2, '08c-pool-criando');
  passo(`raiz da pool em segundo plano: a tela mostra o andamento (${andou}%)`);
  await ate(async () => /fixos da pool prontos/.test(await estadoPool(A2)), 'as duas prontas', 180_000); assert.ok(await A2.evaluate(() => globalThis.motoresCriados > 0), 'saiu dos workers'); await foto(A2, '08d-pool-prontas'); const arq = await baixar(A2); assert.equal(arq.raizes.length, 2); assert.ok(arq.enderecos.size >= 20); await ate(async () => !/fixos da pool/.test(await estadoPool(A2)), 'aviso some depois de baixar'); passo('duas raízes prontas: avisa, vão no arquivo do minerador, e o aviso some');
  await A2.locator('.wallet-close').click(); await abrirCarteira(A2);

  // alguém manda 2 BLUN para um endereço de uso único que A já gastou
  const v4 = c.best.flatMap((x) => c.entries.get(x).txs).find((y) => y.tx.version === 4), [eV4] = v4.tx.inputs, velho = c.allOutputs.get(toHex(eV4.prevTxid))[eV4.prevIndex].addr;
  const deFora = await moedaSimples(c, 950); await vazios(c, 4); await minerar(c, { txs: [(await pagar([deFora], [{ value: 2 * COIN, addr: velho }, { value: 48 * COIN, addr: (await chave(951)).addr }])).bytes] });
  await ate(async () => /2 BLUN para recuperar/.test(await total(A2)), 'segundo depósito à vista'); assert.match(await A2.locator('.raiz-texto').innerText(), /uso único que já fez um envio/); await foto(A2, '08b-segundo-deposito');
  await A2.locator('.raiz-recuperar').click(); await ate(() => [...c.mempool.values()].some((m) => m.tx.version === 5), 'recuperação do segundo depósito no relay'); await minerarFila();
  fim = await ate(async () => { const y = (await total(A2)).trim(); return /^56,99/.test(y) && !/recuperar/.test(y) ? y : null; }, 'saldo com os 2 BLUN'); passo('segundo depósito num endereço já gasto: aparece, um toque recupera');

  // A ganha um bloco na raiz da pool: quem restaura vê o resto na hora e esse ganho depois
  const antesDaPool = fim.split('\n')[0]; await minerar(c, { cb: [saidaRaiz({ tipo: 5, endereco: arq.raizes[0].addr }, 50 * COIN)] }); await vazios(c, 12); fim = await ate(async () => { const y = (await total(A2)).trim(); return /^106,99/.test(y) ? y : null; }, 'ganho da pool no aparelho antigo');

  // só as 17 palavras
  const palavras = await ate(() => { const l = textoA.toLowerCase().match(/\b[a-zà-ÿ]{5}\b/g) ?? []; return l.length >= 17 ? l : null; }, 'palavras', 2000), D = await aparelho('D'); D.palavras = palavras;
  await D.getByRole('button', { name: 'Já tenho uma carteira' }).click(); await espera(800); const caixas = D.locator('input'); const n = await caixas.count(); const { phraseToSeed } = await import('../src/core/seed.js');
  let frase = null; for (let i = 0; i + 17 <= palavras.length && !frase; i++) { const f = palavras.slice(i, i + 17).join(' '); try { await phraseToSeed(f); frase = f; } catch { /* outra janela */ } } assert.ok(frase, 'achou as 17 palavras na tela'); assert.ok(n >= 17);
  for (const [i, w] of frase.split(' ').entries()) await caixas.nth(i).fill(w); await D.getByRole('button', { name: 'Restaurar carteira' }).last().click(); await espera(2500); for (let k = 0; k < 2; k++) { await pin(D); await espera(1500); } await espera(1500); await abrirCarteira(D);
  await ate(async () => /Procurando moedas em endereços fixos/.test(await total(D)), 'aviso de procura', 90_000); await foto(D, '09-procurando');
  await ate(async () => { const y = await total(D); return y.trim().split('\n')[0] === antesDaPool && /Procurando ganhos da pool/.test(y); }, 'saldo comum na hora', 60_000); assert.equal(await fixoDe(D).then((x) => x.texto), a.texto); assert.match(await total(D), /A carteira já pode ser usada/); await foto(D, '09b-ja-pode-usar'); passo('17 palavras: saldo comum e endereço fixo na hora, com os ganhos da pool ainda em busca');
  await ate(async () => (await total(D)).trim().split('\n')[0] === fim.split('\n')[0] && !/Procurando/.test(await total(D)), 'mesmo saldo', 240_000); await foto(D, '10-restaurada'); assert.equal(await fixoDe(D).then((x) => x.texto), a.texto); passo('restaurada só com as 17 palavras: avisa enquanto procura, chega ao mesmo saldo e ao mesmo endereço');
  assert.deepEqual(erros, []); passo('nenhum erro nas páginas');
  console.log(`\n${ok} passos das telas do Endereço Raiz passaram · imagens em ${fotos}`);
} catch (e) {
  console.log('  ✗ ' + e.message.split('\n')[0]); console.log(e.stack.split('\n').filter((l) => l.includes('telas-raiz')).slice(0, 2).join('\n')); console.log('erros:', erros.slice(0, 5));
  for (const [i, x] of browser.contexts().entries()) for (const p of x.pages()) { await foto(p, 'erro-' + i).catch(() => {}); console.log(i, (await p.locator('body').innerText().catch(() => '')).replace(/\n+/g, ' | ').slice(0, 500)); }
  process.exitCode = 1;
}
await browser.close(); sync.destroy(); server.close(); relay.close(); process.exit();
