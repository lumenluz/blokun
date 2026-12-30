// Prova de quem achou um bloco da pool: a meta da parte vencedora e a lista de endereços do minerador.
// O bloco já traz SHA-256(meta), e a meta traz SHA-256(lista): qualquer um confere, e ninguém troca o dono.
// Sem ela, sabe-se que a pool achou o bloco, mas não quem da pool. É o que dá dono à Blokita.
import { bytesEqual, concatBytes, u16be, readU16be } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { decodeLista, decodeMeta, encodeMeta } from './parte.js';

export const KIND_PROVA = 4752;
export const encodeProva = (meta, lista) => { const m = encodeMeta(meta); return concatBytes(u16be(m.length), m, lista); };
/** Dono do bloco ({ tipo, addr }), ou erro. extra: o texto da coinbase do bloco. */
export async function donoPelaProva(bytes, extra) {
  const n = readU16be(bytes, 0), m = bytes.slice(2, 2 + n), lista = bytes.slice(2 + n);
  if (String.fromCharCode(...extra.slice(0, 4)) !== 'BKP1' || !bytesEqual(await sha256(m), extra.slice(4, 36))) throw new Error('a prova não é deste bloco');
  if (!bytesEqual(await sha256(lista), decodeMeta(m).raiz)) throw new Error('a lista não é de quem achou');
  const [d] = decodeLista(lista, { raiz: true }); return { tipo: d.tipo, addr: d.addr };
}
