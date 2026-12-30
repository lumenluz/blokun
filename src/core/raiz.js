// Blokun — Endereço Raiz · a matemática da raiz (docs/ENDERECO-RAIZ.md, seções 1, 2, 6, 7 e 9).
// Proposta inativa: o consenso só usa este módulo quando a rede tem `raiz` nos parâmetros (hoje nenhuma tem).
// Funções puras, sem estado da cadeia.
import { concatBytes, u32be, toHex, toBase64, fromBase64, bytesEqual } from './bytes.js';
import { taggedHash } from './hash.js';
import { wotsLookupAddress } from './wots.js';

/** Tipos de endereço de raiz e o número de níveis (h) de cada um. */
export const TIPOS_RAIZ = new Set([3, 4, 5]);
const NIVEIS = { 3: 10, 4: 12, 5: 16 };
export const nivelDoTipo = (tipo) => NIVEIS[tipo] ?? null;
/** Primeira chave da fila da coinbase: a metade de cima da raiz. */
export const inicioFilaCoinbase = (tipo) => 2 ** (nivelDoTipo(tipo) - 1);

/**
 * Texto que um bloco põe na coinbase para sinalizar que roda as regras do Endereço Raiz com o prazo desta versão.
 * A versão de 26/12/2026 usava /raiz1/ e contava janelas de 1.008 blocos: ligaria em outra altura, então não conta aqui.
 */
export const SINAL_RAIZ = '/raiz2/';
/** Maturidade das moedas de raiz, em blocos. */
export const MATURIDADE_RAIZ = 12;

/** Menor saída para uma raiz que os nós repassam, em kostab: 0,01 BLUN. Regra dos nós, fora do consenso. Encher
 * os 512 lugares de um endereço alheio passa a custar 5,12 BLUN, que ficam com o dono dele. */
export const MIN_RAIZ_NOS = 1_000_000;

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
    if ((i & 3) === 3) { await onProgress?.((i + 1) / total); await new Promise((r) => setTimeout(r, 0)); } // não trava a tela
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

// Nível guardado no resumo: a carteira recalcula 2^nível chaves para assinar (32 na raiz de 1.024) em vez de todas.
export const NIVEL_GUARDADO = { 3: 5, 4: 5, 5: 6 };

/**
 * O que a carteira guarda de uma raiz: endereço e os nós de um nível do meio, tudo público. Cerca de 1 KB na raiz de
 * 1.024. As chaves saem sempre da semente.
 */
export function resumirRaiz(raiz) {
  return { tipo: raiz.tipo, conta: raiz.conta, addr: toHex(raiz.endereco), nos: toBase64(concatBytes(...raiz.niveis[NIVEL_GUARDADO[raiz.tipo]])) };
}

/**
 * Marcas públicas de uma raiz, para achar no relay os gastos dela que saíram da cadeia: o endereço (multiprova) e os
 * dois nós logo abaixo do topo (todo caminho termina num deles). Sozinhas não provam nada: quem lê confere a assinatura.
 */
export async function marcasDaRaiz(resumo) {
  const { tipo } = resumo, bytes = fromBase64(resumo.nos);
  let nos = Array.from({ length: bytes.length / 32 }, (_, i) => bytes.slice(i * 32, i * 32 + 32));
  for (let l = NIVEL_GUARDADO[tipo]; nos.length > 2; l++) nos = await Promise.all(Array.from({ length: nos.length / 2 }, (_, i) => noRaiz(l, i, nos[2 * i], nos[2 * i + 1])));
  return [resumo.addr, ...nos.map(toHex)];
}

/**
 * Reabre a raiz para gastar `chaves`: devolve { mestra, h, niveis, caminho }, pronto para multiprova().
 * folhas(mestra, base, n): quem calcula as folhas em outro lugar (o nó, em threads).
 */
export async function abrirRaiz(semente, resumo, chaves, { folhas = null } = {}) {
  const { tipo, conta } = resumo, h = nivelDoTipo(tipo), corte = NIVEL_GUARDADO[tipo];
  if (!h) throw new Error('Tipo de raiz desconhecido');
  const mestra = await mestreDaRaiz(semente, tipo, conta), bytes = fromBase64(resumo.nos);
  const niveis = Array.from({ length: h + 1 }, () => []);
  for (let i = 0; i < 2 ** (h - corte); i++) niveis[corte][i] = bytes.slice(i * 32, i * 32 + 32);
  for (let l = corte; l < h; l++) for (let i = 0; i < niveis[l].length; i += 2) niveis[l + 1][i >> 1] = await noRaiz(l, i >> 1, niveis[l][i], niveis[l][i + 1]);
  let certo = toHex(await topoRaiz(tipo, niveis[h][0])) === resumo.addr;
  for (const parte of new Set(chaves.map((c) => c >> corte))) {
    if (!certo) break;
    const base = parte << corte;
    if (folhas) (await folhas(mestra, base, 2 ** corte)).forEach((f, k) => { niveis[0][base + k] = f; });
    else for (let i = base; i < base + 2 ** corte; i++) niveis[0][i] = await folhaRaiz(i, await wotsLookupAddress(mestra, i));
    await new Promise((r) => setTimeout(r, 0));
    for (let l = 0; l < corte; l++) for (let i = base >> l; i < (base + 2 ** corte) >> l; i += 2) {
      const no = await noRaiz(l, i >> 1, niveis[l][i], niveis[l][i + 1]);
      if (l + 1 < corte) niveis[l + 1][i >> 1] = no; else certo = bytesEqual(no, niveis[corte][i >> 1]);
    }
  }
  if (!certo) throw new Error('Esta raiz não é desta carteira');
  const caminho = (i) => { const c = []; for (let l = 0, j = i; l < h; l++, j >>= 1) c.push(niveis[l][j ^ 1]); return c; };
  return { tipo, h, conta, mestra, niveis, caminho };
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

/** Texto da coinbase de quem minera sozinho: sinaliza só se os parâmetros da rede já trazem a proposta. */
export const textoDoBloco = (net) => net.raiz ? `Blokun ${SINAL_RAIZ}` : 'Blokun';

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
