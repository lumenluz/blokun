// A lista em uso troca guardando endereços para a cauda da janela PPLNS (sessao.reservaCauda).
import assert from 'node:assert/strict';
import { PoolSessao } from '../src/pool/sessao.js';
import { CadeiaDePartes, PARAMS_POOL } from '../src/pool/cadeia-partes.js';
import { notificarEnderecos, PAUSA_ENDERECOS, RENOVAR_ENDERECOS } from '../src/pool/enderecos.js';
import { chaveEnd } from '../src/pool/rede.js';

const BKP1 = new Uint8Array(36); BKP1.set([66, 75, 80, 49]);
function fakeChain(blocks) { // blocks: [{time, pool}] do mais antigo ao mais novo
  const entries = blocks.map((b, i) => ({ header: { time: b.time }, txs: [{ tx: { coinbase: { extra: b.pool ? BKP1 : new Uint8Array(4) } } }], height: i + 1 }));
  return { height: entries.length, tip: entries.at(-1), entryAt: (h) => entries[h - 1] };
}
const reserva = (chain) => PoolSessao.prototype.reservaCauda.call({ chain });
const janela = PARAMS_POOL.janela * PARAMS_POOL.tempoParte;

// sem blocos da pool: mínimo 10
assert.equal(reserva(fakeChain([{ time: 1000, pool: false }])), 10);
// 40 blocos da pool nas últimas 6 h: 40 × 1,5 + 5 = 65
{
  const now = 10_000_000, bl = [];
  for (let i = 0; i < 60; i++) bl.push({ time: now - janela - 5000 + i, pool: true }); // fora da janela: não contam
  for (let i = 0; i < 40; i++) bl.push({ time: now - janela + 100 + i * 500, pool: true });
  bl.push({ time: now, pool: false });
  assert.equal(reserva(fakeChain(bl)), 65);
}
// pool dominante com blocos rápidos: teto de 90 (a lista tem 100)
{
  const now = 10_000_000, bl = [];
  for (let i = 0; i < 200; i++) bl.push({ time: now - i * 60, pool: true });
  bl.reverse();
  assert.equal(reserva(fakeChain(bl)), 90);
}
// A regra antiga (troca com 10) esgota a lista antes da cauda: com 40 blocos da pool na janela, uma lista que troca
// com 10 livres paga só 10 dos 40 blocos em que ainda tem parte na janela; o resto ia para o endereço sem dono.
assert.ok(65 >= 40, 'a reserva cobre os blocos da pool esperados na janela');

// A hora mais recente antecipa o aumento da reserva mesmo com pouco histórico.
assert.equal(reserva(fakeChain(Array.from({ length: 9 }, (_, i) => ({ time: 10_000 + 400 * i, pool: true })))), 86);

const log = [];
const notificar = notificarEnderecos(texto => log.push(texto));
const pagamentos = n => new Map(Array.from({ length: n }, (_, i) => [`addr${i}`, { altura: 1400 + i, conta: true }]));
notificar({ restantes: 116, reserva: 65, pagos: pagamentos(0), agora: 0 });
notificar({ restantes: 115, reserva: 65, pagos: pagamentos(1), agora: 1000 });
assert.deepEqual(log, ['Recebido no bloco #1400 · restam 115 endereços']);
notificar({ restantes: 114, reserva: 65, pagos: pagamentos(2), agora: 2000 });
notificar({ restantes: 114, reserva: 65, pagos: pagamentos(2), agora: 61_999 });
assert.deepEqual(log.slice(1), ['Recebido no bloco #1401 · restam 114 endereços', '[ ATENÇÃO ] ' + RENOVAR_ENDERECOS]);
notificar({ restantes: 114, reserva: 65, pagos: pagamentos(2), agora: 62_000 });
assert.equal(log.length, 4, 'o aviso repete após um minuto');
notificar({ restantes: 300, reserva: 65, pagos: pagamentos(2), agora: 122_000 });
assert.equal(log.length, 4, 'o novo arquivo encerra o aviso');

// Sessão real e cadeia de partes real, com pagamentos e transporte controlados
// para verificar o limite tanto antes do candidato quanto na entrega de um molde antigo.
{
  const chain = fakeChain(Array.from({ length: 9 }, (_, i) => ({ time: 10_000 + 400 * i, pool: true })));
  chain.tipHex = 'ponta-a';
  const storage = new Map(), pagos = new Map();
  const addr = n => { const a = new Uint8Array(32); a[0] = n; a[1] = 1; return a; };
  let disponiveis = 100, publicados = 0, listas = 0, totalDerivados = 0;
  const sessao = new PoolSessao({
    chain, guarda: storage,
    novosEnderecos: async (max) => Array.from({ length: Math.min(max, disponiveis) }, () => ({ tipo: 1, addr: addr(totalDerivados++) })),
  });
  const indice = { hexEm: [], atualizar() { this.hexEm.push(chain.tipHex); }, primeira: pagos };
  sessao.ctx = { indice };
  sessao.cadeia = new CadeiaDePartes({ contexto: sessao.ctx });
  sessao.relay = { pronto: true, historicoVisto: 0, publicarLista() { listas++; }, publicarParte() { publicados++; } };
  await Promise.all([sessao._garantirLista(), sessao._garantirLista()]);
  assert.equal(listas, 1, 'dois candidatos simultâneos compartilham a emissão');
  indice.hexEm.push('ponta-b');
  sessao.pagamentos();
  assert.equal(indice.hexEm.at(-1), 'ponta-a', 'o índice acompanha também a volta à ponta anterior');
  const molde = { meta: { raiz: sessao.raiz }, finalizar() { assert.fail('não pode finalizar molde inseguro'); } };
  for (let i = 0; i < 14; i++) pagos.set(chaveEnd(1, addr(i)), chain.height);
  assert.equal(sessao.livres(), 86);
  disponiveis = 20;
  await assert.rejects(() => sessao.candidato(), { message: PAUSA_ENDERECOS });
  assert.equal(listas, 1, 'uma lista de apenas 20 não é publicada');
  assert.deepEqual(await sessao.entregar(molde, null, null), { parte: false, bloco: false, motivo: PAUSA_ENDERECOS });
  disponiveis = 0;
  await assert.rejects(() => sessao.candidato(), { message: PAUSA_ENDERECOS });
  assert.equal(publicados, 0, 'arquivo esgotado e molde antigo não enviam partes');

  // Um bloco que chega enquanto a parte está sendo validada também pode
  // reduzir a lista até o limite. O envio ainda precisa ser barrado.
  pagos.delete(chaveEnd(1, addr(13)));
  const emValidacao = {
    ...molde, alvoRede: 0n,
    finalizar: () => ({ parte: new Uint8Array(1), bloco: null }),
  };
  sessao.cadeia.adicionar = async (_, { publicarLocal }) => {
    pagos.set(chaveEnd(1, addr(13)), chain.height);
    return { status: await publicarLocal('parte-local') ? 'aceita' : 'pausada' };
  };
  const resultado = await sessao.entregar(emValidacao, new Uint8Array(81), new Uint8Array(32).fill(255));
  assert.equal(resultado.motivo, PAUSA_ENDERECOS);
  assert.equal(publicados, 0, 'a redução do saldo durante a validação impede o envio');
}
console.log('pool-reserva: ok');
