// Endereço Raiz, parte 10: criar as raízes, inclusive as de 65.536 da pool. Vários núcleos, conta em dobro, retomada.
// A raiz grande de verdade leva minutos: sim/raiz-grande.mjs. Aqui ela usa um motor rápido de mentira.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { criarRaiz, resumirRaiz, abrirRaiz, mestreDaRaiz, nivelDoTipo } from '../src/core/raiz.js';
import { nucleoRaiz } from '../src/core/raiz-nucleo.js';
import { montarRaiz, executorLento, CONTAS_ERRADAS } from '../src/core/raiz-criar.js';
import { wotsLookupAddress } from '../src/core/wots.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { toHex, fromBase64, toBase64 } from '../src/core/bytes.js';
import { addressToText } from '../src/core/address.js';
import { lerArquivoEnderecos, escolherRaizes } from '../src/pool/enderecos.js';
import { serverMinerCommand } from '../src/ui/native-pool-download.js';
import { ATIVA_EM, chave, COIN, minerar, moedaSimples, nova, pagar, vazios } from './raiz-util.mjs';

let ok = 0;
const t = async (n, fn) => { const t0 = performance.now(); await fn(); ok++; console.log(`  ✓ ${n} (${(performance.now() - t0).toFixed(0)} ms)`); };
const pausa = () => new Promise((r) => setTimeout(r, 0));
const semente = new Uint8Array(32).fill(7);
const real = () => { const n = nucleoRaiz(); return { galho: async (...a) => { await pausa(); return n.galho(...a); }, fechar() {} }; };
/** Motor de mentira: instantâneo e determinístico. `estraga(parte, vez)` troca o resultado. */
const falso = (estraga = () => false) => { const vezes = new Map(); return { feitos: 0, fechado: false, async galho(mestra, corte, parte) { await pausa(); this.feitos++; const v = vezes.get(parte) ?? 0; vezes.set(parte, v + 1); const h = createHash('sha256').update(mestra).update(`${corte}:${parte}`).digest(); if (estraga(parte, v)) h[3] ^= 1; return new Uint8Array(h); }, fechar() { this.fechado = true; } }; };
const carteira = async (motores = () => [falso(), falso()]) => { const w = new KeyWallet(memoryKeyStore()); w.motoresDeRaiz = motores; await w.createNew(); return w; };

await t('motor novo igual à referência: chaves, raiz de 1.024 inteira, e a raiz abre para assinar', async () => {
  const n = nucleoRaiz(), m = await mestreDaRaiz(semente, 5, 3); for (const i of [0, 1, 255, 256, 32767, 65535]) assert.equal(toHex(n.endereco(m, i)), toHex(await wotsLookupAddress(m, i)));
  const certo = resumirRaiz(await criarRaiz(semente, 3, 2)); assert.deepEqual(await montarRaiz({ semente, tipo: 3, conta: 2, executores: [real(), real()] }), certo);
  const a = await abrirRaiz(semente, certo, [5, 700]); assert.equal(a.caminho(700).length, 10);
  assert.equal(toHex(await executorLento().galho(m, 6, 1023)), toHex(n.galho(m, 6, 1023)), 'último galho da raiz de 65.536');
});

await t('cada trecho é calculado duas vezes; conta errada é refeita; aparelho que erra sempre não cria raiz', async () => {
  const limpo = await montarRaiz({ semente, tipo: 5, conta: 0, executores: [falso()] }); assert.equal(fromBase64(limpo.nos).length, 1024 * 32);
  const a = falso(), b = falso(); assert.deepEqual(await montarRaiz({ semente, tipo: 5, conta: 0, executores: [a, b] }), limpo); assert.equal(a.feitos + b.feitos, 2048); assert.ok(a.feitos > 500 && b.feitos > 500);
  for (const n of [1, 2, 3]) { const ex = Array.from({ length: n }, (_, k) => falso((p, v) => k === 0 && v === 0 && [0, 17, 1023].includes(p))); assert.deepEqual(await montarRaiz({ semente, tipo: 5, conta: 0, executores: ex }), limpo, `${n} motores`); }
  // um núcleo que erra sempre a mesma conta não confere a si mesmo: ou sai a raiz certa, ou não sai nenhuma
  for (const partes of [[17], [0, 500, 1023], [1023]]) { const r = await montarRaiz({ semente, tipo: 5, conta: 0, executores: [falso((p) => partes.includes(p)), falso()] }).catch((e) => e.message); assert.ok(r === CONTAS_ERRADAS || r.addr === limpo.addr, 'raiz errada'); }
  await assert.rejects(montarRaiz({ semente, tipo: 5, conta: 0, executores: [falso((p, v) => v % 2 === 0)] }), new RegExp(CONTAS_ERRADAS));
});

