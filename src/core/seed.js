// Blokun — frase-semente.
//
// Em vez de uma lista de 2048 palavras (que teria de ser embutida e é em inglês),
// usamos PROQUINTS: cada 16 bits viram uma "palavra" pronunciável de 5 letras
// (consoante-vogal-consoante-vogal-consoante). É um padrão público e auditável:
// https://arxiv.org/html/0901.4016
//
// Semente = 256 bits aleatórios = 16 palavras + 1 palavra de checksum (16 bits do SHA-256) = 17 palavras.
// 256 bits porque um computador quântico (Grover) reduz pela metade a força de uma busca: 128 continua seguro.
// A chave-mestra é derivada com PBKDF2-SHA256 (nativo da Web Crypto) com 210.000 iterações.

import { randomBytes, textEncoder, bytesEqual } from './bytes.js';
import { sha256 } from './hash.js';

const CONS = 'bdfghjklmnprstvz';
const VOWS = 'aiou';
const PBKDF2_ITERATIONS = 210000;
const SEED_BYTES = 32;
/** Quantas palavras tem a frase (semente/2 + 1 de checksum). */
export const WORD_COUNT = SEED_BYTES / 2 + 1;
export const WORD_LETTERS = 5;

/** A palavra é escrevível (5 letras do alfabeto da frase)? */
export function isWord(w) {
  return w.length === 5 && CONS.includes(w[0]) && VOWS.includes(w[1]) && CONS.includes(w[2]) && VOWS.includes(w[3]) && CONS.includes(w[4]);
}

/** Aceita qualquer formato: espaços, vírgulas, hífens, quebras de linha, maiúsculas ou tudo junto. */
export function phraseWords(text) {
  const letters = String(text).toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
  const words = [];
  for (let i = 0; i < letters.length; i += WORD_LETTERS) words.push(letters.slice(i, i + WORD_LETTERS));
  return words;
}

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
  return randomBytes(SEED_BYTES);
}

export async function seedToPhrase(seed) {
  if (seed.length !== SEED_BYTES) throw new Error(`Semente deve ter ${SEED_BYTES} bytes`);
  const words = [];
  for (let i = 0; i < SEED_BYTES; i += 2) words.push(wordFromU16((seed[i] << 8) | seed[i + 1]));
  const check = await sha256(seed);
  words.push(wordFromU16((check[0] << 8) | check[1]));
  return words.join(' ');
}

export async function phraseToSeed(phrase) {
  const words = phraseWords(phrase);
  if (words.length !== WORD_COUNT || words.at(-1).length !== WORD_LETTERS) throw new Error(`A frase deve ter ${WORD_COUNT} palavras de 5 letras`);
  const seed = new Uint8Array(SEED_BYTES);
  for (let i = 0; i < WORD_COUNT - 1; i++) {
    const n = u16FromWord(words[i]);
    seed[i * 2] = n >> 8; seed[i * 2 + 1] = n & 255;
  }
  const check = await sha256(seed);
  const expected = Uint8Array.of(check[0], check[1]);
  const n = u16FromWord(words[WORD_COUNT - 1]);
  if (!bytesEqual(expected, Uint8Array.of(n >> 8, n & 255))) {
    throw new Error('Checksum da frase não confere — verifique as palavras');
  }
  return seed;
}

/** A frase passa no checksum? (sem lançar erro) */
async function phraseOk(words) {
  try { await phraseToSeed(words.join(' ')); return true; } catch { return false; }
}

/**
 * Quando o checksum falha: procura o erro mais comum — UMA letra trocada (que ainda forma palavra válida)
 * ou duas palavras vizinhas invertidas — e devolve as correções que fazem a frase fechar.
 * O checksum tem 16 bits, então cerca de 2% das buscas acham uma correção por acaso: a tela sempre
 * pede para a pessoa conferir no cartão antes de aceitar.
 */
export async function findPhraseFixes(text) {
  const words = phraseWords(text);
  if (words.length !== WORD_COUNT || !words.every(isWord)) return [];
  const fixes = [];
  for (let i = 0; i < WORD_COUNT; i++) {
    for (let k = 0; k < WORD_LETTERS; k++) {
      const pool = k % 2 === 0 ? CONS : VOWS;
      for (const c of pool) {
        if (c === words[i][k]) continue;
        const w = words[i].slice(0, k) + c + words[i].slice(k + 1);
        const trial = words.slice(); trial[i] = w;
        if (await phraseOk(trial)) fixes.push({ kind: 'letra', index: i, from: words[i], to: w });
      }
    }
  }
  for (let i = 0; i + 1 < WORD_COUNT; i++) {
    const trial = words.slice(); [trial[i], trial[i + 1]] = [trial[i + 1], trial[i]];
    if (await phraseOk(trial)) fixes.push({ kind: 'ordem', index: i, from: words[i], to: words[i + 1] });
  }
  return fixes;
}

/** Deriva a chave-mestra (32 bytes) da semente com PBKDF2 nativo. */
export async function deriveMaster(seed) {
  const key = await crypto.subtle.importKey('raw', seed, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: textEncoder.encode('blokun/seed/v2'), iterations: PBKDF2_ITERATIONS },
    key,
    256,
  );
  return new Uint8Array(bits);
}
