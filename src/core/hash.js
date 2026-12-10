// Blokun — funções de hash sobre a Web Crypto API nativa (SHA-256).
import { textEncoder, concatBytes } from './bytes.js';

/** SHA-256 nativo. Retorna Uint8Array(32). */
export async function sha256(data) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

/** SHA-256 truncado em n bytes. */
export async function sha256Trunc(data, n) {
  return (await sha256(data)).slice(0, n);
}

/** Hash com separação de domínio: SHA-256(tag || partes...). */
export async function taggedHash(tag, ...parts) {
  return sha256(concatBytes(textEncoder.encode(tag), ...parts));
}
