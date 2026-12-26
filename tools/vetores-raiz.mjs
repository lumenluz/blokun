// Exemplos oficiais do Endereço Raiz em bytes (docs/vetores/endereco-raiz.json). Saem do código da rede, com chaves de teste.
//   node tools/vetores-raiz.mjs            confere o arquivo guardado
//   node tools/vetores-raiz.mjs --gravar   escreve de novo
import { readFileSync, writeFileSync } from 'node:fs';
import { criarRaiz, mestreDaRaiz, multiprova, sighashRaiz, taxaDestravar } from '../src/core/raiz.js';
import { encodeTx, sighash, txidOf } from '../src/core/tx.js';
import { wotsKeygen, wotsSign } from '../src/core/wots.js';
import { sha256 } from '../src/core/hash.js';
import { addressToText } from '../src/core/address.js';
import { encodeListaRaizes, raizDaLista } from '../src/pool/parte.js';
import { toHex } from '../src/core/bytes.js';

const ARQUIVO = new URL('../docs/vetores/endereco-raiz.json', import.meta.url);
const semente = await sha256(new TextEncoder().encode('blokun/vetores/endereco-raiz'));
const h = (t) => sha256(new TextEncoder().encode('blokun/vetores/' + t));
const moeda = async (nome, valor, tipo, addr, chave) => ({ nome, txid: toHex(await h(nome)), indice: 1, valor, tipo, endereco: toHex(addr), ...(chave === undefined ? {} : { chave }) });
const ref = (m) => ({ prevTxid: Uint8Array.from(Buffer.from(m.txid, 'hex')), prevIndex: m.indice });

