// Transparência · leitura da cadeia com o Endereço Raiz (docs/ENDERECO-RAIZ.md): tipo de cada endereço, transações de
// recuperação, uso de um endereço fixo e contagem da ativação. Só lê; não desenha nada.
import { addressToText } from '../core/address.js';
import { toHex } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { inicioFilaCoinbase, TIPOS_RAIZ, SINAL_RAIZ } from '../core/raiz.js';

const TIPO_DA_VERSAO = { 3: 'destravamento', 4: 'devolucao', 5: 'segundo-deposito' };
export const tipoDaTransacao = (tx) => tx.coinbase ? 'recompensa' : TIPO_DA_VERSAO[tx.version] ?? 'pagamento';
export const eFixo = (tipo) => TIPOS_RAIZ.has(tipo);
const origemDe = (chain, e) => chain.allOutputs.get(toHex(e.prevTxid))?.[e.prevIndex];
const tipoDe = (o) => o.type ?? 1;

/** Contagem da janela atual. null = esta rede não tem a proposta. */
export function ativacaoRaiz(chain) {
  const P = chain.net.raiz;
  if (!P) return null;
  const { estado, ativaEm } = chain.estadoRaiz(), base = { inicio: P.inicio, janela: P.janela, limiar: P.limiar, ativaEm, sinais: 0, vistos: 0 };
  if (estado !== 'esperando') return { ...base, estado };
  if (chain.height + 1 < P.inicio) return { ...base, estado: 'antes' };
  const vistos = (chain.height - P.inicio + 1) % P.janela;
  let sinais = 0;
  for (let i = 0; i < vistos; i++) if (new TextDecoder().decode(chain.entryAt(chain.height - i).txs[0].tx.coinbase.extra).includes(SINAL_RAIZ)) sinais++;
  return { ...base, estado: 'contando', sinais, vistos };
}

/** Quantas vezes o endereço fixo já recebeu em bloco e quantas cabem. null = endereço de uso único. */
export function usoDoEndereco(chain, tipo, addrHex) {
  if (!eFixo(tipo)) return null;
  const f = chain.raizes.get(`${tipo}:${addrHex}`), cabem = inicioFilaCoinbase(tipo), recebidos = f?.comum ?? 0;
  return { recebidos, cabem, minerados: f?.coinbase ?? 0, cabemMinerados: cabem, // a outra metade das chaves
     cheio: recebidos >= cabem };
}

/** O que a transação é, de onde veio e para onde foi, com o texto certo de cada endereço. */
export async function lerTransacao(chain, tx) {
  const lado = async (o) => o ? { texto: await addressToText(o.addr, tipoDe(o)), fixo: eFixo(tipoDe(o)), valor: o.value } : { texto: null, fixo: false, valor: null };
  const tipo = tipoDaTransacao(tx), entradas = tx.inputs ?? [];
  const de = tx.coinbase ? [] : await Promise.all(entradas.map(async (e) => ({ ...await lado(origemDe(chain, e)), origem: toHex(e.prevTxid), indice: e.prevIndex })));
  const para = await Promise.all(tx.outputs.map(lado)), saiu = para.reduce((s, x) => s + x.valor, 0);
  const original = tipo === 'destravamento' ? toHex(entradas[0].prova.txid) : tx.morta ? toHex(await sha256(tx.morta)) : null;
  return {
    tipo, de, para, original, valor: saiu,
    taxa: tx.coinbase || de.some((x) => x.valor === null) ? null : de.reduce((s, x) => s + x.valor, 0) - saiu,
    // Segundo depósito: uma assinatura vale para todas as moedas daquele endereço.
    assinaturas: tx.coinbase ? 0 : tipo === 'segundo-deposito' ? tx.sigs.length : entradas.length,
    devolucao: tx.devolucao ? await addressToText(tx.devolucao.addr, tx.devolucao.type) : null,
  };
}

/** Saldo e últimos movimentos. O tipo conta: os mesmos bytes com outro tipo são outro endereço. */
export function movimentosDoEndereco(chain, tipo, addrHex, limite = 30) {
  const meu = (o) => !!o && tipoDe(o) === tipo && toHex(o.addr) === addrHex, lista = [];
  let saldo = 0, moedas = 0;
  for (const u of chain.utxo.values()) if (u.addrHex === addrHex && tipoDe(u) === tipo) { saldo += u.value; moedas++; }
  for (let altura = chain.height; altura >= 0 && lista.length < limite; altura--) {
    for (const t of chain.entryAt(altura).txs) {
      const valor = t.tx.outputs.reduce((s, o) => s + (meu(o) ? o.value : 0), 0), saiu = !t.tx.coinbase && t.tx.inputs.some((e) => meu(origemDe(chain, e)));
      if (valor || saiu) lista.push({ txid: t.txidHex, altura, valor, tipo: saiu ? (t.tx.version === 3 ? 'destravamento' : 'saida') : 'entrada' });
    }
  }
  return { saldo, moedas, lista };
}
