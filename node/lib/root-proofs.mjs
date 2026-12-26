// Proofs of fixed addresses (Root Address proposal), shared by the node and blokun-signer.

import { bytesEqual, fromHex, toHex } from '../../src/core/bytes.js';
import { sha256 } from '../../src/core/hash.js';
import { folhaRaiz, multiprova, nivelDoTipo, noRaiz, raizDoCaminho, sighashRaiz } from '../../src/core/raiz.js';
import { sighash } from '../../src/core/tx.js';
import { wotsAddressFromSig } from '../../src/core/wots.js';

/** Adds to a version 2 transaction the path of each fixed address input, or one shared proof when an address has several. */
export function attachRootProofs(tx, inputs, open) {
  for (const [a, raiz] of open) {
    const mine = inputs.filter((x) => x.addrHex === a);
    if (mine.length > 1) tx.grupos.push({ tipo: mine[0].type, addr: fromHex(a), nos: multiprova(raiz, mine.map((x) => x.chave)) });
    else tx.inputs[mine[0].i].nos = raiz.caminho(mine[0].chave);
  }
}

/** Path of one key, taken from a shared proof. pairs = [{ indice, folha }]. Null if a node is missing. */
async function pathFromShared(pairs, nos, type, key) {
  let level = new Map(pairs.map((p) => [p.indice, p.folha])), pos = 0;
  const path = [];
  for (let l = 0, own = key; l < nivelDoTipo(type); l++, own >>= 1) {
    const next = new Map();
    for (const i of [...level.keys()].sort((a, b) => a - b)) {
      if (next.has(i >> 1)) continue;
      const node = level.get(i), other = level.get(i ^ 1) ?? nos[pos++];
      if (!other) return null;
      if (i >> 1 === own >> 1) path.push(i === own ? other : node);
      next.set(i >> 1, await noRaiz(l, i >> 1, i & 1 ? other : node, i & 1 ? node : other));
    }
    level = next;
  }
  return path;
}

/**
 * The signature a key of a fixed address made for payment p = { txid, indice, gasto }, with its path, read from the
 * signed transaction `tx`: that payment, or an unlock that repeats its signature. Checked against the address: null
 * unless it is a real proof. ownerOf(input) → address of the coin it spends, in hex.
 */
export async function rootProof(tx, p, { type, addrHex, chave }, ownerOf) {
  const addr = fromHex(addrHex), [from, index] = p.gasto.split(':');
  let sig, nos;
  if (tx.version === 3) {
    const v = tx.inputs[0].prova;
    if (toHex(v.txid) !== p.txid || v.indice !== p.indice || tx.inputs[0].chave !== chave) return null;
    ({ sig, nos } = v);
  } else {
    const e = tx.version === 2 ? tx.inputs[p.indice] : null;
    if (e?.chave !== chave) return null;
    sig = e.sigs[0]; nos = e.nos;
    if (!nos) {
      const group = tx.grupos.find((g) => g.tipo === type && toHex(g.addr) === addrHex), id = fromHex(p.txid), pairs = [];
      if (!group) return null;
      for (const [i, x] of tx.inputs.entries()) {
        if (x.chave === undefined || x.nos || (tx.grupos.length > 1 && ownerOf(x) !== addrHex)) continue;
        pairs.push({ indice: x.chave, folha: await folhaRaiz(x.chave, await wotsAddressFromSig(x.sigs[0], await sighashRaiz(id, i, x.prevTxid, x.prevIndex, type, addr, x.chave))) });
      }
      nos = await pathFromShared(pairs, group.nos, type, chave);
      if (!nos) return null;
    }
  }
  const leaf = await folhaRaiz(chave, await wotsAddressFromSig(sig, await sighashRaiz(fromHex(p.txid), p.indice, fromHex(from), Number(index), type, addr, chave))), root = await raizDoCaminho(leaf, chave, nos, type);
  return root && bytesEqual(root, addr) ? { sig, nos } : null;
}

/** The signature a one-time address made at `position` of the payment `body`, read from a signed transaction, or null. */
export async function oneTimeProof(tx, body, position, addrHex) {
  const sigs = tx.version === 5 ? (tx.posicao === position ? tx.sigs : null) : tx.version === 4 ? tx.inputs.find((e) => e.posicao === position)?.sigs : tx.inputs[position]?.sigs;
  return sigs?.length === 1 && toHex(await wotsAddressFromSig(sigs[0], await sighash(await sha256(body), position))) === addrHex ? sigs[0] : null;
}