await t('motor que quebra no meio: os outros seguem; sem nenhum, o caminho lento termina', async () => {
  const limpo = resumirRaiz(await criarRaiz(semente, 3, 0)), quebra = (n) => { const r = real(); let k = 0; return { galho: (...a) => (k++ >= n ? Promise.reject(new Error('worker')) : r.galho(...a)), fechar() {} }; };
  assert.deepEqual(await montarRaiz({ semente, tipo: 3, conta: 0, executores: [quebra(3), real()] }), limpo);
  assert.deepEqual(await montarRaiz({ semente, tipo: 3, conta: 0, executores: [quebra(25), quebra(30)] }), limpo);
});

await t('carteira: cria principal e reserva só depois da trava, uma vez, mesmo com pedidos juntos', async () => {
  const c = await nova(), w = await carteira(); assert.equal(await w.garantirRaizesDaPool(c), null); assert.equal(w.raizesDaPool().length, 0);
  while (c.estadoRaiz().estado === 'esperando') await vazios(c, 1); assert.equal(c.estadoRaiz().estado, 'travada', 'uma janela antes, dá tempo de criar');
  const [x, y] = await Promise.all([w.garantirRaizesDaPool(c), w.garantirRaizesDaPool(c)]); assert.deepEqual(x, y); assert.equal(x.length, 2); assert.ok(x.every((r) => r.tipo === 5 && r.addr.length === 32)); assert.notEqual(toHex(x[0].addr), toHex(x[1].addr));
  const antes = JSON.stringify(w.state.raizes); await w.garantirRaizesDaPool(c); assert.equal(JSON.stringify(w.state.raizes), antes); assert.equal(w.state.raizParcial, undefined); assert.ok(w.isMine(toHex(x[1].addr)));
});

await t('app fechado no meio: retoma de onde parou e chega à mesma raiz; progresso estragado é jogado fora', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM); const inteira = await carteira(), certo = (await inteira.garantirRaizesDaPool(c)).map((r) => toHex(r.addr));
  const abrir = (estado, motores) => { const w = new KeyWallet(memoryKeyStore()); w.state = estado; w.master = inteira.master; w.motoresDeRaiz = motores; w.guardarRaizACada = 0; return w; };
  for (const estrago of [null, 'nos', 'marca', 'conta', 'curto']) {
    const a = abrir({ ...JSON.parse(JSON.stringify(inteira.state)), raizes: [] }, () => [falso()]); let guardado = null;
    await assert.rejects(a.garantirRaizesDaPool(c, { onProgress: ({ fracao }) => { if (fracao > 0.4) { guardado = JSON.parse(JSON.stringify(a.store.load())); throw new Error('fechou'); } } }), /fechou/);
    const p = guardado.raizParcial; assert.ok(fromBase64(p.nos).length >= 400 * 32, 'o progresso foi para o disco');
    if (estrago === 'nos') { const b = fromBase64(p.nos); b[40] ^= 1; p.nos = toBase64(b); } if (estrago === 'marca') p.marca = '00'; if (estrago === 'conta') p.conta = 1; if (estrago === 'curto') p.nos = p.nos.slice(0, 5000);
    const m = falso(), d = abrir(guardado, () => [m]); assert.deepEqual((await d.garantirRaizesDaPool(c)).map((r) => toHex(r.addr)), certo, String(estrago)); assert.equal(d.store.load().raizParcial, undefined, 'pronta: o progresso sai do disco'); assert.equal(m.feitos < 2 * 2048 - 700, estrago === null, `${estrago}: ${m.feitos}`);
  }
});

