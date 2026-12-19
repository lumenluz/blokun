// Pool Blokun — sessão no aparelho: cadeia de partes + relay da pool + lista de endereços desta carteira.
// Usada pelo site (navegador) e pelo minerador nativo. Só lê a cadeia da rede; não mexe nas regras dela.

import { toHex, fromHex } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { compactToTarget, workOf, hashMeetsTarget } from '../core/block.js';
import { blockReward } from '../core/params.js';
import { CadeiaDePartes, PARAMS_POOL } from './cadeia-partes.js';
import { criarContexto, carregarListaTaxa, carregarListasTaxa, montarCandidato, chaveEnd } from './rede.js';
import { encodeLista } from './parte.js';
import { PoolRelay } from './transporte.js';
import { TAXA_LISTA, TAXA_PARTES } from './taxa.js';

export const POOL_LIGADA = () => !!TAXA_LISTA.trim();
const TAMANHO_LISTA = 100;
const TROCAR_COM = 10; // mínimo de endereços livres guardados na lista atual (ver reservaCauda)
const RESERVA_MAX = 90;
// Uma lista recebe um pagamento por bloco da pool enquanto houver parte dela na janela PPLNS (720 partes ≈ 6 h).
// Se trocar de lista com poucos endereços livres, a lista antiga esgota antes de as partes dela saírem da janela,
// e o peso que sobra vai para o endereço sem dono (dividir: semDono). Por isso a troca guarda, na lista atual,
// endereços para todos os blocos da pool esperados na janela (contados nas últimas 6 h, com folga de 50%).

export class PoolSessao {
  /**
   * @param {object} o
   * @param {object} o.chain    Chain da rede (só leitura)
   * @param {Uint8Array} o.sk   chave Nostr do aparelho (envelope dos eventos)
   * @param {() => Promise<{tipo:number, addr:Uint8Array}[]>} o.novosEnderecos  gera endereços novos da carteira
   * @param {{get(k), set(k,v)}} o.guarda  onde guardar a lista atual (localStorage / arquivo)
   */
  constructor({ chain, sk, novosEnderecos, guarda, relays, aoMudar = () => {}, taxaTexto = null, taxaImpressao = null }) {
    Object.assign(this, { chain, sk, novosEnderecos, guarda, relays, aoMudar, taxaTexto, taxaImpressao });
    this.minhas = 0;          // partes minhas aceitas nesta sessão
    this.blocosAchados = 0;   // blocos da pool achados por este aparelho
  }

  async iniciar() {
    if (!this.taxaTexto && !POOL_LIGADA()) throw new Error('A pool ainda não está disponível nesta versão');
    const { lista } = this.taxaTexto ? await carregarListaTaxa(this.taxaTexto, this.taxaImpressao) : await carregarListasTaxa(TAXA_PARTES());
    this.ctx = criarContexto({ chain: this.chain, listaTaxa: lista });
    this.cadeia = new CadeiaDePartes({ limite: (1n << 256n) - 1n, contexto: this.ctx });
    this.relay = new PoolRelay({ cadeia: this.cadeia, sk: this.sk, tag: this.chain.net.id, relays: this.relays, aoMudar: () => this.aoMudar() });
    this.relay.start();
    await this._garantirLista();
    return this;
  }

  parar() { this.relay?.stop(); }

  /** Lista de endereços desta carteira na pool: carrega a guardada ou gera uma nova (e publica). */
  async _garantirLista() {
    const salva = this.guarda.get('pool.lista');
    let bytes = salva ? fromHex(salva) : null;
    if (bytes) {
      const r = await this.cadeia.adicionarLista(bytes);
      if (r.status === 'inválida') bytes = null;
    }
    if (!bytes || this.livres(bytes) < this.reservaCauda()) {
      const enderecos = await this.novosEnderecos(TAMANHO_LISTA);
      bytes = encodeLista(enderecos);
      await this.cadeia.adicionarLista(bytes);
      this.guarda.set('pool.lista', toHex(bytes));
    }
    this.listaBytes = bytes;
    this.raiz = await sha256(bytes);
    this.raizHex = toHex(this.raiz);
    await this.relay.publicarLista(bytes);
  }

  /** Endereços que a lista em uso precisa guardar para pagar as partes dela que ainda estão na janela. */
  reservaCauda() {
    const tip = this.chain.tip;
    if (!tip?.header) return TROCAR_COM;
    const desde = tip.header.time - PARAMS_POOL.janela * PARAMS_POOL.tempoParte;
    let n = 0;
    for (let h = this.chain.height; h >= 1; h--) {
      const e = this.chain.entryAt(h);
      if (!e?.header || e.header.time < desde) break;
      const ex = e.txs?.[0]?.tx?.coinbase?.extra;
      if (ex && ex.length === 36 && ex[0] === 66 && ex[1] === 75 && ex[2] === 80 && ex[3] === 49) n++;
    }
    return Math.min(RESERVA_MAX, Math.max(TROCAR_COM, Math.ceil(n * 1.5) + 5));
  }

