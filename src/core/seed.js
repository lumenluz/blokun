// Blokun — frase-semente.
//
// Em vez de uma lista de 2048 palavras (que teria de ser embutida e é em inglês),
// usamos PROQUINTS: cada 16 bits viram uma "palavra" pronunciável de 5 letras
// (consoante-vogal-consoante-vogal-consoante). É um padrão público e auditável:
// https://arxiv.org/html/0901.4016
//
// Semente = 128 bits aleatórios = 8 palavras + 1 palavra de checksum (16 bits do SHA-256).
// A chave-mestra é derivada com PBKDF2-SHA256 (nativo da Web Crypto) com 210.000 iterações.

import { randomBytes, textEncoder, bytesEqual } from './bytes.js';
import { sha256 } from './hash.js';

const CONS = 'bdfghjklmnprstvz';
const VOWS = 'aiou';
const PBKDF2_ITERATIONS = 210000;

function wordFromU16(n) {
  return CONS[(n >> 12) & 15] + VOWS[(n >> 10) & 3] + CONS[(n >> 6) & 15] + VOWS[(n >> 4) & 3] + CONS[n & 15];
}

function u16FromWord(w) {
  if (w.length !== 5) throw new Error(`Palavra inválida: "${w}"`);
  const idx = [CONS.indexOf(w[0]), VOWS.indexOf(w[1]), CONS.indexOf(w[2]), VOWS.indexOf(w[3]), CONS.indexOf(w[4])];
  if (idx.some((i) => i < 0)) throw new Error(`Palavra inválida: "${w}"`);
  return (idx[0] << 12) | (idx[1] << 10) | (idx[2] << 6) | (idx[3] << 4) | idx[4];
}

export function generateSeed() {
  return randomBytes(16);
}

export async function seedToPhrase(seed) {
  if (seed.length !== 16) throw new Error('Semente deve ter 16 bytes');
  const words = [];
  for (let i = 0; i < 16; i += 2) words.push(wordFromU16((seed[i] << 8) | seed[i + 1]));
  const check = await sha256(seed);
  words.push(wordFromU16((check[0] << 8) | check[1]));
  return words.join(' ');
}

export async function phraseToSeed(phrase) {
  const words = phrase.trim().toLowerCase().split(/[\s-]+/).filter(Boolean);
  if (words.length !== 9) throw new Error('A frase deve ter 9 palavras');
  const seed = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const n = u16FromWord(words[i]);
    seed[i * 2] = n >> 8; seed[i * 2 + 1] = n & 255;
  }
  const check = await sha256(seed);
  const expected = Uint8Array.of(check[0], check[1]);
  const n = u16FromWord(words[8]);
  if (!bytesEqual(expected, Uint8Array.of(n >> 8, n & 255))) {
    throw new Error('Checksum da frase não confere — verifique as palavras');
  }
  return seed;
}

/** Deriva a chave-mestra (32 bytes) da semente com PBKDF2 nativo. */
export async function deriveMaster(seed) {
  const key = await crypto.subtle.importKey('raw', seed, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: textEncoder.encode('blokun/seed/v1'), iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return new Uint8Array(bits);
}
