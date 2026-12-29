// Prova de quem achou cada bloco da pool, guardada para sempre. As partes saem do histórico depois de alguns dias; aqui fica
// só a meta (até 170 bytes) da parte que virou bloco. Quem lê confere sozinho: a coinbase do bloco traz "BKP1" ‖ SHA-256(meta),
// e a meta cita a lista do minerador (kind 4750, que o relay não apaga). Não muda bloco, parte, pagamento nem consenso.
// As partes inteiras não ficam: quem baixa o histórico da pool receberia pedaços soltos, sem a parte anterior.
import { decodeHeader } from '../src/core/block.js';
import { bytesEqual, fromBase64, toBase64, toHex } from '../src/core/bytes.js';
import { sha256 } from '../src/core/hash.js';
import { decodeTx } from '../src/core/tx.js';
import { decodeParte, encodeMeta, EXTRA_BYTES, MARCA, raizPeloRamo } from '../src/pool/parte.js';

const LOTE = 50, ESPERA_MAX = 256, POR_PAGINA = 500;
const tag = (ev, k) => ev.tags.find((t) => Array.isArray(t) && t[0] === k)?.[1];

/** Meta e altura, só se a parte prova as duas: cabeçalho → coinbase → compromisso BKP1 → meta. Senão, null. */
async function lerProva(conteudo, x) {
  try {
    const p = decodeParte(fromBase64(conteudo)), { tx, off } = decodeTx(p.coinbase, 0, { raiz: true }), extra = tx.coinbase?.extra, meta = encodeMeta(p.meta);
    if (off !== p.coinbase.length || !extra || extra.length < EXTRA_BYTES || !bytesEqual(extra.slice(0, MARCA.length), MARCA)) return null;
    if (toHex(await sha256(p.cabecalho)) !== x || !bytesEqual(await sha256(meta), extra.slice(MARCA.length, EXTRA_BYTES))) return null;
    if (!bytesEqual(await raizPeloRamo(await sha256(p.coinbase), p.ramo), decodeHeader(p.cabecalho).merkle)) return null;
    return { h: tx.coinbase.height, meta: toBase64(meta) };
  } catch { return null; }
}

export class Achadores {
  constructor(sql) {
    this.sql = sql;
    this.espera = new Map(); // parte repetida que chegou antes do bloco
    sql.exec('CREATE TABLE IF NOT EXISTS achadores (t TEXT NOT NULL, x TEXT NOT NULL, h INTEGER NOT NULL, meta TEXT NOT NULL, PRIMARY KEY(t, x))');
    sql.exec('CREATE INDEX IF NOT EXISTS achadores_h ON achadores(t, h, x)');
    this.recolhido = sql.exec("SELECT 1 FROM meta WHERE k = 'achadores-v1'").toArray().length > 0;
  }

  tem(t, x) { return this.sql.exec('SELECT 1 FROM achadores WHERE t = ? AND x = ?', t, x).toArray().length > 0; }
  bloco(t, x) { return this.sql.exec('SELECT 1 FROM events WHERE kind = 4747 AND t = ? AND x = ? LIMIT 1', t, x).toArray().length > 0; }
  gravar(t, x, p) { this.sql.exec('INSERT OR IGNORE INTO achadores (t, x, h, meta) VALUES (?, ?, ?, ?)', t, x, p.h, p.meta); }

  /** Chamada para cada bloco ou parte que chega. Um erro aqui nunca recusa o evento: guardar a prova é um extra. */
  async anotar(ev, repetida = false) {
    try {
      if (!this.recolhido) await (this.recolhendo ??= this.recolher());
      const t = tag(ev, 't'), x = tag(ev, 'x');
      if (ev.kind === 4749) {
        const achou = this.bloco(t, x);
        if ((!achou && !repetida) || this.tem(t, x)) return;
        const p = await lerProva(ev.content, x);
        if (!p) return;
        if (achou || this.bloco(t, x)) return this.gravar(t, x, p);
        this.espera.set(t + ':' + x, p);
        if (this.espera.size > ESPERA_MAX) this.espera.delete(this.espera.keys().next().value);
      } else if (ev.kind === 4747 && !this.tem(t, x)) {
        const linha = this.sql.exec('SELECT json FROM events WHERE kind = 4749 AND t = ? AND x = ? LIMIT 1', t, x).toArray()[0], k = t + ':' + x;
        const p = (linha && await lerProva(JSON.parse(linha.json).content, x)) || this.espera.get(k);
        this.espera.delete(k);
        if (p) this.gravar(t, x, p);
      }
    } catch (e) { console.warn('achadores:', e?.message); }
  }

  /** Uma vez, na atualização: as partes de bloco que ainda estão no histórico. */
  async recolher() {
    try {
      for (let ate = 0; ;) {
        const linhas = this.sql.exec(`SELECT p.rowid AS n, p.t, p.x, p.json FROM events p WHERE p.kind = 4749 AND p.rowid > ?
          AND EXISTS (SELECT 1 FROM events b WHERE b.kind = 4747 AND b.t = p.t AND b.x = p.x) ORDER BY p.rowid LIMIT ${LOTE}`, ate).toArray();
        for (const l of linhas) { ate = l.n; const p = await lerProva(JSON.parse(l.json).content, l.x); if (p) this.gravar(l.t, l.x, p); }
        if (linhas.length < LOTE) break;
      }
      this.sql.exec("INSERT OR IGNORE INTO meta (k, v) VALUES ('achadores-v1', '1')");
      this.recolhido = true;
    } finally { this.recolhendo = null; }
  }

  /** Consulta: rede obrigatória; por hash (#x) ou em páginas por altura (#d = última altura lida). */
  ler(f) {
    const t = f['#t']?.[0];
    if (typeof t !== 'string') return [];
    if (Array.isArray(f['#x'])) {
      const xs = f['#x'].filter((x) => typeof x === 'string').slice(0, POR_PAGINA);
      return xs.length ? this.sql.exec(`SELECT t, x, h, meta FROM achadores WHERE t = ? AND x IN (${xs.map(() => '?').join(',')}) ORDER BY h, x`, t, ...xs).toArray() : [];
    }
    const d = f['#d']?.[0], desde = /^\d{1,9}$/.test(d) ? Number(d) : -1;
    const limite = Math.max(1, Math.min(Number.isSafeInteger(f.limit) ? f.limit : POR_PAGINA, POR_PAGINA));
    const linhas = this.sql.exec('SELECT t, x, h, meta FROM achadores WHERE t = ? AND h > ? ORDER BY h, x LIMIT ?', t, desde, limite).toArray();
    // dois blocos na mesma altura (ramo perdido) nunca se separam entre páginas
    if (linhas.length === limite) { const u = linhas.at(-1); linhas.push(...this.sql.exec('SELECT t, x, h, meta FROM achadores WHERE t = ? AND h = ? AND x > ? ORDER BY x', t, u.h, u.x).toArray()); }
    return linhas;
  }
}
