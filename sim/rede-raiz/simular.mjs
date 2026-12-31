// A rede inteira passando pela ativação do Endereço Raiz, com gente na versão publicada e na nova ao mesmo tempo.
// Dois relays de verdade (código do repositório), blokund publicado e novo, carteiras, mineração sozinha e pela pool,
// cada aparelho num processo. Rede privada, sem contato com a oficial.
//   node --no-warnings sim/rede-raiz/simular.mjs <pasta da versão publicada> [arquivo das raízes da pool]
// Na primeira vez cria duas raízes de 65.536 (uns 10 minutos em 2 núcleos) e guarda no arquivo para as próximas.
// COMPLETO=1 também recupera pelas 17 palavras a carteira que recebeu da pool (outros 10 minutos).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fork } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startRelay } from '../relay-local.mjs';
import { leitorRaiz } from '../../relay/raiz.js';
import { criarVerificadorDeParte } from '../../relay/pool-verify.js';
import { startNode, waitFor } from '../../node/test/harness.mjs';
import { encodeAddress, decodeAddress } from '../../node/lib/addr.mjs';
import { networkParams } from '../../node/lib/networks.mjs';
import { addressToText } from '../../src/core/address.js';
import { impressaoLista } from '../../src/pool/rede.js';
import { fromHex } from '../../src/core/bytes.js';

const NOVA = resolve(new URL('../..', import.meta.url).pathname), ANTIGA = resolve(process.argv[2] ?? '/tmp/antiga'), GUARDADAS = process.argv[3] ?? '/tmp/rede-raiz-pool.json';
const COIN = 100_000_000, INICIO = 31, JANELA = 10, LIMIAR = 9, REGRA3 = 41, ATIVA = 61;
const genesis = Math.floor(Date.now() / 1000) - 86_400, TAG = 'blokun-regtest', regraRaiz = { inicio: INICIO, janela: JANELA, limiar: LIMIAR };
// A versão publicada em 26/12/2026 já conhece o Endereço Raiz, mas com janela sete vezes maior e outro sinal.
const regraPublicada = { inicio: INICIO, janela: JANELA * 7, limiar: LIMIAR * 7 };
const netNova = networkParams('regtest', { genesisTime: genesis, raiz: regraRaiz });
const dir = mkdtempSync(join(tmpdir(), 'rede-raiz-')), sha = (b) => new Uint8Array(createHash('sha256').update(b).digest());
const t0 = Date.now(), diz = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s] ${s}`), ok = (s) => diz(`✓ ${s}`);
const esperar = (fn, what, timeout = 150_000) => waitFor(fn, { what, timeout, every: 150 });

// ---------- relays, cada grupo de aparelhos com o seu caminho até cada um ----------
const relays = [];
const ligarRelay = async (i) => { relays[i] = await startRelay(7950 + i, { livre: true, banco: join(dir, `relay${i}.db`), POOL: '1', connectionsPerOrigin: 1000, leitorRaiz: leitorRaiz([{ id: TAG, raiz: {} }]), conferirParte: (sql) => criarVerificadorDeParte({ sql, netTag: TAG, hash: sha, alturaRegra2: 0, alturaRegra3: REGRA3 }) }); };
await ligarRelay(0); await ligarRelay(1);
const caminho = (porta, destino) => {
  const vivos = new Set(); let cortado = false;
  const s = net.createServer((a) => {
    if (cortado) return a.destroy();
    const b = net.connect(destino, 'localhost'); vivos.add(a); vivos.add(b);
    a.pipe(b); b.pipe(a);
    for (const x of [a, b]) { x.on('error', () => {}); x.on('close', () => { a.destroy(); b.destroy(); vivos.delete(x); }); }
  }).listen(porta, '127.0.0.1');
  return { url: `ws://127.0.0.1:${porta}`, cortar() { cortado = true; for (const x of vivos) x.destroy(); }, ligar() { cortado = false; }, fechar() { this.cortar(); s.close(); } };
};
const via = [0, 1].map((g) => [0, 1].map((r) => caminho(7960 + g * 2 + r, 7950 + r))), linhas = (g) => via[g].map((v) => v.url);

