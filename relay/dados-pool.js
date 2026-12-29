// Totais públicos da pool para listas de mineração (formato miningboard-pool-v1). Só leitura e só totais: nenhum endereço
// sai daqui. São as contas da Transparência (src/ui/scan-pool.js e scan-network.js), sobre partes e blocos já conferidos.
import { compactToTarget, workOf } from '../src/core/block.js';
import { fromBase64, readU16be, readU32be, toHex } from '../src/core/bytes.js';
import { NETWORKS, blockReward } from '../src/core/params.js';

const JANELA_FORCA = 1800, UM_DIA = 86_400, BLOCOS_MEDIA = 144, MAX_BLOCOS = 1008, MAX_PARTES = 5000;
const VALIDADE = 60;
const iso = (s) => new Date(s * 1000).toISOString();
const trabalhoDe = (bits) => Number(workOf(compactToTarget(bits)));

/** Trabalho e minerador (raiz da lista de endereços) de uma parte guardada; null se não der para ler. */
function lerParte(json) {
  try {
    const b = fromBase64(JSON.parse(json).content);
    let o = 82; o += 2 + readU16be(b, o); o += 1 + 32 * b[o] + 2;
    if (o + 74 > b.length || b[o] !== 2) return null;
    return { minerador: toHex(b.slice(o + 37, o + 69)), trabalho: trabalhoDe(readU32be(b, o + 69)) };
  } catch { return null; }
}

/** A coinbase do bloco traz a marca BKP1 da pool? */
function blocoDaPool(json) {
  try {
    const b = fromBase64(JSON.parse(json).content), extra = 81 + 2 + 2 + 7; // cabeçalho, nº e tamanho da transação, início da coinbase
    return b[extra - 1] >= 36 && String.fromCharCode(...b.slice(extra, extra + 4)) === 'BKP1';
  } catch { return false; }
}

export class DadosPool {
  constructor(sql, rede, indice, agora = () => Math.floor(Date.now() / 1000)) {
    Object.assign(this, { sql, rede, indice, agora, guardado: null, daPool: new Map() });
  }

  /** Resposta pronta; a mesma por 60 s, para que muitos pedidos custem uma conta só. */
  texto() {
    const agora = this.agora();
    if (!this.guardado || agora - this.guardado.quando >= VALIDADE || agora < this.guardado.quando) {
      this.guardado = { quando: agora, texto: JSON.stringify(this.calcular(agora)) };
    }
    return this.guardado.texto;
  }

  calcular(agora) {
    const mineradores = new Set();
    let trabalho = 0;
    for (const { json } of this.sql.exec('SELECT json FROM events WHERE kind = 4749 AND t = ? AND created_at >= ? ORDER BY created_at DESC LIMIT ?', this.rede, agora - JANELA_FORCA, MAX_PARTES).toArray()) {
      const p = lerParte(json);
      if (p) { mineradores.add(p.minerador); trabalho += p.trabalho; }
    }
    const { blocos24h, total24h, ultimo, network } = this.cadeia(agora), daPool = trabalho / JANELA_FORCA;
    // A média de 144 blocos demora a sentir máquina nova. A rede de agora nunca é menor que a pool, que está dentro dela.
    if (network) network.hashrate = Math.round(Math.max(network.hashrate ?? 0, daPool * (blocos24h ? total24h / blocos24h : 1)));
    return {
      spec: 'miningboard-pool-v1', coin: 'BLUN', algorithm: 'Argon2id', updated_at: iso(agora),
      pool: {
        hashrate: Math.round(daPool), miners: mineradores.size, blocks_24h: blocos24h,
        ...(ultimo && { last_block_at: iso(ultimo) }), fee_percent: 2, payout_scheme: 'PPLNS', min_payout: 0.1,
      },
      ...(network && { network }),
    };
  }

  /** Percorre a cadeia de maior trabalho, do último bloco para trás. */
  cadeia(agora) {
    const ponta = this.indice?.best(this.rede), net = NETWORKS_POR_ID.get(this.rede);
    if (!ponta || !net) return { blocos24h: 0, total24h: 0, ultimo: null, network: null };
    const inicio = this.indice.row(this.rede, ponta.x), vistos = new Map();
    let blocos24h = 0, total24h = 0, ultimo = null, base = null;
    for (let e = inicio, n = 0; e && n < MAX_BLOCOS; e = this.indice.row(this.rede, e.parent), n++) {
      if (n <= BLOCOS_MEDIA) base = e;
      const recente = e.header.time > agora - UM_DIA;
      if (recente) total24h++;
      if (!recente && ultimo && n >= BLOCOS_MEDIA) break;
      if (!recente && ultimo) continue;
      const daPool = this.daPool.get(e.x) ?? blocoDaPool(this.sql.exec('SELECT json FROM events WHERE id = ?', e.eventId).toArray()[0]?.json);
      vistos.set(e.x, daPool);
      if (!daPool) continue;
      ultimo ??= e.header.time;
      if (recente) blocos24h++;
    }
    this.daPool = vistos;
    const tempo = inicio.header.time - base.header.time;
    return {
      blocos24h, total24h, ultimo,
      network: {
        ...(tempo > 0 && { hashrate: Number(inicio.work - base.work) / tempo }), height: inicio.height,
        difficulty: trabalhoDe(inicio.header.bits), block_reward: blockReward(inicio.height + 1, net) / 1e8, block_time: net.blockTime,
      },
    };
  }
}

const NETWORKS_POR_ID = new Map(Object.values(NETWORKS).map((net) => [net.id, net]));
