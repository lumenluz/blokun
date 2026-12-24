// Pool Blokun — cadeia de partes (docs/POOL.md, "Regras de validade de uma parte" e "Ajuste da cadeia de partes").
// Cada participante roda uma cópia e confere sozinho toda parte recebida. Nada aqui confia em servidor.
//
// O que depende da rede principal entra por um "contexto" (ligado à Chain na integração):
//   powHash(bytes)            → hash de prova de trabalho do cabeçalho (Argon2id na rede real)
//   redeConfere(header, tx)   → null ou motivo (regra 4: prev recente, bits da rede, horário, altura da coinbase)
//   jaPago(chaveHex, header)  → true se o endereço já recebeu saída na cadeia principal até header.prev (regra 7)
//   ehEnderecoTaxa(chaveHex)  → true se o endereço está na lista da taxa (ninguém minera para ele)
//   enderecoTaxa(header)      → { tipo, addr } da taxa da vez (lista publicada)
//   raizLivre(end, header)    → a raiz ainda tem chave na fila da coinbase, e a proposta está ativa, até header.prev
//   comRaiz, sinaliza(altura) → a rede conhece o Endereço Raiz; o bloco dessa altura leva o sinal (regra 3)
//   semDescarte(header)       → true quando o bloco já está na regra 2 da pool (regra.js)
//   agora()                   → relógio em segundos

import { bytesEqual, concatBytes, toHex, textEncoder } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { compactToTarget, targetToCompact, workOf, hashMeetsTarget } from '../core/block.js';
import { decodeParte, conferirEstrutura, decodeLista, MAX_TIOS } from './parte.js';
import { dividir } from './divisao.js';

export const PARAMS_POOL = {
  tempoParte: 30,           // segundos (alvo: 1 parte a cada 30 s na pool inteira)
  lwmaN: 60,                // janela do ajuste
  janela: 720,              // PPLNS: ~6 horas
  facilidadeMax: 1_000_000n,// o alvo da parte nunca passa de 1.000.000 × o alvo da rede
  facilidadeInicial: 10_000n, // primeira parte: 10.000 × mais fácil que um bloco (pool pequena começa em minutos); o ajuste corrige em poucas partes
  profTios: 3,              // um tio pode ter até 3 de altura abaixo
  maxFuturo: 4 * 3600 + 600, // folga maior que a regra fixa (bloco até 2 h no futuro + parte até 2 h depois): nunca decide sozinha
  maxOrfas: 6000,           // partes esperando a anterior ou um tio (comporta histórico ampliado com bifurcações)
};

const ZERO32 = new Uint8Array(32);
const TAG_SORTEIO = textEncoder.encode('blokun/pool/sorteio/v1');
const chaveEnd = (tipo, addr) => tipo.toString(16).padStart(2, '0') + toHex(addr);

/** Semente do sorteio da poeira: fixa antes de minerar e fora do controle de quem minera. */
export async function sementeSorteio(prevRede, anteriorParte) {
  return sha256(concatBytes(TAG_SORTEIO, prevRede, anteriorParte));
}

export class CadeiaDePartes {
  constructor({ limite, contexto, params = {} }) {
    this.p = { ...PARAMS_POOL, ...params };
    this.limite = limite;              // alvo mais fácil permitido (BigInt)
    this.ctx = contexto;
    this.partes = new Map();           // hex → entrada
    this.orfas = new Map();            // hex que falta (anterior ou tio) → [bytes]
    this.nOrfas = 0;
    this.porAltura = new Map();        // altura → [hex] (para achar tios sem varrer tudo)
    this.listas = new Map();           // raiz (hex) → [{tipo, addr}] — listas de endereços dos mineradores
    this.ponta = null;
    this._ultimoRespiro = 0;
  }

  // ---------- consultas ----------

  /** Ancestrais incluindo a própria entrada, do mais antigo para o mais novo. */
  ancestrais(e, n) {
    const out = [];
    while (e && out.length < n) { out.push(e); e = e.anteriorHex ? this.partes.get(e.anteriorHex) : null; }
    return out.reverse();
  }