// ---------- aparelhos ----------
let agora = genesis + 60; const todos = [];
async function aparelho(nome, { nova, grupo = 0, pasta = join(dir, nome), palavras = null, sinal = true } = {}) {
  await import('node:fs').then((f) => f.mkdirSync(pasta, { recursive: true }));
  const p = fork(join(NOVA, 'sim/rede-raiz/aparelho.mjs'), [], { execArgv: ['--no-warnings'], env: { ...process.env, APARELHO: JSON.stringify({ nome, raiz: nova ? NOVA : ANTIGA, pasta, genesis, agora, regraRaiz: nova ? regraRaiz : regraPublicada, relays: linhas(grupo), palavras, sinal }) } });
  let n = 0; const espera = new Map();
  await new Promise((r, falha) => { p.once('exit', (c) => falha(new Error(`${nome} fechou (${c})`))); p.on('message', (m) => { if (m.pronto) return r(); const e = espera.get(m.id); espera.delete(m.id); if (m.erro) e.falha(Object.assign(new Error(`${nome}.${e.cmd}: ${m.erro}`), { pilha: m.pilha })); else { if (m.r?.agora) agora = Math.max(agora, m.r.agora); e.r(m.r); } }); });
  const a = { nome, nova, grupo, pasta, p, pedir: (cmd, arg) => new Promise((r, falha) => { const id = ++n; espera.set(id, { r, falha, cmd }); p.send({ id, cmd, arg }); }), fechar: () => new Promise((r) => { p.removeAllListeners('exit'); p.once('exit', r); p.kill('SIGKILL'); }) };
  for (const cmd of ['estado', 'meus', 'auditar', 'endereco', 'pagar', 'sincronizar', 'destravar']) a[cmd] = (arg) => a.pedir(cmd, arg);
  a.minerar = async (arg) => { await a.pedir('relogio', { t: agora }); return a.pedir('minerar', arg); };
  a.parte = async () => { await a.pedir('relogio', { t: agora }); await esperar(async () => (await a.estado()).pool.pronta, `${nome}: pool pronta`); return a.pedir('parte'); };
  const i = todos.findIndex((x) => x.nome === nome); if (i >= 0) todos[i] = a; else todos.push(a);
  return a;
}
const no = async (nome, nova, grupo) => {
  const inicio = nova ? startNode : (await import(pathToFileURL(join(ANTIGA, 'node/test/harness.mjs')).href)).startNode;
  const x = await inicio({ name: nome, genesis, relays: linhas(grupo), args: [`-regtestraiz=${nova ? `${INICIO},${JANELA},${LIMIAR}` : `${INICIO},${JANELA * 7},${LIMIAR * 7}`}`] });
  return { ...x, nome, nova, no: true, estado: async () => { const i = await x.rpc('getblockchaininfo'); return { altura: i.blocks, ponta: i.bestblockhash }; }, minerar: (n = 1) => x.rpc('blokun_generate', n) };
};
const textoNo = (e) => encodeAddress(netNova, fromHex(e.hex), e.tipo), doNo = (t) => { const a = decodeAddress(netNova, t); return { tipo: a.type, hex: a.hex }; };

/** BLUN que o nó novo creditou a um cliente, depósito por depósito. */
const creditado = async (cliente) => (await noNovo.rpc('listtransactions', '*', 1000, 0)).filter((l) => l.category === 'receive' && l.label === cliente && l.confirmations > 0).reduce((s, l) => s + Number(l.amount), 0);

/** Todos na mesma ponta e, entre os aparelhos, com as mesmas moedas. */
async function juntos(quem, oque) {
  let ultimo;
  await esperar(async () => { ultimo = await Promise.all(quem.map((a) => a.estado())); return ultimo.every((e) => e.ponta === ultimo[0].ponta); }, `mesma ponta: ${oque}`).catch((e) => { throw new Error(`${e.message}\n${quem.map((a, i) => `${a.nome} ${ultimo[i].altura} ${ultimo[i].ponta.slice(0, 10)} relay ${ultimo[i].relay}`).join('\n')}`); });
  const comMoedas = ultimo.filter((e) => e.moedas);
  for (const e of comMoedas) { assert.equal(e.moedas, comMoedas[0].moedas, `mesmas moedas: ${oque}`); assert.equal(e.soma, e.criado, `moedas existentes = moedas criadas: ${oque}`); }
  return ultimo[0];
}
const filaCheia = (quem, id) => esperar(async () => (await Promise.all(quem.map((a) => a.estado()))).every((e) => e.fila.includes(id)), `pagamento ${id.slice(0, 8)} na fila de todos`);
/** Partes da pool, em rodízio, até a rede chegar à altura. */
async function poolAte(quem, altura, juntar = quem) {
  let i = 0, h = (await quem[0].estado()).altura; const recusas = [];
  while (h < altura) { const a = quem[i++ % quem.length], r = await a.parte(); if (!r.parte) recusas.push(`${a.nome}: ${r.motivo}`); if (r.bloco) await juntos(juntar, `bloco da pool ${r.altura}`); else if (r.parte) await mesmaPool(quem); h = (await a.estado()).altura; }
  return { partes: i, recusas };
}
const mesmaPool = (quem) => esperar(async () => { const e = await Promise.all(quem.map((a) => a.estado())); return e.every((x) => x.pool.ponta === e[0].pool.ponta); }, 'mesma ponta da pool');
let feitos = 0; const parte = (s) => { feitos++; ok(s); };

