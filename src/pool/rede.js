// Pool Blokun — ligação com a rede principal (docs/POOL.md, regras 4 e 7, taxa da pool).
// Só LÊ a Chain: nada aqui altera a cadeia da rede.

import { toHex, textEncoder } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { encodeHeader, encodeBlock, merkleRoot, powHash, compactToTarget, BLOCK_VERSION } from '../core/block.js';
import { encodeTx, txidOf } from '../core/tx.js';
import { blockReward } from '../core/params.js';
import { addressFromText } from '../core/address.js';
import { extraDaParte, ramoDaCoinbase, encodeParte } from './parte.js';
import { PAGAMENTO_MINIMO } from './divisao.js';
import { ALTURA_REGRA_2, ALTURA_REGRA_3 } from './regra.js';
import { TIPOS_RAIZ, inicioFilaCoinbase } from '../core/raiz.js';
import { escolherPagamentos } from '../core/fila.js';

export const MAX_ATRASO_S = 2 * 3600; // regra 4: a parte é feita no máximo 2 h depois do bloco que ela aponta

const chaveEnd = (tipo, addr) => (tipo ?? 1).toString(16).padStart(2, '0') + toHex(addr);

// ---------- lista de endereços da taxa ----------

/** Normaliza o texto da lista (um endereço blk1 por linha) e calcula a impressão digital. */
export async function impressaoLista(texto) {
  const linhas = texto.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#'));
  return { linhas, impressao: toHex(await sha256(textEncoder.encode(linhas.join('\n')))) };
}

/** Carrega a lista publicada e confere a impressão digital gravada no software. */
export async function carregarListaTaxa(texto, impressaoEsperada) {
  const { linhas, impressao } = await impressaoLista(texto);
  if (impressaoEsperada && impressao !== impressaoEsperada) throw new Error('Lista da taxa não confere com a impressão digital publicada');
  if (!linhas.length) throw new Error('Lista da taxa vazia');
  const lista = [];
  const vistos = new Set();
  for (const l of linhas) {
    const addr = await addressFromText(l);
    const k = chaveEnd(1, addr);
    if (vistos.has(k)) throw new Error('Endereço repetido na lista da taxa');
    vistos.add(k);
    lista.push({ tipo: 1, addr });
  }
  return { lista, impressao };
}

/**
 * Carrega a lista da taxa em partes (original + continuações), cada uma com a sua impressão digital.
 * Devolve uma lista única, na ordem de uso, recusando endereço repetido entre as partes.
 */
export async function carregarListasTaxa(partes) {
  const lista = [];
  const vistos = new Set();
  const impressoes = [];
  for (const [texto, impressao] of partes) {
    const parte = await carregarListaTaxa(texto, impressao);
    for (const e of parte.lista) {
      const k = chaveEnd(e.tipo, e.addr);
      if (vistos.has(k)) throw new Error('Endereço repetido na lista da taxa');
      vistos.add(k);
      lista.push(e);
    }
    impressoes.push(parte.impressao);
  }
  return { lista, impressoes };
}

// ---------- índice de endereços pagos na cadeia principal ----------

/**
 * Para cada endereço: a primeira altura da cadeia principal em que recebeu um PAGAMENTO DE POOL possível:
 * saída de recompensa de bloco (coinbase) com pelo menos 0,1 BLUN. Transferências comuns e valores pequenos não
 * contam, senão qualquer um "queimaria" endereços alheios com 1 kostab (auditoria C1). Acompanha reorganizações.
 */
export class IndicePagos {
  constructor(chain) {
    this.chain = chain;
    this.primeira = new Map(); // chave → altura
    this.hexEm = [];           // altura → hex do bloco já indexado
    this.usos = new Map();     // 'tipo:raiz' → alturas em que a fila da coinbase dela gastou uma chave, em ordem
  }

  atualizar() {
    const best = this.chain.best;
    let h = 0;
    while (h < this.hexEm.length && h < best.length && this.hexEm[h] === best[h]) h++;
    if (h < this.hexEm.length) {
      for (const [k, alt] of this.primeira) if (alt >= h) this.primeira.delete(k);
      for (const [k, alturas] of this.usos) { while (alturas.length && alturas.at(-1) >= h) alturas.pop(); if (!alturas.length) this.usos.delete(k); }
      this.hexEm.length = h;
    }
    for (; h < best.length; h++) {
      const e = this.chain.entries.get(best[h]);
      for (const t of e.txs) for (const o of t.tx.coinbase ? t.tx.outputs : []) {
        if (TIPOS_RAIZ.has(o.type)) { this._usar(`${o.type}:${toHex(o.addr)}`, h); continue; } // raiz: conta toda saída, porque toda saída gasta uma chave
        if (BigInt(o.value) < PAGAMENTO_MINIMO) continue;
        const k = chaveEnd(o.type, o.addr);
        if (!this.primeira.has(k)) this.primeira.set(k, h);
      }
      // destravamentos que gastaram chave dessa metade (a cadeia anota ao aplicar o bloco)
      for (const k of e.naCoinbase ?? []) this._usar(k, h);
      this.hexEm[h] = best[h];
    }
  }