  /** Alvo exigido para a parte seguinte a `ant` (null = primeira parte), limitado pela rede. */
  proxBits(ant, bitsRede) {
    const T = this.p.tempoParte, N = this.p.lwmaN;
    let prox = compactToTarget(bitsRede) * this.p.facilidadeInicial;
    if (ant && ant.altura >= 1) {
      const n = Math.min(N, ant.altura);
      const w = this.ancestrais(ant, n + 1);
      let pond = 0, soma = 0n;
      for (let i = 1; i <= n; i++) {
        const st = Math.max(1, Math.min(6 * T, w[i].header.time - w[i - 1].header.time));
        pond += st * i;
        soma += w[i].alvo;
      }
      prox = (soma / BigInt(n)) * BigInt(pond) / BigInt((n * (n + 1) / 2) * T);
    }
    const teto = compactToTarget(bitsRede) * this.p.facilidadeMax;
    if (prox > teto) prox = teto;
    if (prox > this.limite) prox = this.limite;
    if (prox < 1n) prox = 1n;
    return targetToCompact(prox);
  }

  medianaTempo(ant) {
    const t = this.ancestrais(ant, 11).map((e) => e.header.time).sort((a, b) => a - b);
    return t[Math.floor(t.length / 2)];
  }

  /** Partes da janela PPLNS para uma parte nova que aponta para `ant`, já com a própria parte e os tios dela. */
  janelaPara(ant, propria) {
    const lista = [propria, ...propria.tiosEntradas];
    let e = ant, n = 1;
    while (e && n < this.p.janela) {
      lista.push(e, ...e.tiosEntradas);
      n++;
      e = e.anteriorHex ? this.partes.get(e.anteriorHex) : null;
    }
    return lista.map((x) => ({ raiz: toHex(x.meta.raiz), peso: x.peso }));
  }

  // ---------- listas de endereços ----------

  /** Recebe a lista de endereços de um minerador. Retorna { status: 'aceita'|'duplicada'|'inválida', raiz, motivo? } */
  async adicionarLista(bytes) {
    let lista;
    try { lista = decodeLista(bytes, { raiz: !!this.ctx.comRaiz }); } catch (e) { return { status: 'inválida', motivo: e.message }; }
    const raiz = toHex(await sha256(bytes));
    if (this.listas.has(raiz)) return { status: 'duplicada', raiz };
    if (lista.some((e) => this.ctx.ehEnderecoTaxa?.(chaveEnd(e.tipo, e.addr)))) return { status: 'inválida', raiz, motivo: 'lista com endereço da taxa' };
    this.listas.set(raiz, lista);
    const espera = this.orfas.get(raiz);
    if (espera) { this.orfas.delete(raiz); this.nOrfas -= espera.length; for (const b of espera) await this.adicionar(b); }
    return { status: 'aceita', raiz };
  }

  /**
   * Para onde vai o pagamento de uma lista neste bloco: o primeiro endereço que ainda não recebeu nada até o bloco
   * anterior. Numa lista de raízes, a principal; se ela estiver cheia, a reserva.
   */
  destino(raizHex, header) {
    const lista = this.listas.get(raizHex);
    if (!lista) return null;
    for (const e of lista) if (e.raiz ? this.ctx.raizLivre(e, header) : !this.ctx.jaPago(chaveEnd(e.tipo, e.addr), header)) return e;
    return null;
  }

  /**
   * Saídas que a coinbase de uma parte precisa ter (regra 6). Usado por quem minera e por quem confere.
   * @param {object} a { anterior: entrada|null, meta, header (prev, bits), total: bigint }
   */
  async coinbaseEsperada({ anterior, meta, header, total }) {
    const peso = workOf(compactToTarget(meta.bits));
    const tiosEntradas = (meta.tios || []).map((h) => this.partes.get(toHex(h)));
    if (tiosEntradas.some((x) => !x)) throw new Error('tio desconhecido');
    const propria = { meta, peso, tiosEntradas };
    // cada lista recebe no seu próximo endereço livre; lista sem endereço livre fica de fora (ver semDono)
    const destinos = new Map();
    const partes = [];
    let semDono = 0n;
    for (const p of this.janelaPara(anterior, propria)) {
      if (!destinos.has(p.raiz)) destinos.set(p.raiz, this.destino(p.raiz, header));
      const d = destinos.get(p.raiz);
      if (d) partes.push({ tipo: d.tipo, addr: d.addr, peso: p.peso });
      else if (!this.listas.get(p.raiz)?.[0].raiz) semDono += p.peso; // com as duas raízes cheias, o peso é dividido entre os outros
    }
    const autor = destinos.get(toHex(meta.raiz));
    if (!autor) throw new Error('lista do autor sem endereço livre');
    return dividir({
      total,
      partes,
      autor,
      semDono,
      taxa: this.ctx.enderecoTaxa(header),
      semente: await sementeSorteio(header.prev, meta.anterior),
      semDescarte: this.ctx.semDescarte?.(header) ?? false,
    });
  }

