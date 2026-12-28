// Transparência · a cadeia inteira em planilha (CSV), para cada um fazer a própria análise.
// Tudo sai dos blocos já conferidos neste aparelho, em unidades exatas. Nenhuma estimativa de quem é o dono.
import { addressToText } from '../core/address.js';
import { toHex } from '../core/bytes.js';
import { workOf } from '../core/block.js';
import { scanBlockSignature } from './scan-mining.js';

const FIM = '\r\n';
/** Kostab → BLUN com 8 casas, sem passar por ponto flutuante. */
const blun = (v) => { const s = String(v).padStart(9, '0'); return `${s.slice(0, -8)}.${s.slice(-8)}`; };
/** A assinatura do bloco é texto livre: sem fórmula na planilha, sem quebrar a linha. */
export function celulaCsv(v) {
  let s = String(v ?? '');
  if (/^\s*[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n\t']/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
const linha = (...v) => v.map((x) => typeof x === 'string' ? celulaCsv(x) : String(x)).join(',') + FIM;

/** Taxas pagas pelas transações de um bloco (entradas − saídas). null se faltar alguma origem. */
export function taxasDoBloco(chain, e) {
  let taxas = 0;
  for (const { tx } of e.txs) {
    if (tx.coinbase) continue;
    for (const i of tx.inputs) {
      const origem = chain.allOutputs.get(toHex(i.prevTxid))?.[i.prevIndex];
      if (!origem) return null;
      taxas += origem.value;
    }
    for (const o of tx.outputs) taxas -= o.value;
  }
  return taxas;
}

/** Uma linha por bloco, da gênese à ponta. */
export function blocosCsv(chain) {
  let s = linha('height', 'hash', 'time_utc', 'interval_s', 'payments', 'coinbase_blun', 'fees_blun', 'difficulty', 'size_bytes', 'miner_tag'), antes = null;
  for (let i = 0; i <= chain.height; i++) {
    const e = chain.entryAt(i), taxas = taxasDoBloco(chain, e), tag = scanBlockSignature(e, true);
    s += linha(i, e.hex, new Date(e.header.time * 1000).toISOString(), antes === null ? '' : e.header.time - antes, e.txs.length - 1,
      blun(e.txs[0].tx.outputs.reduce((t, o) => t + o.value, 0)), taxas === null ? '' : blun(taxas), workOf(e.target), e.bytes.length, tag === '—' ? '' : tag);
    antes = e.header.time;
  }
  return s;
}

/** Uma linha por recompensa paga: quem quiser estudar a distribuição tem todos os endereços e valores. */
export async function recompensasCsv(chain) {
  let s = linha('height', 'txid', 'output', 'address', 'amount_blun');
  const ponta = chain.height, blocos = Array.from({ length: ponta }, (_, i) => chain.entryAt(i + 1));
  for (const e of blocos) {
    const t = e.txs[0];
    const textos = await Promise.all(t.tx.outputs.map((o) => addressToText(o.addr, o.type ?? 1)));
    t.tx.outputs.forEach((o, i) => { s += linha(e.height, t.txidHex, i, textos[i], blun(o.value)); });
  }
  return s;
}
