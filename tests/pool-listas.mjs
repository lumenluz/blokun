// Auxiliar dos testes da pool: listas de endereços dos mineradores (v0.3).
import { createHash } from 'node:crypto';
import { encodeLista } from '../src/pool/parte.js';

const LISTAS = new Map(); // raiz hex → bytes (todas as listas já publicadas no teste)

/** Cria (ou reaproveita) a lista com esses endereços e devolve { raiz: Uint8Array, bytes }. */
export function listaDe(enderecos) {
  const bytes = encodeLista(enderecos);
  const raiz = new Uint8Array(createHash('sha256').update(bytes).digest());
  LISTAS.set(Buffer.from(raiz).toString('hex'), bytes);
  return { raiz, bytes };
}

/** Faz a cadeia receber todas as listas publicadas antes de cada parte (como quem acompanha o relay). */
export function comListas(c) {
  const orig = c.adicionar.bind(c);
  c.adicionar = async (b, opts) => { for (const lb of LISTAS.values()) await c.adicionarLista(lb); return orig(b, opts); };
  return c;
}