  /** Quantos endereços da lista ainda não receberam nada. */
  livres(bytes = this.listaBytes) {
    const lista = decodeEnderecos(bytes);
    const alt = this.chain.height;
    return lista.filter((e) => !this.ctx.indice.pagoAte(chaveEnd(e.tipo, e.addr), alt)).length;
  }

  get pronta() { return !!this.relay?.pronto; }

  /** Blocos da cadeia principal achados pela pool (coinbase com o selo BKP1). */
  get blocosPool() {
    let n = 0;
    for (let h = Math.max(1, this.chain.height - 5000); h <= this.chain.height; h++) {
      const ex = this.chain.entryAt(h)?.txs?.[0]?.tx?.coinbase?.extra;
      if (ex && ex.length === 36 && ex[0] === 66 && ex[1] === 75 && ex[2] === 80 && ex[3] === 49) n++;
    }
    return n;
  }

  /** Monta o bloco candidato da pool para minerar agora. */
  async candidato() {
    // nunca minerar antes de ter a cadeia de partes: sem ela, a parte nova abriria uma cadeia paralela
    if (!this.pronta) throw new Error('A pool ainda está sincronizando. Tente de novo em instantes.');
    if (!this.cadeia.ponta && this.relay.historicoVisto > 0) throw new Error('A pool ainda não conseguiu montar a cadeia de partes. Tente de novo em instantes.');
    if (this.livres() < this.reservaCauda()) await this._garantirLista();
    return montarCandidato({ chain: this.chain, cadeia: this.cadeia, raiz: this.raiz });
  }

  /**
   * Um worker achou um cabeçalho que atinge o alvo da parte. Valida, publica e, se também atingir o alvo
   * da rede, entrega o bloco à cadeia (que publica sozinha pelos relays da rede).
   * @returns {{parte:boolean, bloco:boolean, motivo?:string}}
   */
  async entregar(cand, cabecalho, hashPow) {
    const nonce = cabecalho.slice(73, 81);
    const ehBloco = hashMeetsTarget(hashPow, cand.alvoRede);
    const { parte, bloco } = cand.finalizar(nonce, ehBloco);
    // Bloco da rede primeiro, sempre: ele vale para a rede mesmo que a parte seja recusada pela pool
    // (achado A3 da auditoria). A cadeia publica o bloco sozinha pelos relays da rede.
    let blocoOk = false;
    if (bloco) {
      try { const rb = await this.chain.addBlock(bloco); blocoOk = String(rb.status).startsWith('aceito'); } catch { /* segue para a parte */ }
      if (blocoOk) this.blocosAchados++;
    }
    const r = await this.cadeia.adicionar(parte);
    if (r.status !== 'aceita') { this.aoMudar(); return { parte: false, bloco: blocoOk, motivo: r.motivo || r.status }; }
    this.minhas++;
    await this.relay.publicarParte(parte, r.hex, cand.meta.altura);
    this.aoMudar();
    return { parte: true, bloco: blocoOk };
  }

  /** Números para o card: força da pool, minhas partes na janela, estimativa por bloco. */
  resumo() {
    const c = this.cadeia;
    if (!c?.ponta) return { partes: 0, minhasNaJanela: 0, fracao: 0, forcaPool: 0, estimativaKostab: 0, alturaParte: 0 };
    const w = c.ancestrais(c.ponta, Math.min(c.p.janela, c.ponta.altura + 1));
    let total = 0n, meu = 0n, minhas = 0;
    for (const e of w) {
      const pesos = [e, ...e.tiosEntradas];
      for (const x of pesos) { total += x.peso; if (toHex(x.meta.raiz) === this.raizHex) { meu += x.peso; minhas++; } }
    }
    // força da pool: TODAS as partes recebidas na última meia hora (inclusive ramos laterais) ÷ o tempo
    const agora = this.chain.clock(), JANELA_S = 1800;
    let trabalho = 0, maisVelha = agora;
    for (const e of c.partes.values()) {
      if (e.header.time >= agora - JANELA_S && e.header.time <= agora + 60) { trabalho += Number(workOf(e.alvo)); maisVelha = Math.min(maisVelha, e.header.time); }
    }
    const dt = Math.max(60, agora - maisVelha);
    const fracao = total ? Number((meu * 1_000_000n) / total) / 1_000_000 : 0;
    const premio = 0.98 * blockReward(this.chain.height + 1, this.chain.net);
    return {
      partes: w.length, minhasNaJanela: minhas, fracao,
      forcaPool: dt > 0 ? trabalho / dt : 0,
      estimativaKostab: Math.floor(fracao * premio),
      alturaParte: c.ponta.altura,
      alvoParte: compactToTarget(c.ponta.meta.bits),
    };
  }
}

function decodeEnderecos(bytes) {
  const out = [];
  for (let i = 0; i < bytes[1]; i++) out.push({ tipo: bytes[2 + 33 * i], addr: bytes.slice(3 + 33 * i, 2 + 33 * (i + 1)) });
  return out;
}