  // ---------- receber partes ----------

  /** Profundidade da "zona de âncora": partes abaixo disso não entram na janela de quem está na ponta. */
  get zona() { return this.p.janela + this.p.lwmaN + this.p.profTios + 20; }

  /**
   * Retorna { status: 'aceita'|'duplicada'|'órfã'|'inválida', motivo?, hex, novaPonta? }
   * opts.ancora: aceita esta parte como ponto de partida, sem a anterior (ver ancorar()).
   * opts.publicarLocal: para trabalho do próprio aparelho, publica a parte já conferida
   * ou cancela a inclusão local. Partes recebidas dos relays seguem a validação normal.
   */
  async adicionar(bytes, opts = {}) {
    let p, est;
    try {
      p = decodeParte(bytes);
      est = await conferirEstrutura(p, { raiz: !!this.ctx.comRaiz, sinaliza: this.ctx.sinaliza });
    } catch (e) { return { status: 'inválida', motivo: e.message }; }
    const hex = toHex(await sha256(p.cabecalho));
    if (this.partes.has(hex)) return { status: 'duplicada', hex };

    const meta = p.meta, header = est.header;
    const genesis = bytesEqual(meta.anterior, ZERO32);
    const antHex = genesis ? null : toHex(meta.anterior);
    const ant = antHex ? this.partes.get(antHex) : null;
    // Zona de âncora: quem chega depois que a pool já tem muitas horas não baixa a cadeia desde a primeira parte.
    // As partes fundas (abaixo da janela de quem está na ponta) entram só com prova de trabalho, estrutura e
    // encadeamento conferidos; as regras que dependem do passado (alvo, divisão, tios) valem acima da zona.
    const base = opts.ancora ? meta.altura
      : ant && ant.base !== undefined && meta.altura - ant.base < this.zona ? ant.base : undefined;
    const ancorada = base !== undefined;
    // falta a parte anterior, um tio citado ou a lista: espera chegar (não é inválida, só incompleta)
    const falta = !genesis && !ant && !opts.ancora ? antHex
      // tio que falta: espera, exceto logo acima do ponto de partida (lá o tio pode ser anterior à âncora)
      : ((!ancorada || meta.altura - base > this.p.profTios) && meta.tios.map(toHex).find((h) => !this.partes.has(h)))
      || (this.listas.has(toHex(meta.raiz)) ? null : toHex(meta.raiz));
    if (falta) {
      if (opts.publicarLocal) return { status: 'órfã', hex };
      const fila = this.orfas.get(falta) || [];
      // só o limite geral: um limite por fila descartava em silêncio as partes de um minerador forte (auditoria A1)
      if (this.nOrfas < this.p.maxOrfas && !fila.some((x) => x.length === bytes.length && x.every((v, i) => v === bytes[i]))) {
        fila.push(bytes); this.orfas.set(falta, fila); this.nOrfas++;
      }
      return { status: 'órfã', hex };
    }

    if (typeof performance !== 'undefined' && typeof setTimeout === 'function') {
      const agora = performance.now();
      if (!this._ultimoRespiro) this._ultimoRespiro = agora;
      else if (agora - this._ultimoRespiro >= 32) {
        await new Promise((r) => setTimeout(r, 0));
        this._ultimoRespiro = performance.now();
      }
    }
    const motivo = ancorada ? await this._conferirAncorada({ p, est, meta, header, ant }) : await this._conferir({ p, est, meta, header, ant, genesis });
    if (motivo) return { status: 'inválida', motivo, hex };

    const alvo = compactToTarget(meta.bits);
    const peso = workOf(alvo);
    const tiosEntradas = meta.tios.map((h) => this.partes.get(toHex(h))).filter(Boolean);
    const entrada = {
      hex, header, meta, alvo, peso, tiosEntradas, base,
      anteriorHex: antHex,
      altura: meta.altura,
      trabalho: (ant ? ant.trabalho : 0n) + peso + tiosEntradas.reduce((s, x) => s + x.peso, 0n),
      tiosHex: new Set(meta.tios.map(toHex)),
      bytes,
    };
    if (opts.publicarLocal && !await opts.publicarLocal(hex)) return { status: 'pausada', hex };
    // enquanto esta era conferida, a mesma parte pode ter entrado por outro relay (ou de volta, se é deste aparelho)
    if (this.partes.has(hex)) return { status: opts.publicarLocal ? 'aceita' : 'duplicada', hex };
    this.partes.set(hex, entrada);
    const naAltura = this.porAltura.get(entrada.altura) || [];
    naAltura.push(hex); this.porAltura.set(entrada.altura, naAltura);
    let novaPonta = false;
    // ramo de mais trabalho; empate: menor hash (regra fixa, igual para todos, independe da ordem de chegada)
    if (!this.ponta || entrada.trabalho > this.ponta.trabalho || (entrada.trabalho === this.ponta.trabalho && entrada.hex < this.ponta.hex)) {
      this.ponta = entrada; novaPonta = true;
    }

    const espera = this.orfas.get(hex);
    if (espera) { this.orfas.delete(hex); this.nOrfas -= espera.length; for (const b of espera) await this.adicionar(b); }
    return { status: 'aceita', hex, novaPonta };
  }