  _usar(k, h) {
    if (!this.usos.has(k)) this.usos.set(k, []);
    this.usos.get(k).push(h);
  }

  /** Quantas chaves da fila da coinbase desta raiz ('tipo:endereço') já foram gastas até a altura (inclusive). */
  usosAte(nome, altura) {
    this.atualizar();
    const a = this.usos.get(nome) ?? [];
    let lo = 0, hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= altura) lo = m + 1; else hi = m; }
    return lo;
  }

  /** O endereço já tinha recebido até a altura `altura` (inclusive)? */
  pagoAte(chave, altura) {
    this.atualizar();
    return this.pagoNoIndiceAte(chave, altura);
  }

  /** Consulta após atualizar o índice, para quem percorre a lista inteira. */
  pagoNoIndiceAte(chave, altura) {
    const a = this.primeira.get(chave);
    return a !== undefined && a <= altura;
  }
}

// ---------- contexto para a CadeiaDePartes ----------

export function criarContexto({ chain, listaTaxa, net = chain.net, alturaRegra2 = ALTURA_REGRA_2, alturaRegra3 = ALTURA_REGRA_3, raizesTaxa = [] }) {
  const indice = new IndicePagos(chain);
  const taxaIndexada = listaTaxa.map((end) => [chaveEnd(end.tipo, end.addr), end]);
  const chavesTaxa = new Set([...taxaIndexada.map(([chave]) => chave), ...raizesTaxa.map((r) => chaveEnd(r.tipo, r.addr))]);
  const blocoAnterior = (header) => {
    const e = chain.entries.get(toHex(header.prev));
    return e && e.status === 'valid' ? e : null;
  };

  /** Raiz que pode receber no bloco depois de `e`: proposta ativa nesse ramo e chave livre na fila da coinbase. */
  const raizLivreEm = (r, e) => chain._raizAtiva(e) && indice.usosAte(`${r.tipo}:${toHex(r.addr)}`, e.height) < inicioFilaCoinbase(r.tipo);

  return {
    indice,
    comRaiz: !!net.raiz,
    sinaliza: (altura) => altura >= alturaRegra3,
    raizLivre(r, header) { const e = blocoAnterior(header); return !!e && raizLivreEm(r, e); },
    powHash: (bytes) => powHash(bytes, net),
    recompensa: (altura) => blockReward(altura, net),
    agora: () => chain.clock(),
    ehEnderecoTaxa: (k) => chavesTaxa.has(k),

    /**
     * Regra 4, só com dados fixos (auditoria C4): a decisão não pode mudar com a hora de agora nem com blocos
     * que chegam depois, senão quem confere ao vivo e quem baixa o histórico discordam e a pool racha.
     *  - o bloco anterior da rede é conhecido e válido;
     *  - a parte foi feita no máximo 2 h depois do horário desse bloco;
     *  - o bloco não é mais velho que o da parte anterior (tolerância de 1, para reorganização).
     */
    async redeConfere(header, tx, cabecalhoAnterior = null) {
      const e = blocoAnterior(header);
      if (!e) return 'bloco anterior da rede desconhecido';
      if (header.time > e.header.time + MAX_ATRASO_S) return 'bloco da rede velho demais para o horário da parte';
      if (cabecalhoAnterior) {
        const ea = blocoAnterior(cabecalhoAnterior);
        if (ea && e.height < ea.height - 1) return 'bloco da rede mais velho que o da parte anterior';
      }
      if (header.version !== BLOCK_VERSION) return 'versão de bloco desconhecida';
      if (header.bits !== chain.nextBits(e)) return 'dificuldade da rede diferente da exigida';
      if (header.time <= chain.medianTimePast(e)) return 'horário anterior à mediana da rede';
      // A regra horarioDoPai é só dos blocos. Aqui ela separaria a pool entre quem atualizou e quem não: 1 parte em 9.981
      // (20 a 24/12/2026) tinha horário 15 s menor que o do bloco, por diferença de relógio.
      if (!tx.coinbase || tx.coinbase.height !== e.height + 1) return 'altura errada na coinbase';
      return null;
    },

    jaPago(chave, header) {
      const e = blocoAnterior(header);
      return e ? indice.pagoAte(chave, e.height) : true;
    },

    /** Depende só da altura do bloco: quem confere ao vivo e quem baixa o histórico decidem igual. */
    semDescarte(header) {
      const e = blocoAnterior(header);
      return !!e && e.height + 1 >= alturaRegra2;
    },

    /** Primeiro endereço da lista que ainda não recebeu nada até o bloco anterior da parte. */
    enderecoTaxa(header) {
      const e = blocoAnterior(header);
      if (!e) throw new Error('bloco anterior da rede desconhecido');
      for (const r of raizesTaxa) if (this.raizLivre(r, header)) return r;
      indice.atualizar();
      for (const [chave, end] of taxaIndexada) if (!indice.pagoNoIndiceAte(chave, e.height)) return end;
      throw new Error('lista da taxa esgotada');
    },

    /** Quantos endereços da lista ainda estão livres (para avisar quando faltar pouco). */
    taxaLivres() {
      const alt = chain.height;
      indice.atualizar();
      return taxaIndexada.filter(([chave]) => !indice.pagoNoIndiceAte(chave, alt)).length;
    },
  };
}

