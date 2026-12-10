// Blokun — formato textual de endereços.
// prefixo da rede (tblk1 testes · blk1 oficial) + base32( endereço(20) || checksum(4) ) — o checksum pega erros de digitação/ditado.
import { base32Encode, base32Decode, concatBytes, bytesEqual } from './bytes.js';
import { taggedHash } from './hash.js';
import { ADDR_BYTES } from './wots.js';
import { NET } from './params.js';

export async function addressToText(addr) {
  const check = (await taggedHash('blokun/addrcheck', addr)).slice(0, 4);
  return NET.hrp + base32Encode(concatBytes(addr, check));
}

export async function addressFromText(text) {
  const t = text.trim().toLowerCase();
  if (!t.startsWith(NET.hrp)) throw new Error(`Endereço Blokun deve começar com ${NET.hrp}`);
  const raw = base32Decode(t.slice(NET.hrp.length));
  if (raw.length !== ADDR_BYTES + 4) throw new Error('Endereço com tamanho inválido');
  const addr = raw.slice(0, ADDR_BYTES);
  const check = (await taggedHash('blokun/addrcheck', addr)).slice(0, 4);
  if (!bytesEqual(check, raw.slice(ADDR_BYTES))) throw new Error('Checksum do endereço não confere');
  return addr;
}

/** Forma curta para exibir na interface. */
export function shortHex(hex, n = 6) {
  return hex.length <= n * 2 ? hex : `${hex.slice(0, n)}…${hex.slice(-n)}`;
}
