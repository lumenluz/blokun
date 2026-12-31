// Prazo curto da ativação do Endereço Raiz: um dia para avisar, um dia de espera, a partir do bloco 3.200.
// O sinal mudou junto com o prazo: quem ficou na versão de 26/12/2026 avisa com o texto antigo e não pode contar,
// porque ela ligaria a regra em outra altura.   node tests/raiz-prazo.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NETWORKS } from '../src/core/params.js';
import { SINAL_RAIZ, criarRaiz, estadoAtivacao, textoDoBloco } from '../src/core/raiz.js';
import { ALTURA_REGRA_3, REGRA_POOL } from '../src/pool/regra.js';
import { extraDaParte } from '../src/pool/parte.js';
import { blocoDaPool } from '../src/pool/enderecos.js';
import { COIN, NET, nova, minerar, saidaRaiz } from './raiz-util.mjs';

let ok = 0; const t = async (nome, fn) => { await fn(); ok++; console.log('  ✓ ' + nome); };
const ANTIGO = '/raiz1/', P = { ...NETWORKS.principal.raiz }, S = 20, curta = { ...NET, raiz: { ...P, inicio: S } }, FIM = S + P.janela - 1;
const anda = async (c, ate, texto) => { while (c.height < ate) { const r = await minerar(c, { texto: texto(c.height + 1) }); assert.equal(r.status, 'aceito', r.reason); } };

await t('rede oficial: começa no 3.200, 130 de 144 blocos, e liga no 3.488 no mínimo', () => {
  assert.deepEqual(P, { inicio: 3200, janela: 144, limiar: 130 }); assert.ok(P.limiar / P.janela >= .9, 'nunca menos de 90%');
  assert.equal(estadoAtivacao(() => SINAL_RAIZ, 3488, P).estado, 'ativa'); assert.equal(estadoAtivacao(() => SINAL_RAIZ, 3487, P).estado, 'travada');
  assert.equal(ALTURA_REGRA_3, P.inicio, 'a pool avisa desde o primeiro bloco da contagem');
});
await t('o sinal da versão publicada em 26/12 não conta, nem no bloco sozinho nem no da pool', async () => {
  assert.notEqual(SINAL_RAIZ, ANTIGO); assert.equal(SINAL_RAIZ.length, ANTIGO.length, 'mesmo tamanho: a leitura do bloco da pool não muda'); assert.ok(textoDoBloco(NETWORKS.principal).includes(SINAL_RAIZ));
  assert.equal(estadoAtivacao(() => ANTIGO, 20_000, P).estado, 'esperando');
  const extra = await extraDaParte({ anterior: new Uint8Array(32), altura: 0, raiz: new Uint8Array(32), bits: 0x207fffff, tios: [] }, true); assert.ok(new TextDecoder('latin1').decode(extra).endsWith(SINAL_RAIZ));
  assert.equal(blocoDaPool({ txs: [{ tx: { coinbase: { extra } } }] }), true);
  const c = await nova(curta); await anda(c, FIM, () => ANTIGO); assert.equal(c.estadoRaiz().estado, 'esperando');
});
await t('quem já tinha a regra 3 é avisado para baixar de novo, e o relay usa o mesmo sinal', () => {
  assert.equal(REGRA_POOL, 4); assert.ok(readFileSync(new URL('../relay/pool-verify.js', import.meta.url), 'utf8').includes(`'${SINAL_RAIZ}'`)); assert.ok(readFileSync(new URL('../relay/dist/worker.js', import.meta.url), 'utf8').includes(`POOL_SINAL_RAIZ = '${SINAL_RAIZ}'`));
});
await t('a cadeia de verdade: 129 avisos esperam a janela seguinte; 130 travam, com antigos e novos misturados', async () => {
  const R = await criarRaiz(new TextEncoder().encode('prazo-curto'.padEnd(32, '.')), 3);
  for (const [avisos, estado] of [[129, 'esperando'], [130, 'travada']]) {
    const c = await nova(curta); await anda(c, S - 1, () => SINAL_RAIZ); await anda(c, FIM, (h) => (h - S < avisos ? SINAL_RAIZ : ANTIGO)); assert.equal(c.estadoRaiz().estado, estado, `${avisos} avisos`);
    if (estado === 'esperando') { await anda(c, FIM + P.janela, () => SINAL_RAIZ); assert.equal(c.estadoRaiz().ativaEm, S + 3 * P.janela, 'a janela seguinte ainda pode travar'); continue; }
    const em = c.estadoRaiz().ativaEm; assert.equal(em, S + 2 * P.janela); await anda(c, em - 2, () => ANTIGO); const cedo = await minerar(c, { cb: [saidaRaiz(R, 50 * COIN)] }); assert.equal(cedo.status, 'inválido', 'nada vale antes da hora'); await anda(c, em - 1, () => ANTIGO);
    assert.equal(c.estadoRaiz().estado, 'ativa'); assert.equal((await minerar(c, { cb: [saidaRaiz(R, 50 * COIN)] })).status, 'aceito');
  }
});
await t('sorteio em escala: o prazo curto não liga com pouca gente atualizada', () => {
  let s = 1; const r = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
  const chance = (parte, n, min, vezes = 20_000) => { let v = 0; for (let i = 0; i < vezes; i++) { let a = 0; for (let k = 0; k < n; k++) if (r() < parte) a++; if (a >= min) v++; } return v / vezes; };
  const linhas = [.7, .8, .85, .9, .93, .95, .98].map((p) => [p, chance(p, P.janela, P.limiar), chance(p, 1008, 907, 3000)]);
  for (const [p, curto, longo] of linhas) console.log(`      ${Math.round(p * 100)}% da força atualizada: liga na primeira janela em ${(curto * 100).toFixed(1)}% das vezes (7 dias: ${(longo * 100).toFixed(1)}%)`);
  assert.ok(linhas[0][1] === 0 && linhas[1][1] < .002, 'com 80% ou menos, quase nunca'); assert.ok(linhas.at(-1)[1] > .99);
});
console.log(`\n${ok} testes do prazo curto passaram`);
