// Pool Blokun — sessão no aparelho: cadeia de partes + relay da pool + lista de endereços desta carteira.
// Usada pelo site (navegador) e pelo minerador nativo. Só lê a cadeia da rede; não mexe nas regras dela.

import { toHex, fromHex } from '../core/bytes.js';
import { compactToTarget, workOf, hashMeetsTarget } from '../core/block.js';
import { blockReward } from '../core/params.js';
import { CadeiaDePartes } from './cadeia-partes.js';
import { criarContexto, carregarListaTaxa, carregarListasTaxa, montarCandidato, chaveEnd } from './rede.js';
import { decodeLista, encodeLista, encodeListaRaizes } from './parte.js';
import { inicioFilaCoinbase } from '../core/raiz.js';
import { PoolRelay } from './transporte.js';
import { TAXA_LISTA, TAXA_PARTES, TAXA_RAIZES } from './taxa.js';
import { encodeProva } from './prova.js';
import { blocoDaPool, enderecosInsuficientes, escolherRaizes, PAUSA_ENDERECOS, precisaTrocar, reservaDaRede, TAMANHO_LISTA } from './enderecos.js';

export const HISTORICO_INCOMPLETO = 'A pool ainda está baixando o histórico.';
export const POOL_LIGADA = () => !!TAXA_LISTA.trim();
// Uma lista recebe um pagamento por bloco da pool enquanto houver parte dela na janela PPLNS (720 partes ≈ 6 h).
// Se trocar de lista com poucos endereços livres, a lista antiga esgota antes de as partes dela saírem da janela,
// e o peso que sobra vai para o endereço sem dono (dividir: semDono). Por isso a troca guarda, na lista atual,
// endereços para todos os blocos da pool esperados na janela (contados nas últimas 6 h, com folga de 50%).

export class PoolSessao {
  /**
   * @param {object} o
   * @param {object} o.chain    Chain da rede (só leitura)
   * @param {Uint8Array} o.sk   chave Nostr do aparelho (envelope dos eventos)
   * @param {(max:number, min:number) => Promise<{tipo:number, addr:Uint8Array}[]>} o.novosEnderecos
   * @param {() => {tipo:number, addr:Uint8Array}[]} [o.raizesDaCarteira]  raízes de 65.536 desta carteira, na ordem
   *   em que foram criadas; usadas só com a proposta ativa. Quando acabam, a sessão volta para novosEnderecos
   * @param {{get(k), set(k,v)}} o.guarda  onde guardar a lista atual (localStorage / arquivo)
   */
  constructor({ chain, sk, novosEnderecos, raizesDaCarteira = () => [], guarda, relays, aoMudar = () => {}, taxaTexto = null, taxaImpressao = null, alturaRegra2, alturaRegra3 }) {
    Object.assign(this, { chain, sk, novosEnderecos, raizesDaCarteira, guarda, relays, aoMudar, taxaTexto, taxaImpressao, alturaRegra2, alturaRegra3 });
    this.minhas = 0;          // partes minhas aceitas nesta sessão
    this.blocosAchados = 0;   // blocos da pool achados por este aparelho
    this.raizes = new Set(guarda.get('pool.raizes') ?? []);
    this.bytesDaLista = new Map(); // raiz → a lista como foi publicada
  }

  async iniciar() {
    if (!this.taxaTexto && !POOL_LIGADA()) throw new Error('A pool ainda não está disponível nesta versão');
    const { lista } = this.taxaTexto ? await carregarListaTaxa(this.taxaTexto, this.taxaImpressao) : await carregarListasTaxa(TAXA_PARTES());
    this.ctx = criarContexto({ chain: this.chain, listaTaxa: lista, raizesTaxa: TAXA_RAIZES, alturaRegra2: this.alturaRegra2, alturaRegra3: this.alturaRegra3 });
    this.cadeia = new CadeiaDePartes({ limite: (1n << 256n) - 1n, contexto: this.ctx });
    this.relay = new PoolRelay({ cadeia: this.cadeia, sk: this.sk, tag: this.chain.net.id, relays: this.relays, guarda: this.guarda, aoMudar: () => this.aoMudar() });
    this.relay.start();
    try { await this._garantirLista(); }
    catch (error) {
      if (error.message !== PAUSA_ENDERECOS) { this.parar(); throw error; }
    }
    return this;
  }

  parar() { this.relay?.stop(); }

  /** Lista de endereços desta carteira na pool: carrega a guardada ou gera uma nova (e publica). */
  _garantirLista() {
    this.trocaLista ??= this._atualizarLista().finally(() => { this.trocaLista = null; });
    return this.trocaLista;
  }

