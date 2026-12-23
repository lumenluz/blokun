// Blokun — Endereço Raiz · a matemática da raiz (docs/ENDERECO-RAIZ.md, seções 1, 2, 6, 7 e 9).
// Proposta inativa: o consenso só usa este módulo quando a rede tem `raiz` nos parâmetros (hoje nenhuma tem).
// Funções puras, sem estado da cadeia.
import { concatBytes, u32be } from './bytes.js';
import { taggedHash } from './hash.js';
import { wotsLookupAddress } from './wots.js';

/** Tipos de endereço de raiz e o número de níveis (h) de cada um. */
export const TIPOS_RAIZ = new Set([3, 4, 5]);
const NIVEIS = { 3: 10, 4: 12, 5: 16 };
export const nivelDoTipo = (tipo) => NIVEIS[tipo] ?? null;
/** Primeira chave da fila da coinbase: a metade de cima da raiz. */
export const inicioFilaCoinbase = (tipo) => 2 ** (nivelDoTipo(tipo) - 1);

/** Texto que um bloco põe na coinbase para sinalizar que roda as regras do Endereço Raiz. */
export const SINAL_RAIZ = '/raiz1/';
/** Maturidade das moedas de raiz, em blocos. */
export const MATURIDADE_RAIZ = 12;

/** Menor saída para uma raiz que os nós repassam, em kostab. Regra dos nós, fora do consenso. */
export const MIN_RAIZ_NOS = 1_000;

const no32 = (n) => n instanceof Uint8Array && n.length === 32;
const u8 = (n) => Uint8Array.of(n);

/** Chave-mestra da raiz: tipo, tamanho e conta entram, então raízes diferentes nunca compartilham chave. */
export function mestreDaRaiz(semente, tipo, conta = 0) {
  return taggedHash('blokun/raiz/v1/mestre', semente, u8(tipo), u8(nivelDoTipo(tipo)), u32be(conta));
}
/** Folha i: o endereço W-OTS+ da chave i, preso ao seu número. */
export function folhaRaiz(i, enderecoWots) { return taggedHash('blokun/raiz/folha', u32be(i), enderecoWots); }
/** Nó interno: nível do filho e posição do nó criado, contra ataque a muitos alvos (como no XMSS). */
export function noRaiz(nivel, posicao, esquerdo, direito) { return taggedHash('blokun/raiz/no', u8(nivel), u32be(posicao), esquerdo, direito); }
/** Endereço da raiz: o tipo (e com ele o tamanho) entra no topo. */
export function topoRaiz(tipo, noDoTopo) { return taggedHash('blokun/raiz/v1', u8(tipo), u8(nivelDoTipo(tipo)), noDoTopo); }

/** Gera a raiz inteira a partir da semente da carteira. Custo: 2^h chaves W-OTS+. */
export async function criarRaiz(semente, tipo, conta = 0, { onProgress } = {}) {
  const h = nivelDoTipo(tipo);
  if (!h) throw new Error('Tipo de raiz desconhecido');
  const mestra = await mestreDaRaiz(semente, tipo, conta);
  const total = 2 ** h, enderecosWots = new Array(total), folhas = new Array(total);
  for (let i = 0; i < total; i++) {
    enderecosWots[i] = await wotsLookupAddress(mestra, i);
    folhas[i] = await folhaRaiz(i, enderecosWots[i]);
    if (onProgress && (i & 255) === 255) onProgress((i + 1) / total);
  }
  const niveis = [folhas];
  for (let l = 0; l < h; l++) {
    const ant = niveis[l], prox = new Array(ant.length / 2);
    for (let i = 0; i < ant.length; i += 2) prox[i >> 1] = await noRaiz(l, i >> 1, ant[i], ant[i + 1]);
    niveis.push(prox);
  }
  const caminho = (i) => { const c = []; for (let l = 0, j = i; l < h; l++, j >>= 1) c.push(niveis[l][j ^ 1]); return c; };
  return { tipo, h, conta, mestra, enderecosWots, folhas, niveis, caminho, endereco: await topoRaiz(tipo, niveis[h][0]) };
}