  /** Parte na zona de âncora: prova de trabalho, alvo plausível, encadeamento e coerência com a rede. */
  async _conferirAncorada({ p, est, meta, header, ant }) {
    if (ant && meta.altura !== ant.altura + 1) return 'altura errada na cadeia de partes';
    const alvo = compactToTarget(meta.bits);
    if (alvo > this.limite || alvo > compactToTarget(header.bits) * this.p.facilidadeMax) return 'alvo da parte fácil demais';
    const h = await this.ctx.powHash(p.cabecalho);
    if (!hashMeetsTarget(h, alvo)) return 'prova de trabalho insuficiente';
    if (header.time > this.ctx.agora() + this.p.maxFuturo) return 'horário no futuro';
    const r = await this.ctx.redeConfere(header, est.tx, ant?.header);
    return r || null;
  }

  /**
   * Depois de baixar o histórico: se sobraram partes esperando uma anterior que o relay não tem mais,
   * escolhe a falta com a maior sequência de partes em cima dela e, se essa sequência for mais funda que a
   * zona de âncora, aceita a primeira parte como ponto de partida. Retorna a profundidade encontrada.
   */
  async ancorar() {
    // Escolhe pelo TRABALHO acumulado, não pela quantidade de partes (auditoria C2): uma cadeia falsa de partes
    // facílimas pode ser mais longa, mas nunca tem mais trabalho que a verdadeira.
    const info = new Map(); // bytes → { hex, peso }
    const de = async (b) => {
      if (!info.has(b)) {
        let peso = 0n, hex = '';
        try { const p = decodeParte(b); peso = workOf(compactToTarget(p.meta.bits)); hex = toHex(await sha256(p.cabecalho)); } catch { /* lixo */ }
        info.set(b, { hex, peso });
      }
      return info.get(b);
    };
    const memo = new Map(); // chave que falta → { prof, trabalho } do melhor ramo em cima dela
    const melhorRamo = async (k, nivel = 0) => {
      if (memo.has(k)) return memo.get(k);
      let r = { prof: 0, trabalho: 0n };
      if (nivel < 5000) for (const b of this.orfas.get(k) || []) {
        const { hex, peso } = await de(b);
        if (!hex) continue;
        const f = await melhorRamo(hex, nivel + 1);
        const cand = { prof: f.prof + 1, trabalho: f.trabalho + peso };
        if (cand.trabalho > r.trabalho) r = cand;
      }
      memo.set(k, r);
      return r;
    };
    const candidatos = [];
    for (const k of [...this.orfas.keys()]) {
      if (this.partes.has(k) || this.listas.has(k)) continue;
      const r = await melhorRamo(k);
      if (r.prof >= this.zona) candidatos.push({ k, prof: r.prof, trabalho: r.trabalho });
    }
    if (!candidatos.length) {
      let maior = 0; for (const k of this.orfas.keys()) maior = Math.max(maior, (await melhorRamo(k)).prof);
      return maior;
    }
    // Testa em ordem decrescente de trabalho: se um candidato falso falhar na conferência real de PoW, cai para o próximo.
    candidatos.sort((a, b) => (a.trabalho > b.trabalho ? -1 : a.trabalho < b.trabalho ? 1 : b.prof - a.prof));
    for (const cand of candidatos) {
      const filhos = this.orfas.get(cand.k);
      if (!filhos) continue;
      this.orfas.delete(cand.k); this.nOrfas -= filhos.length;
      let aceitou = false;
      for (const b of filhos) {
        const res = await this.adicionar(b, { ancora: true });
        if (res.status === 'aceita') aceitou = true;
      }
      if (aceitou) return cand.prof;
    }
    return 0;
  }