await t('carteira trancada ou trocada no meio: para, fecha os motores e não grava na outra', async () => {
  const c = await nova(); await vazios(c, ATIVA_EM); const ms = [falso(), falso()], w = await carteira(() => ms), estado = w.state;
  await assert.rejects(w.garantirRaizesDaPool(c, { onProgress: ({ fracao }) => { if (fracao > 0.1) w.master = null; } }), /sessão da carteira mudou/);
  assert.ok(ms[0].feitos + ms[1].feitos < 1000, 'para na hora, não no fim'); assert.ok(ms.every((m) => m.fechado)); assert.equal(estado.raizes, undefined); const feitos = ms[0].feitos; for (let i = 0; i < 20; i++) await pausa(); assert.ok(ms[0].feitos <= feitos + 1, 'parou de trabalhar');
});

await t('metade usada: cria a próxima; as três vão no arquivo, na ordem, e o minerador escolhe a mais nova com lugar', async () => {
  const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM); const [a, b] = await w.garantirRaizesDaPool(c), nome = (r) => `5:${toHex(r.addr)}`;
  c.raizes.set(nome(a), { comum: 0, coinbase: 16_383 }); assert.equal((await w.garantirRaizesDaPool(c)).length, 2); c.raizes.set(nome(a), { comum: 0, coinbase: 16_384 }); const tres = await w.garantirRaizesDaPool(c); assert.equal(tres.length, 3);
  c.raizes.set(nome(b), { comum: 32_768, coinbase: 0 }); assert.equal((await w.garantirRaizesDaPool(c)).length, 3, 'fila comum cheia não atrapalha a pool');
  const comuns = await Promise.all(Array.from({ length: 120 }, async (_, i) => addressToText((await chave(500 + i)).addr))), linhas = await w.linhasDasRaizesDaPool(); assert.equal(linhas.length, 3);
  const lido = await lerArquivoEnderecos([...linhas, ...comuns].join('\r\n')); assert.deepEqual(lido.raizes, tres); assert.deepEqual(escolherRaizes(lido.raizes, (r) => c.raizes.get(nome(r))?.coinbase ?? 0).map(nome), [b, tres[2]].map(nome));
  const cmd = serverMinerCommand(comuns, '0'.repeat(64), 'https://blokun.org', linhas); for (const l of linhas) assert.ok(cmd.includes(`'${l}'`)); assert.throws(() => serverMinerCommand(comuns, '0'.repeat(64), 'https://blokun.org', ["# raiz x'; rm -rf ~ #"]), /inválid/);
  const uma = await carteira(); uma.state.raizes = w.state.raizes.slice(0, 1); assert.deepEqual(await uma.linhasDasRaizesDaPool(), [], 'com uma só, o minerador recusaria o arquivo');
  const so = await carteira(); assert.deepEqual(await so.linhasDasRaizesDaPool(), [], 'sem as duas, o arquivo sai como hoje');
});

await t('só com as 17 palavras: acha a raiz da pool que recebeu, retoma no meio, e aproveita a seguinte já calculada', async () => {
  const c = await nova(), w = await carteira(); await vazios(c, ATIVA_EM); const [a, b] = await w.garantirRaizesDaPool(c); await minerar(c, { cb: [{ value: 50 * COIN, addr: a.addr, type: 5 }] }); await vazios(c, 13);
  const x = await carteira(); await x.restore(w.phrase, c); x.guardarRaizACada = 0; await assert.rejects(x.recuperarRaizes(c, { onProgress: ({ tipo, fracao }) => { if (tipo === 5 && fracao > 0.5) throw new Error('fechou'); } }), /fechou/); assert.ok(x.procurandoRaizes); assert.ok(x.state.raizParcial);
  const m = falso(); x.motoresDeRaiz = () => [m]; await x.recuperarRaizes(c); assert.ok(m.feitos < 2 * 2048 - 900, 'retomou'); assert.equal(x.balance(c).coins.spendable.length, 1); assert.equal(x.balance(c).spendable, 50 * COIN);
  const antes = m.feitos; assert.deepEqual((await x.garantirRaizesDaPool(c)).map((r) => toHex(r.addr)), [a, b].map((r) => toHex(r.addr))); assert.equal(m.feitos, antes, 'nada recalculado');
});

console.log(`\n${ok} testes do Endereço Raiz (parte 10, criação) passaram`);