export async function gerarVetores() {
  const raiz = await criarRaiz(semente, 3), destino = await h('destino'), unico = await wotsKeygen(semente, 7), volta = await wotsKeygen(semente, 8);
  const casos = [], caso = async (nome, tx, moedas) => { const txid = await txidOf(tx); casos.push({ nome, txid: toHex(txid), forma_do_txid: toHex(encodeTx(tx, false)), bytes: toHex(encodeTx(tx)), moedas_gastas: moedas }); return txid; };
  const assinaRaiz = async (tx, i, m) => wotsSign(raiz.mestra, m.chave, await sighashRaiz(await txidOf(tx), i, ref(m).prevTxid, m.indice, 3, raiz.endereco, m.chave));
  const vazia = new Uint8Array(1120), devolucao = { type: 1, addr: volta.address };

  // versão 1: pagamento de hoje, com destino para uma raiz
  const mu = await moeda('moeda de uso unico', 5e9, 1, unico.address);
  const v1 = { coinbase: null, inputs: [{ ...ref(mu), sig: vazia }], outputs: [{ value: 4_999_990_000, type: 3, addr: raiz.endereco }] };
  v1.inputs[0].sig = await wotsSign(semente, 7, await sighash(await txidOf(v1), 0)); await caso('versao 1, saida para raiz', v1, [mu]);

  // versão 2: uma moeda de raiz, com caminho
  const m5 = await moeda('moeda na chave 5', 3e8, 3, raiz.endereco, 5);
  const v2 = { version: 2, coinbase: null, inputs: [{ ...ref(m5), chave: 5, nos: raiz.caminho(5), sig: vazia }], outputs: [{ value: 299_990_000, type: 1, addr: destino }], devolucao: null, grupos: [] };
  v2.inputs[0].sig = await assinaRaiz(v2, 0, m5); await caso('versao 2, uma moeda, caminho', v2, [m5]);

  // versão 2: três moedas da mesma raiz, com multiprova; a última veio da coinbase
  const g = await Promise.all([[6, 'a'], [7, 'b'], [512, 'c']].map(([k, n]) => moeda('grupo ' + n, 1e8 + k, 3, raiz.endereco, k)));
  const v2g = { version: 2, coinbase: null, inputs: g.map((m) => ({ ...ref(m), chave: m.chave, sig: vazia })), outputs: [{ value: 300_000_000, type: 1, addr: destino }], devolucao: null, grupos: [{ tipo: 3, addr: raiz.endereco, nos: multiprova(raiz, g.map((m) => m.chave)) }] };
  for (const [i, m] of g.entries()) v2g.inputs[i].sig = await assinaRaiz(v2g, i, m); await caso('versao 2, tres moedas, multiprova', v2g, g);

  // versão 2: moeda de uso único e devolução assinada
  const v2d = { version: 2, coinbase: null, inputs: [{ ...ref(mu), sig: vazia }], outputs: [{ value: 4_999_990_000, type: 3, addr: raiz.endereco }], devolucao, grupos: [] };
  const txidD = await txidOf(v2d); v2d.inputs[0].sig = await wotsSign(semente, 7, await sighash(txidD, 0)); await caso('versao 2, uso unico com devolucao', v2d, [mu]);

  // versão 3: outra moeda caiu na chave 5, que já assinou o gasto acima
  const outra = await moeda('outra moeda na chave 5', 2e8 + 12_345, 3, raiz.endereco, 5);
  const prova = { txid: await txidOf(v2), indice: 0, gastoTxid: ref(m5).prevTxid, gastoIndice: m5.indice, sig: v2.inputs[0].sig, nos: raiz.caminho(5), morta: null };
  await caso('versao 3, outra moeda na mesma chave', { version: 3, coinbase: null, inputs: [{ ...ref(outra), chave: 5, prova }], outputs: [{ value: outra.valor - taxaDestravar(outra.valor), type: 3, addr: raiz.endereco }] }, [outra]);
  // versão 3: a própria moeda, cujo pagamento morreu, com o corpo dele
  await caso('versao 3, a propria moeda, com o corpo', { version: 3, coinbase: null, inputs: [{ ...ref(m5), chave: 5, prova: { ...prova, morta: encodeTx(v2, false) } }], outputs: [{ value: m5.valor - taxaDestravar(m5.valor), type: 3, addr: raiz.endereco }] }, [m5]);

  // versão 4: a devolução do pagamento de uso único, se ele morrer
  const corpo = encodeTx(v2d, false);
  await caso('versao 4, devolucao', { version: 4, coinbase: null, morta: corpo, inputs: [{ ...ref(mu), posicao: 0, sigs: v2d.inputs[0].sigs ?? [v2d.inputs[0].sig] }], outputs: [{ value: mu.valor - taxaDestravar(mu.valor), type: 1, addr: volta.address }] }, [mu]);
  // versão 5: outra moeda no mesmo endereço de uso único
  const seg = await moeda('segundo deposito', 7e8 + 1, 1, unico.address);
  await caso('versao 5, segundo deposito', { version: 5, coinbase: null, morta: corpo, posicao: 0, sigs: [v2d.inputs[0].sig], inputs: [{ ...ref(seg), sigs: [] }], outputs: [{ value: seg.valor - taxaDestravar(seg.valor), type: 1, addr: volta.address }] }, [seg]);

  const reserva = await h('raiz de reserva'), lista = encodeListaRaizes({ tipo: 5, addr: destino }, { tipo: 5, addr: reserva });
  return {
    aviso: 'Chaves públicas de teste. Nunca envie moedas para estes endereços.',
    semente: toHex(semente),
    raiz: { tipo: 3, conta: 0, mestra: toHex(await mestreDaRaiz(semente, 3)), endereco: toHex(raiz.endereco), texto: await addressToText(raiz.endereco, 3), chaves: [0, 5, 511, 512, 1023].map((i) => ({ i, endereco_wots: toHex(raiz.enderecosWots[i]), folha: toHex(raiz.folhas[i]), caminho: raiz.caminho(i).map(toHex) })) },
    transacoes: casos,
    lista_da_pool: { principal: toHex(destino), reserva: toHex(reserva), bytes: toHex(lista), sha256: toHex(await raizDaLista(lista)) },
  };
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) {
  const texto = JSON.stringify(await gerarVetores(), null, 1) + '\n';
  if (process.argv.includes('--gravar')) { writeFileSync(ARQUIVO, texto); console.log('gravado', texto.length, 'bytes'); }
  else if (readFileSync(ARQUIVO, 'utf8') === texto) console.log('os exemplos guardados saem iguais do código');
  else { console.error('os exemplos guardados NÃO batem com o código'); process.exit(1); }
}
