// Blokun — formato textual de endereços.
// prefixo da rede (tblk1 testes · blk1 oficial) + base32( tipo(1) || endereço(32) || checksum(4) ).
// O checksum cobre prefixo + tipo + endereço: pega erros de digitação e impede usar um endereço de uma rede na outra.
import { base32Encode, base32Decode, concatBytes, bytesEqual } from './bytes.js';
import { taggedHash } from './hash.js';
import { ADDR_BYTES } from './wots.js';
import { NET } from './params.js';
import { ADDR_TYPE_WOTS, KNOWN_ADDR_TYPES } from './tx.js';
import { TIPOS_RAIZ } from './raiz.js';

const enc = new TextEncoder();
const checkOf = async (type, addr) => (await taggedHash('blokun/addrcheck/v2', enc.encode(NET.hrp), Uint8Array.of(type), addr)).slice(0, 4);

export async function addressToText(addr, type = ADDR_TYPE_WOTS) {
  return NET.hrp + base32Encode(concatBytes(Uint8Array.of(type), addr, await checkOf(type, addr)));
}

/** Lê qualquer endereço que este código conhece, inclusive raiz: { tipo, addr }. */
export async function lerEndereco(text) {
  const t = text.trim().toLowerCase();
  if (!t.startsWith(NET.hrp)) throw new Error(`Endereço Blokun deve começar com ${NET.hrp}`);
  const raw = base32Decode(t.slice(NET.hrp.length));
  if (raw.length !== 1 + ADDR_BYTES + 4) throw new Error('Endereço com tamanho inválido');
  const type = raw[0];
  const addr = raw.slice(1, 1 + ADDR_BYTES);
  if (!bytesEqual(await checkOf(type, addr), raw.slice(1 + ADDR_BYTES))) throw new Error('Checksum do endereço não confere');
  if (!KNOWN_ADDR_TYPES.has(type) && !TIPOS_RAIZ.has(type)) throw new Error('Tipo de endereço ainda não suportado por este app');
  return { tipo: type, addr };
}

/** Só endereços comuns: raiz continua recusada aqui até as telas saberem pagar para ela. */
export async function addressFromText(text) {
  const { tipo, addr } = await lerEndereco(text);
  if (!KNOWN_ADDR_TYPES.has(tipo)) throw new Error('Tipo de endereço ainda não suportado por este app');
  return addr;
}

/** Forma curta para exibir na interface. */
export function shortHex(hex, n = 6) {
  return hex.length <= n * 2 ? hex : `${hex.slice(0, n)}…${hex.slice(-n)}`;
}