  async _atualizarLista() {
    if (!this.listaBytes) {
      const salva = this.guarda.get('pool.lista');
      if (salva) await this._adotarLista(fromHex(salva), false);
    }
    const par = this._parDeRaizes();
    if (par) {
      if (this._precisaDeLista()) await this._adotarLista(encodeListaRaizes(...par), true);
      return;
    }
    if (this.usandoRaizes) { // acabaram, ou uma reorganização desfez a ativação: volta para a lista guardada
      this.listaBytes = this.raizHex = this.raiz = null;
      const salva = this.guarda.get('pool.lista');
      if (salva) await this._adotarLista(fromHex(salva), false);
    }
    if (precisaTrocar(this.livres(), this.reservaCauda())) {
      const minimo = this.reservaCauda() + 1;
      const enderecos = await this.novosEnderecos(TAMANHO_LISTA, minimo);
      if (enderecos.length < minimo || enderecos.length > TAMANHO_LISTA) throw enderecosInsuficientes();
      await this._adotarLista(encodeLista(enderecos), true);
    }
    if (precisaTrocar(this.livres(), this.reservaCauda())) throw enderecosInsuficientes();
  }

  async _adotarLista(bytes, nova) {
    const r = await this.cadeia.adicionarLista(bytes);
    if (r.status === 'inválida') {
      if (nova) throw new Error(r.motivo);
      return;
    }
    const enderecos = this.cadeia.listas.get(r.raiz);
    if (nova && precisaTrocar(this._livres(enderecos), this.reservaCauda())) throw enderecosInsuficientes();
    if (!this.raizes.has(r.raiz)) {
      this.raizes.add(r.raiz);
      this.guarda.set('pool.raizes', [...this.raizes]);
    }
    // a lista de raízes não é guardada: sai da cadeia a cada início, e a versão antiga do programa não saberia lê-la
    if (nova && !enderecos[0].raiz) this.guarda.set('pool.lista', toHex(bytes));
    this.listaBytes = bytes;
    this.bytesDaLista.set(r.raiz, bytes);
    this.raizHex = r.raiz;
    this.raiz = fromHex(r.raiz);
    await this.relay.publicarLista(bytes);
  }

  /** [principal, reserva] da vez, ou null: proposta inativa, carteira sem raízes, ou raízes perto do fim. */
  _parDeRaizes() {
    const minhas = this.raizesDaCarteira();
    if (!minhas.length || this.chain.estadoRaiz().estado !== 'ativa') return null;
    const par = escolherRaizes(minhas, (r) => this.chavesGastas(r))?.map((r) => ({ ...r, raiz: true }));
    return par && !precisaTrocar(this._livres(par), this.reservaCauda()) ? par : null;
  }
  get usandoRaizes() { return !!this._listaAtual()?.[0].raiz; }
  _listaAtual() { return this.cadeia.listas.get(this.raizHex) ?? null; }
  chavesGastas(r) { return this.ctx.indice.usosAte(`${r.tipo}:${toHex(r.addr)}`, this.chain.height); }
  enderecosAtuais() { return this._listaAtual() ?? []; }
  /** Últimos recebimentos de uma raiz na fila da coinbase: [número da chave, altura]. */
  recebimentos(r, ultimos = 100) {
    const n = this.chavesGastas(r), alturas = this.ctx.indice.usos.get(`${r.tipo}:${toHex(r.addr)}`) ?? [];
    return alturas.slice(-ultimos).map((altura, i, l) => [n - l.length + i, altura]);
  }
  /** A lista em uso ainda serve? Se não, _garantirLista() troca. */
  _precisaDeLista() {
    const par = this._parDeRaizes(), atual = this._listaAtual();
    if (par) return !this.usandoRaizes || par.some((r, i) => toHex(r.addr) !== toHex(atual[i].addr));
    return this.usandoRaizes || precisaTrocar(this.livres(), this.reservaCauda());
  }

  /** Endereços que a lista em uso precisa guardar para pagar as partes dela que ainda estão na janela. */
  reservaCauda() {
    return reservaDaRede(this.chain);
  }

  pagamentos() {
    const { indice } = this.ctx;
    // A validação de partes também atualiza o índice. Confira a ponta do
    // próprio índice, inclusive quando a rede volta a um bloco já visto.
    if (indice.hexEm.at(-1) !== this.chain.tipHex) indice.atualizar();
    return indice.primeira;
  }

  _livres(lista) {
    if (lista[0]?.raiz) return lista.reduce((s, r) => s + inicioFilaCoinbase(r.tipo) - this.chavesGastas(r), 0);
    const pagos = this.pagamentos();
    return lista.filter(({ tipo, addr }) => !pagos.has(chaveEnd(tipo, addr))).length;
  }

  /** Quantos endereços da lista ainda não receberam nada. */
  livres(bytes = this.listaBytes) {
    return bytes ? this._livres(bytes === this.listaBytes ? this.cadeia.listas.get(this.raizHex) : decodeLista(bytes, { raiz: !!this.ctx.comRaiz })) : 0;
  }