  async _conferir({ p, est, meta, header, ant, genesis }) {
    // altura e encadeamento
    if (genesis ? meta.altura !== 0 : meta.altura !== ant.altura + 1) return 'altura errada na cadeia de partes';
    // regra 2: alvo exigido
    if (meta.bits !== this.proxBits(ant, header.bits)) return 'alvo da parte diferente do exigido';
    // regra 1: prova de trabalho
    const h = await this.ctx.powHash(p.cabecalho);
    if (!hashMeetsTarget(h, compactToTarget(meta.bits))) return 'prova de trabalho insuficiente';
    // horário
    if (ant && header.time <= this.medianaTempo(ant)) return 'horário anterior à mediana das últimas partes';
    if (header.time > this.ctx.agora() + this.p.maxFuturo) return 'horário no futuro';
    // regra 4: coerência com a rede principal
    const r = await this.ctx.redeConfere(header, est.tx, ant?.header);
    if (r) return r;
    // regra 7: endereço nunca pago
    // regra 7: a lista do autor precisa ter um endereço que nunca recebeu
    if (!this.destino(toHex(meta.raiz), header)) return 'lista do minerador sem endereço livre';
    // regra 8: tios
    const r8 = this._conferirTios(meta, ant);
    if (r8) return r8;
    // regra 6: coinbase determinística (inclui a taxa de 2%)
    const saidas = est.tx.outputs;
    const total = saidas.reduce((s, o) => s + BigInt(o.value), 0n);
    // a recompensa declarada não pode ser menor que a do bloco (senão zera a taxa e queima o prêmio dos outros: achado A2)
    if (this.ctx.recompensa && total < BigInt(this.ctx.recompensa(est.tx.coinbase.height))) return 'coinbase com recompensa menor que a do bloco';
    let esperado;
    try { esperado = (await this.coinbaseEsperada({ anterior: ant, meta, header, total })).saidas; }
    catch (e) { return 'coinbase impossível: ' + e.message; }
    if (esperado.length !== saidas.length) return 'coinbase diferente da divisão da pool';
    for (let i = 0; i < saidas.length; i++) {
      const a = saidas[i], b = esperado[i];
      if (BigInt(a.value) !== b.value || a.type !== b.type || !bytesEqual(a.addr, b.addr)) return 'coinbase diferente da divisão da pool';
    }
    return null;
  }

  _conferirTios(meta, ant) {
    if (meta.tios.length > MAX_TIOS) return 'tios demais';
    const vistos = new Set();
    // partes que não podem ser tio: as da própria linha recente e as já citadas como tio nela
    const linha = new Set(), citados = new Set();
    for (const e of ant ? this.ancestrais(ant, this.p.profTios + 2) : []) {
      linha.add(e.hex);
      for (const t of e.tiosHex) citados.add(t);
    }
    for (const th of meta.tios.map(toHex)) {
      if (vistos.has(th)) return 'tio repetido';
      vistos.add(th);
      const t = this.partes.get(th);
      if (!t) return 'tio desconhecido';
      if (linha.has(th)) return 'tio já está na cadeia';
      if (citados.has(th)) return 'tio já citado antes';
      if (t.altura >= meta.altura || t.altura < meta.altura - this.p.profTios) return 'tio fora da faixa de altura';
      // o tio precisa ser de um ramo irmão: o anterior dele está na nossa linha
      if (t.anteriorHex && !linha.has(t.anteriorHex)) return 'tio de outro ramo';
    }
    return null;
  }
}