const fechar = async () => { for (const a of todos) a.p.kill('SIGKILL'); for (const g of via) for (const v of g) v.fechar(); for (const r of relays) r.close(); await Promise.all([noNovo?.stop(), noAntigo?.stop()]); };
let noNovo, noAntigo;
try {
  const taxa = Array.from({ length: 400 }, (_, i) => sha('taxa' + i)), taxaTexto = (await Promise.all(taxa.map((a) => addressToText(a)))).join('\n'), { impressao } = await impressaoLista(taxaTexto);
  const pool = (a) => a.pedir('entrarNaPool', { taxaTexto, impressao, regra3: REGRA3 });

  // ---------- 1. antes da altura S: tudo como hoje ----------
  const guardadas = existsSync(GUARDADAS) ? JSON.parse(readFileSync(GUARDADAS, 'utf8')) : null;
  if (guardadas) { const p = join(dir, 'ana'); (await import('node:fs')).mkdirSync(p); writeFileSync(join(p, 'carteira.json'), JSON.stringify(guardadas.carteira)); }
  const ana = await aparelho('ana', { nova: true }); let bia = await aparelho('bia', { nova: true, grupo: 1 });
  let caio = await aparelho('caio', { nova: false }), davi = await aparelho('davi', { nova: false, grupo: 1 }); const eva = await aparelho('eva', { nova: true, grupo: 1 });
  noNovo = await no('nó novo', true, 0); noAntigo = await no('nó publicado', false, 1);
  const rede = () => [ana, bia, caio, davi, eva, noNovo, noAntigo], novos = () => [ana, bia, eva, noNovo];
  const carteiraDaAna = guardadas ? null : await ana.pedir('carteira');
  diz('ana, bia e eva na versão nova; caio e davi na publicada; um nó de cada');
  for (const a of [ana, caio, davi, eva]) { await a.minerar({ n: 3 }); await juntos(rede(), `${a.nome} minerou`); }
  await noNovo.minerar(2); await juntos(rede(), 'nó novo minerou'); await noAntigo.minerar(2); await juntos(rede(), 'nó publicado minerou');
  await bia.minerar({ n: 8 }); await juntos(rede(), 'bia minerou');
  parte('antes da mudança: blocos da versão publicada e da nova aceitos por todos, nas duas direções');
  for (const [de, para] of [[ana, caio], [caio, ana], [davi, eva], [eva, davi]]) { const e = await para.endereco(), id = await de.pagar({ para: e, valor: 7 * COIN, taxa: 1000 }); await filaCheia([ana, bia, caio, davi, eva], id); }
  { const id = await caio.pagar({ para: doNo(await noNovo.rpc('getnewaddress', 'cliente')), valor: 5 * COIN }); await filaCheia([ana, davi], id); await noAntigo.minerar(1); await juntos(rede(), 'pagamentos'); assert.equal((await ana.estado()).fila.length, 0); await esperar(async () => await creditado('cliente') === 5, 'o nó novo creditou'); }
  parte('pagamentos entre versões diferentes e para o nó: confirmados, uma vez só');
  for (const a of [ana, bia, caio]) await pool(a);
  await esperar(async () => (await Promise.all([ana, bia, caio].map((a) => a.estado()))).every((e) => e.pool.pronta), 'pool pronta');
  { const r = await poolAte([ana, bia, caio], 30, rede()), doDefeito = r.recusas.filter((x) => x === 'caio: tio repetido'); // defeito da versão publicada, corrigido na nova
    assert.deepEqual(r.recusas, doDefeito); parte(`pool com as duas versões juntas: ${r.partes} partes, mesma divisão; recusadas pelo defeito da parte em dobro da versão publicada: ${doDefeito.length}`); }

  // ---------- 2. primeira janela: faltam sinais ----------
  assert.equal((await ana.estado()).raiz.estado, 'esperando');
  await davi.minerar({ n: 2 }); await juntos(rede(), 'davi'); await eva.minerar({ n: 8 }); let e = await juntos(rede(), 'janela 1');
  assert.equal(e.altura, 40); assert.equal(e.raiz.estado, 'esperando'); parte('primeira contagem com 8 de 10 sinais: nada muda e ninguém é prejudicado');

  // ---------- 3. regra 3 da pool; caio só atualiza depois ----------
  const antes = await caio.meus();
  { const r = await poolAte([ana, bia], 43, rede()); assert.deepEqual(r.recusas, []); }
  const doCaio = await caio.parte(); await juntos(rede(), 'parte do caio');
  await esperar(async () => (await caio.estado()).pool.recusadas > 0 || doCaio.parte === false, 'relay recusa a parte da versão publicada', 30_000);
  { const [a, b] = await Promise.all([ana.estado(), bia.estado()]); assert.equal(a.pool.ponta, b.pool.ponta); }
  parte(`pool na regra 3: a parte de quem não atualizou fica fora${doCaio.bloco ? ' (e o bloco que ele achou vale na rede)' : ''}`);
  const semAtualizar = await caio.meus(); assert.ok(semAtualizar.s >= antes.s);
  await caio.fechar(); caio = await aparelho('caio', { nova: true }); await juntos(rede(), 'caio atualizado');
  assert.deepEqual(await caio.meus(), semAtualizar, 'atualizar não muda o saldo'); await pool(caio);
  { const r = await poolAte([caio, ana, bia], 46, rede()); assert.deepEqual(r.recusas, []); }
  parte('caio atualizou com a carteira que já tinha: mesmo saldo e de volta à divisão');
  await eva.minerar({ n: 4 }); e = await juntos(rede(), 'janela 2');
  const est = (await ana.estado()).raiz; assert.equal(e.altura, 50);
  assert.deepEqual(est, { estado: 'travada', ativaEm: ATIVA }); for (const a of [bia, caio, eva]) assert.deepEqual((await a.estado()).raiz, est);
  parte(`segunda contagem com sinais suficientes: travada, começa no bloco ${ATIVA}, igual em todos`);

  // ---------- 4. raízes da pool e espera ----------
  if (!guardadas) diz('criando as duas raízes de 65.536 da ana (minutos)…');
  { const r = await ana.pedir('raizesDaPool', { guardadas: guardadas?.raizes }); assert.equal(r.length, 2); if (!guardadas) writeFileSync(GUARDADAS, JSON.stringify({ carteira: { ...carteiraDaAna, keys: {}, nextKey: 0, sent: [], receive: [] }, raizes: r })); }
  assert.equal(await eva.endereco({ fixo: true }), null, 'ainda não há endereço fixo');
  { const r = await poolAte([ana, bia, caio], 55, rede()); assert.deepEqual(r.recusas, []); assert.equal((await ana.estado()).pool.raizes, false); }
  parte('na janela de espera a pool e os pagamentos seguem iguais, e ninguém recebe endereço fixo antes da hora');

  // ---------- 5. a rede se parte ao meio e cada lado ativa sozinho ----------
  via[0][1].cortar(); via[1][0].cortar();
  const lado0 = [ana, caio, noNovo], lado1 = [bia, eva]; diz('rede partida: um relay para cada lado');
  await esperar(async () => (await Promise.all([ana, caio, bia, eva].map((a) => a.estado()))).every((x) => x.relay === 1), 'cada um só com um relay');
  for (const a of [ana, bia, caio]) await a.pedir('sairDaPool');
  await ana.minerar({ n: 7 }); await juntos(lado0, 'lado 0'); assert.equal((await caio.estado()).raiz.estado, 'ativa');
  const fixoCaio = await caio.endereco({ fixo: true }); assert.equal(fixoCaio.tipo, 3);
  const pagosNoLado = []; for (let i = 0; i < 2; i++) { const id = await ana.pagar({ para: fixoCaio, valor: (3 + i) * COIN, taxa: 1000 }); pagosNoLado.push(id); await filaCheia([ana, caio], id); await ana.minerar(); await juntos(lado0, 'pagamento fixo'); }
  await eva.minerar({ n: 14 }); await juntos(lado1, 'lado 1');
  via[0][1].ligar(); via[1][0].ligar(); diz('rede religada');
  e = await juntos(novos().concat(caio), 'depois da divisão'); assert.equal(e.altura, 69);
  await filaCheia([ana, caio], pagosNoLado[0]); await filaCheia([ana, caio], pagosNoLado[1]);
  await ana.minerar(); await juntos(novos().concat(caio), 'pagamentos de volta');
  for (const id of pagosNoLado) for (const a of [ana, bia, caio, eva]) assert.ok(!(await a.estado()).fila.includes(id));
  parte('rede partida na hora da ativação: os lados se juntaram na mesma história e os pagamentos do lado perdedor foram confirmados de novo, na mesma quantia');

  // ---------- 6. quem não atualizou ----------
  const paradoEm = (await esperar(async () => { const x = await davi.estado(); return x.altura < e.altura + 1 ? x : null; }, 'davi parou')).altura;
  const noParado = (await noAntigo.estado()).altura;
  // sorte de quem ficou para trás: os blocos dele são válidos, e um ramo mais comprido vale para todos, como no Bitcoin
  await davi.minerar({ n: 3 }); e = await juntos([...novos(), caio, davi], 'ramo do davi mais comprido'); assert.equal(e.altura, paradoEm + 3);
  for (const id of pagosNoLado) await filaCheia([ana, bia, caio, eva], id);
  const daviAntes = await davi.meus(); await eva.minerar(); e = await juntos([...novos(), caio], 'depois do davi');
  assert.ok(!(await ana.estado()).fila.length); assert.equal((await davi.estado()).altura, paradoEm + 3);
  parte(`davi não atualizou e parou no bloco ${paradoEm} (nó publicado no ${noParado}). Achou 3 seguidos: valem, os pagamentos da outra ponta voltaram para a fila e foram confirmados de novo`);
  // o caso comum: a rede anda mais que ele
  await eva.minerar({ n: 2 }); await davi.minerar(); const sozinho = await davi.meus(), pontaDele = (await davi.estado()).ponta; await eva.minerar(); e = await juntos([...novos(), caio], 'rede à frente');
  assert.notEqual(e.ponta, pontaDele); assert.ok(sozinho.s > daviAntes.s);
  parte('a rede andou mais que davi: o bloco que ele minerou sozinho não entra (trabalho perdido, como avisado)');
  await davi.fechar(); davi = await aparelho('davi', { nova: true, grupo: 1 }); await juntos(novos().concat(caio, davi), 'davi atualizado');
  const daviDepois = await davi.meus(); assert.deepEqual(daviDepois, daviAntes, 'as moedas de antes continuam dele');
  parte('davi atualizou depois da ativação: alcançou a rede com a mesma carteira e as moedas que já eram dele');

  // ---------- 7. dia a dia com a regra valendo ----------
  const gente = [ana, bia, caio, davi, eva], rn = () => [...gente, noNovo];
  for (const a of [ana, bia, caio]) await pool(a);
  { const r = await poolAte([ana, bia, caio], e.altura + 12, rn()); assert.deepEqual(r.recusas, []); const [x, y] = [await ana.estado(), await bia.estado()]; assert.equal(x.pool.raizes, true); assert.equal(y.pool.raizes, false); parte(`pool depois da ativação: ana recebe na raiz dela, bia e caio na lista, ${r.partes} partes, nenhuma recusada`); }
  const deposito = async (nome) => esperar(async () => { const d = await noNovo.rpc('blokun_getdepositaddress', nome); return d.fixed ? d : null; }, 'endereço fixo do cliente');
  const d1 = await deposito('cliente 1'), d2 = await deposito('cliente 2'); assert.notEqual(d1.address, d2.address);
  const fixos = {}; for (const a of gente) fixos[a.nome] = await a.endereco({ fixo: true });
  let enviados = 0;
  for (const [de, para, valor] of [[eva, d1, 4], [davi, d1, 2], [bia, d2, 6]]) { const id = await de.pagar({ para: doNo(para.address), valor: valor * COIN, taxa: 1000 }); await filaCheia(gente, id); enviados++; }
  for (const [de, para] of [[ana, eva], [caio, eva], [davi, bia], [eva, davi], [bia, caio]]) { const id = await de.pagar({ para: fixos[para.nome], valor: 3 * COIN, taxa: 1000 }); await filaCheia(gente, id); enviados++; }
  await caio.minerar(); await juntos(rn(), 'pagamentos fixos'); assert.equal((await ana.estado()).fila.length, 0);
  await esperar(async () => await creditado('cliente 1') === 6 && await creditado('cliente 2') === 6, 'nó creditou cada cliente');
  parte(`${enviados} pagamentos para endereços fixos de carteiras e de clientes do nó: cada um creditado uma vez, no dono certo`);
  await eva.minerar({ n: 13 }); await juntos(rn(), 'maturidade');
  { const id = await noNovo.rpc('sendtoaddress', textoNo(await eva.endereco()), '10.5'); await filaCheia(gente, id); const q = await eva.pagar({ para: await ana.endereco(), valor: 5 * COIN, taxa: 1000 }); await filaCheia(gente, q); await davi.minerar(); await juntos(rn(), 'saque'); assert.equal((await ana.estado()).fila.length, 0); }
  parte('saque do nó e gasto de moedas que chegaram no endereço fixo: confirmados');

  // ---------- 8. relays fora do ar ----------
  relays[0].close(); relays[1].close(); await esperar(async () => (await ana.estado()).relay === 0, 'relays caíram');
  await bia.pedir('sairDaPool'); await caio.pedir('sairDaPool'); await ana.pedir('sairDaPool');
  const semRede = await ana.pagar({ para: fixos.davi, valor: 2 * COIN, taxa: 1000 }); await ana.minerar({ n: 1 }); await bia.minerar({ n: 3 });
  await ligarRelay(0); await ligarRelay(1); await juntos(rn(), 'relays de volta');
  await filaCheia(gente, semRede); await caio.minerar(); await juntos(rn(), 'pagamento feito sem relay');
  assert.ok(!(await davi.estado()).fila.length); parte('os dois relays caíram e voltaram: a rede se juntou e o pagamento feito no escuro foi confirmado');

  // ---------- 9. contas finais ----------
  await eva.minerar({ n: 13 }); e = await juntos(rn(), 'fim');
  const donos = {}; let somado = 0;
  for (const a of gente) { await a.sincronizar(); const m = await a.meus(), s = await a.estado(); assert.equal(m.s, s.saldo, `${a.nome}: saldo da tela = moedas na cadeia`); assert.equal(s.travado, 0); donos[a.nome] = m; somado += m.s; }
  const b = await noNovo.rpc('getbalances'), doNoNovo = Math.round((Number(b.mine.trusted) + Number(b.mine.untrusted_pending ?? 0) + Number(b.mine.immature ?? 0)) * COIN);
  const auditoria = await ana.auditar(); assert.deepEqual(auditoria.erros, []);
  const resto = e.soma - somado - doNoNovo; donos.no = doNoNovo;
  parte(`${e.altura} blocos (${auditoria.daPool} da pool): cada um paga prêmio + taxas exatos, nada sem dono; ${e.soma / COIN} BLUN existem e ${e.criado / COIN} foram criados`);
  diz(`   carteiras ${somado / COIN} + nó novo ${doNoNovo / COIN} + taxa da pool, nó publicado e bloco a sós ${resto / COIN}`);

  // ---------- 10. as 17 palavras ----------
  for (const a of [caio, davi, eva]) { const r = await aparelho(`${a.nome} restaurado`, { nova: true, palavras: await a.pedir('palavras') }); await juntos([a, r], 'restaurada'); await r.sincronizar(); assert.deepEqual(await r.meus(), donos[a.nome], `${a.nome}: as 17 palavras trazem tudo`); await r.fechar(); todos.pop(); }
  parte('as 17 palavras num aparelho vazio trouxeram exatamente o mesmo saldo (caio, davi e eva)');
  if (process.env.COMPLETO) { // refaz as duas raízes de 65.536 a partir das palavras: uns 10 minutos
    diz('procurando os ganhos da pool da ana só com as 17 palavras (minutos)…');
    const r = await aparelho('ana restaurada', { nova: true, palavras: await ana.pedir('palavras') }); await juntos([ana, r], 'restaurada'); await r.sincronizar(); await r.pedir('recuperarTudo'); assert.deepEqual(await r.meus(), donos.ana);
    parte('ana, que recebeu da pool na raiz dela: as 17 palavras trouxeram o mesmo saldo');
  }
  console.log(`\n${feitos} etapas · 0 falhas · ${((Date.now() - t0) / 60_000).toFixed(1)} min`);
  await fechar(); process.exit(0);
} catch (e) { console.error('\n✗ FALHOU:', e.message, '\n', e.pilha ?? e.stack); if (process.env.MANTER) cpSync(dir, process.env.MANTER, { recursive: true }); await fechar().catch(() => {}); process.exit(1); }
