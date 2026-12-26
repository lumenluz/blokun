// Endereço Raiz em grande escala: blocos cheios seguidos, muitas raízes, reorganização e um modelo separado para conferir.
//   node --expose-gc --max-old-space-size=6500 --no-warnings sim/raiz-escala.mjs [blocos cheios] [raízes repetidas em mil] [simples]
// "simples" faz os mesmos blocos com endereços de uso único, para comparar com o que existe hoje.
// As assinaturas não entram aqui (custam o mesmo de hoje e são conferidas à parte): mede só o que a proposta acrescenta.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { bloco, COIN, NET, nova, vazios, ATIVA_EM } from '../tests/raiz-util.mjs';
import { encodeTx, txidOf } from '../src/core/tx.js';
import { inicioFilaCoinbase } from '../src/core/raiz.js';
import { toHex } from '../src/core/bytes.js';

const BLOCOS = +(process.argv[2] ?? 180), REPETE = +(process.argv[3] ?? 100) / 1000, FIOS = 21, POR_TX = 253, FUNDO = 40, SIMPLES = process.argv[4] === 'simples';
const net = { ...NET, coinbaseMaturity: 3 }, mb = () => { globalThis.gc?.(); return process.memoryUsage().heapUsed / 1048576; };
const c = await nova(net); c._checkSigs = async () => null; c.incrementalReorg = true;
await vazios(c, ATIVA_EM);
const dono = (n) => new Uint8Array(createHash('sha256').update('fio' + n).digest()), sig = new Uint8Array(1120);
const b0 = await bloco(c, { cb: Array.from({ length: FIOS }, (_, i) => ({ value: 2 * COIN, addr: dono(i) })) }); assert.equal((await c.addBlock(b0.bytes)).status, 'aceito');
let fios = Array.from({ length: FIOS }, (_, i) => ({ txid: b0.cbId, idx: i, valor: 2 * COIN })); await vazios(c, 4);

/** Modelo separado: refaz as filas só lendo as saídas, na ordem, sem usar o código da cadeia. */
const modelo = new Map(), chaveEsperada = new Map();
const contar = (txid, saidas, coinbase) => saidas.forEach((o, i) => { if (o.type < 3 || !o.type) return; const k = `${o.type}:${toHex(o.addr)}`, f = modelo.get(k) ?? [0, 0]; chaveEsperada.set(`${txid}:${i}`, coinbase ? inicioFilaCoinbase(o.type) + f[1] : f[0]); f[coinbase ? 1 : 0]++; modelo.set(k, f); });
const conhecidas = [];
async function cheio(pai, guarda) {
  const txs = [], novos = [];
  for (const [i, f] of guarda.fios.entries()) {
    const outputs = Array.from({ length: POR_TX }, () => { const repete = conhecidas.length > 1000 && Math.random() < REPETE; const r = repete ? conhecidas[Math.floor(Math.random() * conhecidas.length)] : { type: SIMPLES ? 1 : 3 + Math.floor(Math.random() * 3), addr: new Uint8Array(randomBytes(32)) }; if (!repete && conhecidas.length < 200_000) conhecidas.push(r); return { value: 1000, ...r }; });
    const valor = f.valor - POR_TX * 1000; outputs.push({ value: valor, type: 1, addr: dono(i) });
    const tx = { coinbase: null, inputs: [{ prevTxid: Uint8Array.from(Buffer.from(f.txid, 'hex')), prevIndex: f.idx, sig }], outputs }, id = toHex(await txidOf(tx));
    txs.push(encodeTx(tx)); novos.push({ txid: id, idx: POR_TX, valor }); if (guarda.modelo) contar(id, outputs, false);
  }
  const daPool = Array.from({ length: 200 }, (_, i) => ({ value: 1000, type: SIMPLES ? 1 : 5, addr: dono('pool' + i) })), b = await bloco(c, { pai, txs, cb: daPool });
  if (guarda.modelo) contar(b.cbId, daPool, true);
  guarda.fios = novos; return b.bytes;
}
const tempos = [], principal = { fios, modelo: true }; let bytes = 0, antes = null;
for (let n = 0; n < BLOCOS; n++) {
  if (n === BLOCOS - FUNDO) antes = { tip: c.tip, fios: principal.fios };
  const b = await cheio(c.tip, principal); bytes = b.length; const t = performance.now(), r = await c.addBlock(b); tempos.push(performance.now() - t); assert.equal(r.status, 'aceito', r.reason);
}
const media = (l) => l.reduce((a, x) => a + x, 0) / l.length, saidasPorBloco = FIOS * POR_TX;
const conferir = (quando) => {
  assert.equal(c.raizes.size, modelo.size, quando);
  for (const [k, [comum, coinbase]] of modelo) { const f = c.raizes.get(k); assert.ok(f && f.comum === comum && f.coinbase === coinbase, `${quando}: fila de ${k}`); }
  let n = 0; for (const [k, ch] of chaveEsperada) { assert.equal(c.utxo.get(k)?.chave, ch, `${quando}: chave de ${k}`); n++; }
  return n;
};
const certas = conferir('ida');
console.log(`${BLOCOS} blocos de ${(bytes / 1024).toFixed(0)} KB, ${saidasPorBloco} pagamentos cada · ${c.raizes.size.toLocaleString('pt-BR')} raízes · ${certas.toLocaleString('pt-BR')} moedas na chave certa`);
console.log(`bloco cheio: ${media(tempos.slice(0, 20)).toFixed(0)} ms no começo, ${media(tempos.slice(-20)).toFixed(0)} ms no fim, pior ${Math.max(...tempos).toFixed(0)} ms (sem assinaturas) · memória do processo ${mb().toFixed(0)} MB, com o modelo do teste`);

