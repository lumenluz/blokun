// Fila de pagamentos: quem entra no próximo bloco e quem sai quando ela enche.
// É escolha local de quem monta o bloco; não muda o que é um bloco válido.
//  1. maior taxa por byte (a taxa de quem depende puxa o pagamento de que ele precisa);
//  2. empate, inclusive sem taxa: moedas maiores e paradas há mais tempo por byte. Lixo feito de moedas
//     minúsculas e recém-criadas fica atrás de pagamentos comuns;
//  3. ordem de chegada.

import { toHex } from './bytes.js';
import { outKey } from './tx.js';

const MAX_ANCESTRAIS = 25; // correntes maiores vão para o fim da fila, sem custo de cálculo

const origens = new WeakMap(); // pagamento → de quais transações vêm as moedas dele (não muda)
function pais(chain, m) {
  if (!origens.has(m)) origens.set(m, [...new Set(m.tx.inputs.map((e) => toHex(e.prevTxid)))]);
  return origens.get(m).filter((h) => chain.mempool.has(h));
}

function ancestrais(chain, m) {
  const vistos = new Set(), pilha = pais(chain, m);
  while (pilha.length) {
    const h = pilha.pop();
    if (vistos.has(h)) continue;
    vistos.add(h);
    if (vistos.size > MAX_ANCESTRAIS) return null;
    pilha.push(...pais(chain, chain.mempool.get(h)));
  }
  return vistos;
}

/** Valor × blocos parado, das moedas já confirmadas (moeda ainda na fila conta zero). */
function idade(chain, m) {
  let soma = 0;
  for (const e of m.tx.inputs) {
    const u = chain.utxo.get(outKey(toHex(e.prevTxid), e.prevIndex));
    if (u) soma += u.value * Math.max(0, chain.height + 1 - u.height);
  }
  return soma;
}

function nota(chain, m) {
  const anc = ancestrais(chain, m);
  if (!anc) return { m, anc, taxa: -1, idade: 0 };
  let taxa = m.fee, bytes = m.bytes.length, anos = idade(chain, m);
  for (const h of anc) { const a = chain.mempool.get(h); taxa += a.fee; bytes += a.bytes.length; anos += idade(chain, a); }
  return { m, anc, taxa: taxa / bytes, idade: anos / bytes };
}

const melhor = (a, b) => b.taxa - a.taxa || b.idade - a.idade || a.ordem - b.ordem;

function ordenada(chain) {
  return [...chain.mempool.values()].map((m, ordem) => ({ ...nota(chain, m), ordem })).sort(melhor);
}

/** Pagamentos para um bloco com `espaco` bytes livres, em ordem de chegada (o de que cada um depende vem antes). */
export function escolherPagamentos(chain, espaco) {
  const escolhidos = new Set();
  // a fila guarda sempre o pai antes do filho, então a ordem de chegada serve para o pacote
  const chegada = new Map([...chain.mempool.keys()].map((h, i) => [h, i]));
  for (const { m, anc } of ordenada(chain)) {
    if (escolhidos.has(m.txidHex)) continue;
    let pacote;
    if (anc) pacote = [...anc].filter((h) => !escolhidos.has(h)).sort((a, b) => chegada.get(a) - chegada.get(b)).concat(m.txidHex);
    else if (pais(chain, m).every((h) => escolhidos.has(h))) pacote = [m.txidHex];
    else continue;
    const bytes = pacote.reduce((s, h) => s + chain.mempool.get(h).bytes.length + 2, 0);
    if (bytes > espaco) continue;
    espaco -= bytes;
    for (const h of pacote) escolhidos.add(h);
  }
  // A taxa escolhe quem entra; dentro do bloco vale a ordem de chegada. Quando dois pagamentos vão para o mesmo endereço,
  // carteiras e corretoras usam o primeiro, e ele não pode mudar por causa da taxa nem depois de uma troca de ramo.
  return [...chain.mempool.values()].filter((m) => escolhidos.has(m.txidHex));
}

/**
 * A fila está cheia: abre espaço para `novo` tirando os piores, se ele for melhor que todos os que saem.
 * Pagamentos deste aparelho nunca saem. Devolve false, sem mexer em nada, se não der.
 */
export function abrirEspaco(chain, novo, maxTxs, maxBytes) {
  const candidato = nota(chain, novo);
  const filhos = new Map();
  for (const m of chain.mempool.values()) for (const p of pais(chain, m)) filhos.set(p, [...(filhos.get(p) ?? []), m.txidHex]);
  const sai = new Set();
  let txs = chain.mempool.size + 1, bytes = chain._mempoolBytes() + novo.bytes.length;
  for (const pior of ordenada(chain).reverse()) {
    if (txs <= maxTxs && bytes <= maxBytes) break;
    if (sai.has(pior.m.txidHex)) continue;
    if ((candidato.taxa - pior.taxa || candidato.idade - pior.idade) <= 0) return false;
    const grupo = new Set(), pilha = [pior.m.txidHex];
    while (pilha.length) { const h = pilha.pop(); if (grupo.has(h) || sai.has(h)) continue; grupo.add(h); pilha.push(...(filhos.get(h) ?? [])); }
    if ([...grupo].some((h) => chain.savedPayments.has(h) || candidato.anc?.has(h))) continue;
    for (const h of grupo) { sai.add(h); txs--; bytes -= chain.mempool.get(h).bytes.length; }
  }
  if (txs > maxTxs || bytes > maxBytes) return false;
  for (const h of sai) chain.mempool.delete(h);
  return true;
}