// ---------- candidato de mineração pela pool ----------

/**
 * Monta o bloco candidato da pool em cima da ponta da rede e da ponta da cadeia de partes.
 * Devolve o cabeçalho para minerar e `finalizar(nonce)`, que gera a parte (e o bloco, se atingir o alvo da rede).
 */
/** raiz: Uint8Array(32) da lista de endereços do minerador (já entregue à cadeia com adicionarLista). */
export async function montarCandidato({ chain, cadeia, raiz, tempo }) {
  const tip = chain.tip;
  const altura = tip.height + 1;
  const picked = chain._semEstourarRaizes(escolherPagamentos(chain, chain.net.maxBlockBytes - 81 - 200 - 255 * 41));
  const taxas = picked.reduce((s, m) => s + m.fee, 0);
  const total = BigInt(blockReward(altura, chain.net) + taxas);
  const bitsRede = chain.nextBits(tip);
  const time = Math.max(tempo ?? chain.clock(), chain.medianTimePast(tip) + 1, tip.header.time,
    cadeia.ponta ? cadeia.medianaTempo(cadeia.ponta) + 1 : 0);
  const ant = cadeia.ponta;
  const meta = {
    anterior: ant ? fromHexBytes(ant.hex) : new Uint8Array(32),
    altura: ant ? ant.altura + 1 : 0,
    raiz,
    bits: cadeia.proxBits(ant, bitsRede),
    tios: escolherTios(cadeia, ant),
  };
  const { saidas } = await cadeia.coinbaseEsperada({ anterior: ant, meta, header: { prev: tip.hash, bits: bitsRede }, total });
  const cbTx = { coinbase: { height: altura, extra: await extraDaParte(meta, cadeia.ctx.sinaliza?.(altura)) }, outputs: saidas };
  const coinbase = encodeTx(cbTx);
  const txids = [await txidOf(cbTx), ...picked.map((m) => m.txid)];
  const header = { version: BLOCK_VERSION, prev: tip.hash, merkle: await merkleRoot(txids), time, bits: bitsRede, nonce: new Uint8Array(8) };
  const ramo = await ramoDaCoinbase(txids);
  const txsBytes = [coinbase, ...picked.map((m) => m.bytes)];
  return {
    altura, meta, total,
    cabecalho: encodeHeader(header),
    alvoParte: compactToTarget(meta.bits),
    alvoRede: compactToTarget(bitsRede),
    /** nonce: Uint8Array(8). Devolve a parte e, se `ehBloco`, o bloco completo para a rede. */
    finalizar(nonce, ehBloco = false) {
      const h = { ...header, nonce };
      const cab = encodeHeader(h);
      return { parte: encodeParte({ cabecalho: cab, coinbase, ramo, meta }), bloco: ehBloco ? encodeBlock(h, txsBytes) : null };
    },
  };
}

function fromHexBytes(hex) {
  const u = new Uint8Array(hex.length / 2);
  for (let i = 0; i < u.length; i++) u[i] = parseInt(hex.substr(i * 2, 2), 16);
  return u;
}

/** Tios disponíveis: partes de ramos irmãos recentes que ninguém da linha citou ainda (até 3). */
function escolherTios(cadeia, ant) {
  if (!ant) return [];
  const linhaArr = cadeia.ancestrais(ant, cadeia.p.profTios + 2);
  const linha = new Set(linhaArr.map((e) => e.hex));
  const citados = new Set();
  for (const e of linhaArr) for (const t of e.tiosHex) citados.add(t);
  const altura = ant.altura + 1;
  const out = [];
  const candidatas = [];
  for (let a = altura - cadeia.p.profTios; a < altura; a++) for (const h of cadeia.porAltura.get(a) || []) candidatas.push(cadeia.partes.get(h));
  for (const e of candidatas) {
    if (out.length >= 3) break;
    if (linha.has(e.hex) || citados.has(e.hex)) continue;
    if (e.altura >= altura || e.altura < altura - cadeia.p.profTios) continue;
    if (e.anteriorHex && !linha.has(e.anteriorHex)) continue;
    out.push(fromHexBytes(e.hex));
  }
  return out;
}

export { chaveEnd };