// reorganização: um ramo vazio, um bloco mais longo, toma o lugar dos últimos blocos cheios; depois o ramo cheio volta
const estado = () => { const h = createHash('sha256'); for (const [k, f] of [...c.raizes].sort((a, b) => (a[0] < b[0] ? -1 : 1))) h.update(`${k}${f.comum},${f.coinbase};`); let s = 0; for (const u of c.utxo.values()) s += u.value; return `${c.utxo.size}|${s}|${c.raizes.size}|${h.digest('hex')}`; };
const cheia = c.tipHex, idaEstado = estado(); let p = antes.tip, t = performance.now(), troca = 0;
for (let n = 0; n <= FUNDO; n++) { const b = await bloco(c, { pai: p }); const t1 = performance.now(), r = await c.addBlock(b.bytes); troca = performance.now() - t1; p = c.entries.get(r.hex); }
assert.notEqual(c.tipHex, cheia, 'o ramo vazio tomou o lugar'); const vazio = estado(), t2 = performance.now(); c.incrementalReorg = false; c._rebuildFull(); const completa = performance.now() - t2; assert.equal(estado(), vazio, 'desfazer = refazer do zero');
console.log(`desfazer ${FUNDO} blocos cheios (${(FUNDO * saidasPorBloco).toLocaleString('pt-BR')} pagamentos): ${troca.toFixed(0)} ms desfazendo; refazendo tudo do zero, ${completa.toFixed(0)} ms · mesmo resultado`);
p = c.entries.get(cheia); for (let n = 0; n < 2; n++) { const b = await bloco(c, { pai: p }); const r = await c.addBlock(b.bytes); p = c.entries.get(r.hex); }
assert.equal(c.best[c.entries.get(cheia).height], cheia, 'o ramo cheio voltou'); conferir('volta');
let total = 0; for (const u of c.utxo.values()) total += u.value; assert.equal(total, c.mined, 'soma das moedas = total minerado');
console.log('o ramo cheio voltou: cada raiz, cada chave e o total minerado iguais aos da ida');