  _enderecosSeguros(meta, reserva = this.reservaCauda()) {
    if (toHex(meta.raiz) !== this.raizHex || precisaTrocar(this.livres(), reserva)) return false;
    if (this.raizes.size <= 1) return true;
    const ant = this.cadeia.partes.get(toHex(meta.anterior));
    const tiosEntradas = meta.tios.map(h => this.cadeia.partes.get(toHex(h))).filter(Boolean);
    const janela = this.cadeia.janelaPara(ant, { meta, tiosEntradas });
    const antigas = new Set(janela.map(p => p.raiz).filter(r => r !== this.raizHex && this.raizes.has(r)));
    return [...antigas].every(r => this._livres(this.cadeia.listas.get(r) ?? []) > 0);
  }

  get pronta() { return !!this.relay?.pronto; }

  /** Viu partes, mas ainda não tem os ancestrais que a dificuldade e a divisão usam. O relay pode terminar de mandar antes de o aparelho conseguir conferir tudo. */
  get historicoIncompleto() {
    const c = this.cadeia; if (!c?.ponta) return (this.relay?.historicoVisto ?? 0) > 0;
    const precisa = Math.min(c.ponta.altura + 1, c.zona); return c.ancestrais(c.ponta, precisa).length < precisa;
  }

  /** Blocos da cadeia principal achados pela pool (coinbase com o selo BKP1). */
  get blocosPool() {
    let n = 0;
    for (let h = Math.max(1, this.chain.height - 5000); h <= this.chain.height; h++) {
      if (blocoDaPool(this.chain.entryAt(h))) n++;
    }
    return n;
  }

  /** Monta o bloco candidato da pool para minerar agora. */
  async candidato() {
    // nunca minerar antes de ter a cadeia de partes: sem ela, a parte nova abriria uma cadeia paralela
    if (!this.pronta) throw new Error('A pool ainda está sincronizando. Tente de novo em instantes.');
    if (this.historicoIncompleto) throw new Error(HISTORICO_INCOMPLETO);
    if (this.trocaLista || this._precisaDeLista()) await this._garantirLista();
    const cand = await montarCandidato({ chain: this.chain, cadeia: this.cadeia, raiz: this.raiz });
    if (!this._enderecosSeguros(cand.meta)) throw enderecosInsuficientes();
    return cand;
  }

  /**
   * Um worker achou um cabeçalho que atinge o alvo da parte. Valida, publica e, se também atingir o alvo
   * da rede, entrega o bloco à cadeia (que publica sozinha pelos relays da rede).
   * @returns {{parte:boolean, bloco:boolean, motivo?:string}}
   */
  async entregar(cand, cabecalho, hashPow) {
    const pausada = (bloco = false) => ({ parte: false, bloco, motivo: PAUSA_ENDERECOS });
    if (!this._enderecosSeguros(cand.meta)) return pausada();
    const reserva = this.reservaCauda();
    const nonce = cabecalho.slice(73, 81);
    const ehBloco = hashMeetsTarget(hashPow, cand.alvoRede);
    const { parte, bloco } = cand.finalizar(nonce, ehBloco);
    // Bloco da rede primeiro, sempre: ele vale para a rede mesmo que a parte seja recusada pela pool
    // (achado A3 da auditoria). A cadeia publica o bloco sozinha pelos relays da rede.
    let blocoOk = false, blocoHex;
    if (bloco) {
      try {
        const rb = await this.chain.addBlock(bloco);
        blocoOk = String(rb.status).startsWith('aceito');
        blocoHex = rb.hex;
      } catch { /* segue para a parte */ }
      if (blocoOk) {
        this.blocosAchados++;
        const lista = this.bytesDaLista.get(toHex(cand.meta.raiz));
        if (lista) await this.relay.publicarProva?.(encodeProva(cand.meta, lista), blocoHex, this.chain.entries.get(blocoHex).height).catch(() => { /* a mineração não para por isto */ });
      }
    }
    // Se este achado acabou de pagar o último endereço de uma cauda, a parte que o
    // pagou foi segura. As próximas já serão verificadas contra a nova ponta.
    const segura = () => blocoOk && blocoHex === this.chain.tipHex
      ? this.raizHex === toHex(cand.meta.raiz) && this.livres() >= reserva
      : this._enderecosSeguros(cand.meta);
    const r = await this.cadeia.adicionar(parte, {
      publicarLocal: async hex => segura() && await this.relay.publicarParte(parte, hex, cand.meta.altura, segura) !== false,
    });
    this.aoMudar();
    if (r.status === 'pausada') return pausada(blocoOk);
    if (r.status !== 'aceita') return { parte: false, bloco: blocoOk, motivo: r.motivo || r.status };
    this.minhas++;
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