/** Sobe da folha até o endereço. Devolve null se o caminho tiver tamanho ou nó inválido. */
export async function raizDoCaminho(folha, indice, caminho, tipo) {
  const h = nivelDoTipo(tipo);
  if (!h || !Array.isArray(caminho) || caminho.length !== h || !caminho.every(no32)) return null;
  if (!Number.isInteger(indice) || indice < 0 || indice >= 2 ** h) return null;
  let v = folha;
  for (let l = 0, j = indice; l < h; l++, j >>= 1) v = j & 1 ? await noRaiz(l, j >> 1, caminho[l], v) : await noRaiz(l, j >> 1, v, caminho[l]);
  return topoRaiz(tipo, v);
}

function nosDaMultiprova(indices, h, no) {
  let atuais = [...new Set(indices)].sort((a, b) => a - b);
  const nos = [];
  for (let l = 0; l < h; l++) {
    const conj = new Set(atuais);
    for (const i of atuais) if (!conj.has(i ^ 1)) nos.push(no(l, i ^ 1));
    atuais = [...new Set(atuais.map((i) => i >> 1))];
  }
  return nos;
}
/** Nós que várias chaves da mesma raiz precisam, sem repetir os que têm em comum. */
export function multiprova(raiz, indices) { return nosDaMultiprova(indices, raiz.h, (l, i) => raiz.niveis[l][i]); }

/**
 * Sobe várias folhas juntas. pares = [{ indice, folha }]. Cada nó é usado exatamente uma vez, todos com 32 bytes.
 * Devolve o endereço ou null.
 */
export async function raizDaMultiprova(pares, nos, tipo) {
  const h = nivelDoTipo(tipo);
  if (!h || !Array.isArray(nos) || !nos.every(no32)) return null;
  let mapa = new Map(pares.map((p) => [p.indice, p.folha]));
  if (!pares.length || mapa.size !== pares.length || pares.some((p) => !Number.isInteger(p.indice) || p.indice < 0 || p.indice >= 2 ** h)) return null;
  let pos = 0;
  for (let l = 0; l < h; l++) {
    const prox = new Map();
    for (const i of [...mapa.keys()].sort((a, b) => a - b)) {
      if (prox.has(i >> 1)) continue;
      const vi = mapa.get(i), vs = mapa.has(i ^ 1) ? mapa.get(i ^ 1) : nos[pos++];
      if (!vs) return null;
      prox.set(i >> 1, await noRaiz(l, i >> 1, i & 1 ? vs : vi, i & 1 ? vi : vs));
    }
    mapa = prox;
  }
  return pos === nos.length && mapa.size === 1 && mapa.has(0) ? topoRaiz(tipo, mapa.get(0)) : null;
}

/** Mensagem que a chave de uma moeda de raiz assina (seção 6). */
export function sighashRaiz(txid, indiceEntrada, txidGasto, indiceGasto, tipo, endereco, chave) {
  return taggedHash('blokun/sighash/raiz/v2', txid, u8(indiceEntrada), concatBytes(txidGasto, u8(indiceGasto)), u8(tipo), endereco, u32be(chave));
}

/** Taxa do destravamento (seção 7): 0,01% do valor, arredondado para baixo, sem mínimo. Valor em kostab. */
export const taxaDestravar = (valor) => Math.floor(valor / 10_000);

/**
 * Estado da ativação para validar o bloco na altura `altura` (seção 9).
 * textoCoinbase(h) devolve o texto da coinbase do bloco h da cadeia em que se está validando.
 * P = { inicio, janela, limiar }. Uma janela só conta quando está inteira abaixo de `altura`.
 */
export function estadoAtivacao(textoCoinbase, altura, P) {
  for (let s = P.inicio; s + P.janela - 1 < altura; s += P.janela) {
    let sinais = 0;
    for (let h = s; h < s + P.janela; h++) if (String(textoCoinbase(h) ?? '').includes(SINAL_RAIZ)) sinais++;
    if (sinais >= P.limiar) {
      const ativaEm = s + 2 * P.janela;
      return { estado: altura >= ativaEm ? 'ativa' : 'travada', ativaEm };
    }
  }
  return { estado: 'esperando', ativaEm: null };
}
