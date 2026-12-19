// Testes da ligação da pool com a rede real (Parte 4). Rodar com o mesmo ambiente do npm test.
// Usa a Chain de verdade (rede de teste, PoW SHA-256 fácil) e mineradores da pool achando partes e blocos.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Chain, memoryChainStore } from '../src/core/chain.js';
import { KeyWallet, memoryKeyStore } from '../src/core/keys.js';
import { NETWORKS, blockReward } from '../src/core/params.js';
import { encodeBlock, hashMeetsTarget, decodeBlock, powHash } from '../src/core/block.js';
import { toHex } from '../src/core/bytes.js';
import { addressToText } from '../src/core/address.js';
import { CadeiaDePartes } from '../src/pool/cadeia-partes.js';
import { listaDe } from './pool-listas.mjs';
import { criarContexto, montarCandidato, carregarListaTaxa, carregarListasTaxa, impressaoLista, IndicePagos, chaveEnd } from '../src/pool/rede.js';

const NET = { ...NETWORKS.teste, powLimitBits: 8, coinbaseMaturity: 3 };
const h32 = (s) => new Uint8Array(createHash('sha256').update(String(s)).digest());
let ok = 0;
const t = async (nome, fn) => { await fn(); ok++; console.log('✓', nome); };

async function ambiente(nTaxa = 6) {
  const dev = { now: NET.genesisTime + 60 };
  dev.chain = await new Chain(memoryChainStore(), { net: NET, clock: () => dev.now }).init();
  dev.wallet = new KeyWallet(memoryKeyStore());
  await dev.wallet.createNew();
  dev.lista = Array.from({ length: nTaxa }, (_, i) => ({ tipo: 1, addr: h32('taxa' + i) }));
  dev.ctx = criarContexto({ chain: dev.chain, listaTaxa: dev.lista });
  dev.cadeia = new CadeiaDePartes({ limite: 1n << 254n, contexto: dev.ctx });
  return dev;
}

/** Bloco comum (solo), para a rede andar. */
async function minerarSolo(dev, n = 1) {
  for (let k = 0; k < n; k++) {
    dev.now += 60;
    const tpl = await dev.chain.template(await dev.wallet.minerAddress(), 'solo');
    const hb = tpl.headerBytes.slice();
    for (let nonce = 0; ; nonce++) {
      hb[77] = nonce >>> 24; hb[78] = (nonce >>> 16) & 255; hb[79] = (nonce >>> 8) & 255; hb[80] = nonce & 255;
      if (hashMeetsTarget(await powHash(hb, NET), tpl.target)) {
        assert.equal((await dev.chain.addBlock(encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs))).status, 'aceito');
        break;
      }
    }
  }
}

/** Mineradores da pool: cada um publica uma lista de 20 endereços (v0.3). */
function mineiro(nome) { return { nome, lista: listaDe(Array.from({ length: 20 }, (_, i) => ({ tipo: 1, addr: h32(nome + i) }))) }; }
async function raizDe(dev, m) { await dev.cadeia.adicionarLista(m.lista.bytes); return m.lista.raiz; }
/** Lista de um endereço só, publicada na cadeia. */
async function raizUnica(dev, addr) { const l = listaDe([{ tipo: 1, addr }]); await dev.cadeia.adicionarLista(l.bytes); return l.raiz; }

/** Minera pela pool até achar `blocos` blocos da rede. Devolve estatísticas. */
async function minerarPool(dev, mineiros, blocos) {
  const achados = [];
  let partes = 0, vez = 0;
  while (achados.length < blocos) {
    dev.now += 3;
    const m = mineiros[vez++ % mineiros.length];
    const c = await montarCandidato({ chain: dev.chain, cadeia: dev.cadeia, raiz: await raizDe(dev, m), tempo: dev.now });
    const hb = c.cabecalho.slice();
    for (let nonce = 0; ; nonce++) {
      hb[77] = nonce >>> 24; hb[78] = (nonce >>> 16) & 255; hb[79] = (nonce >>> 8) & 255; hb[80] = nonce & 255;
      const h = await powHash(hb, NET);
      if (!hashMeetsTarget(h, c.alvoParte)) continue;
      const ehBloco = hashMeetsTarget(h, c.alvoRede);
      const { parte, bloco } = c.finalizar(hb.slice(73, 81), ehBloco);
      const r = await dev.cadeia.adicionar(parte);
      assert.equal(r.status, 'aceita', r.motivo);
      partes++;
      if (ehBloco) {
        const rb = await dev.chain.addBlock(bloco);
        assert.equal(rb.status, 'aceito', rb.reason);
        achados.push(decodeBlock(bloco));
      }
      break;
    }
  }
  return { achados, partes };
}

await t('Pool acha blocos de verdade, aceitos pela rede', async () => {
  const dev = await ambiente();
  await minerarSolo(dev, 3);
  const { achados, partes } = await minerarPool(dev, [mineiro('A'), mineiro('B'), mineiro('C')], 3);
  assert.equal(achados.length, 3);
  assert.ok(partes >= 3);
  for (const b of achados) {
    const cb = b.txs[0].tx;
    const total = cb.outputs.reduce((s, o) => s + BigInt(o.value), 0n);
    assert.equal(total, BigInt(blockReward(cb.coinbase.height, NET)));        // nada criado
    assert.equal(BigInt(cb.outputs[0].value), (total * 2n) / 100n);            // taxa de 2%
    assert.equal(Buffer.from(cb.coinbase.extra.slice(0, 4)).toString(), 'BKP1');
  }
});

await t('Cada bloco da pool paga a taxa no próximo endereço livre da lista', async () => {
  const dev = await ambiente();
  await minerarSolo(dev, 2);
  const { achados } = await minerarPool(dev, [mineiro('A'), mineiro('B')], 4);
  achados.forEach((b, i) => assert.equal(toHex(b.txs[0].tx.outputs[0].addr), toHex(dev.lista[i].addr), `bloco ${i}`));
  assert.equal(dev.ctx.taxaLivres(), dev.lista.length - 4);
});

await t('Lista da taxa esgotada: a pool para de montar candidatos (não paga errado)', async () => {
  const dev = await ambiente(1);
  await minerarSolo(dev, 1);
  await minerarPool(dev, [mineiro('A')], 1);
  await assert.rejects(montarCandidato({ chain: dev.chain, cadeia: dev.cadeia, raiz: await raizUnica(dev, h32('novo')), tempo: dev.now + 5 }), /esgotada/);
});

await t('Continuação da lista: versão antiga e nova escolhem o mesmo endereço até a original acabar; depois só a nova segue', async () => {
  // Original com 3 endereços, continuação com 3. A sessão nova usa as duas; a antiga só a original.
  const dev = await ambiente(6);
  const original = dev.lista.slice(0, 3), continuacao = dev.lista.slice(3);
  const antigo = criarContexto({ chain: dev.chain, listaTaxa: original });
  await minerarSolo(dev, 2);
  const { achados } = await minerarPool(dev, [mineiro('A'), mineiro('B')], 5);
  achados.forEach((b, i) => {
    const pago = toHex(b.txs[0].tx.outputs[0].addr);
    assert.equal(pago, toHex(dev.lista[i].addr), `bloco ${i}: ordem da lista inteira`);
    if (i < 3) assert.equal(toHex(antigo.enderecoTaxa(b.header).addr), pago, `bloco ${i}: a versão antiga escolhe o mesmo endereço`);
    else assert.throws(() => antigo.enderecoTaxa(b.header), /esgotada/, `bloco ${i}: a versão antiga para, não paga errado`);
  });
  assert.equal(toHex(achados[3].txs[0].tx.outputs[0].addr), toHex(continuacao[0].addr), 'o 4º bloco paga o 1º endereço da continuação');
  assert.equal(dev.ctx.taxaLivres(), 1);
});

await t('Partes da lista: cada uma confere a própria impressão e nenhum endereço se repete entre elas', async () => {
  const addrs = await Promise.all([0, 1, 2, 3].map((i) => addressToText(h32('parte' + i))));
  const a = addrs.slice(0, 2).join('\n'), b = addrs.slice(2).join('\n');
  const ia = (await impressaoLista(a)).impressao, ib = (await impressaoLista(b)).impressao;
  const { lista, impressoes } = await carregarListasTaxa([[a, ia], [b, ib]]);
  assert.equal(lista.length, 4);
  assert.deepEqual(impressoes, [ia, ib]);
  await assert.rejects(carregarListasTaxa([[a, ia], [b, ia]]), /impressão/);
  const repetida = [addrs[1], addrs[3]].join('\n');
  await assert.rejects(carregarListasTaxa([[a, ia], [repetida, (await impressaoLista(repetida)).impressao]]), /repetido/);
});

await t('A lista oficial carrega inteira, com as impressões publicadas', async () => {
  const { TAXA_PARTES } = await import('../src/pool/taxa.js');
  const { lista, impressoes } = await carregarListasTaxa(TAXA_PARTES());
  assert.ok(lista.length >= 100);
  assert.equal(impressoes.length, TAXA_PARTES().length);
});

await t('NENHUM endereço recebe duas vezes: cada bloco paga a lista no próximo endereço livre', async () => {
  const dev = await ambiente(20);
  await minerarSolo(dev, 1);
  const { achados } = await minerarPool(dev, [mineiro('A'), mineiro('B'), mineiro('C')], 8);
  const vistos = new Map();
  achados.forEach((b, i) => {
    for (const o of b.txs[0].tx.outputs) {
      const k = chaveEnd(o.type, o.addr);
      assert.ok(!vistos.has(k), `endereço pago de novo no bloco ${i} (já pago no ${vistos.get(k)})`);
      vistos.set(k, i);
    }
  });
  // e os mineradores que já estavam na janela continuaram recebendo, cada vez num endereço novo
  const pagosA = [...vistos.keys()].filter((k) => mineiro('A').lista && Array.from({ length: 20 }, (_, i) => chaveEnd(1, h32('A' + i))).includes(k));
  assert.ok(pagosA.length >= 4, `A recebeu em ${pagosA.length} endereços diferentes`);
});

await t('Lista sem endereço livre: o minerador não consegue mais minerar com ela', async () => {
  const dev = await ambiente();
  await minerarSolo(dev, 1);
  const { achados } = await minerarPool(dev, [mineiro('único')], 1);
  const pago = achados[0].txs[0].tx.outputs[1];
  assert.equal(dev.ctx.jaPago(chaveEnd(pago.type, pago.addr), { prev: dev.chain.tip.hash }), true);
  await assert.rejects(montarCandidato({ chain: dev.chain, cadeia: dev.cadeia, raiz: await raizUnica(dev, pago.addr), tempo: dev.now + 5 }), /sem endereço livre/);
});

await t('Lista de minerador com endereço da taxa é recusada', async () => {
  const dev = await ambiente();
  const l = listaDe([{ tipo: 1, addr: h32('meu') }, dev.lista[3]]);
  const r = await dev.cadeia.adicionarLista(l.bytes);
  assert.equal(r.status, 'inválida'); assert.match(r.motivo, /taxa/);
  await minerarSolo(dev, 1);
  await assert.rejects(montarCandidato({ chain: dev.chain, cadeia: dev.cadeia, raiz: l.raiz, tempo: dev.now + 5 }), /sem endereço livre/);
});

await t('Parte feita mais de 2 h depois do bloco da rede que ela aponta é recusada', async () => {
  const dev = await ambiente();
  await minerarSolo(dev, 2);
  const c = await montarCandidato({ chain: dev.chain, cadeia: dev.cadeia, raiz: await raizUnica(dev, h32('lento')), tempo: dev.chain.tip.header.time + 7300 });
  const hb = c.cabecalho.slice();
  for (let nonce = 0; ; nonce++) { hb[80] = nonce & 255; hb[79] = nonce >> 8; if (hashMeetsTarget(await powHash(hb, NET), c.alvoParte)) break; }
  const r = await dev.cadeia.adicionar(c.finalizar(hb.slice(73, 81)).parte);
  assert.match(r.motivo, /velho demais/);
});

await t('Horário adiantado: quem confere ao vivo e quem confere depois que a rede andou decidem igual (auditoria C4)', async () => {
  const dev = await ambiente();
  await minerarSolo(dev, 2);
  const c = await montarCandidato({ chain: dev.chain, cadeia: dev.cadeia, raiz: await raizUnica(dev, h32('adiantado')), tempo: dev.now + 7000 });
  const hb = c.cabecalho.slice();
  for (let nonce = 0; ; nonce++) { hb[80] = nonce & 255; hb[79] = nonce >> 8; const h = await powHash(hb, NET); if (hashMeetsTarget(h, c.alvoParte) && !hashMeetsTarget(h, c.alvoRede)) break; }
  const parte = c.finalizar(hb.slice(73, 81)).parte;
  const aoVivo = await dev.cadeia.adicionar(parte);
  await minerarSolo(dev, 4); // a rede anda 4 blocos, todos com horário antes do da parte
  const depois = new CadeiaDePartes({ limite: 1n << 254n, contexto: dev.ctx });
  await depois.adicionarLista(listaDe([{ tipo: 1, addr: h32('adiantado') }]).bytes);
  const tarde = await depois.adicionar(parte);
  assert.equal(aoVivo.status, tarde.status, `ao vivo: ${aoVivo.status} ${aoVivo.motivo || ''} · depois: ${tarde.status} ${tarde.motivo || ''}`);
});

await t('Histórico: parte feita quando o bloco dela era a ponta continua valendo depois que a rede andou', async () => {
  const dev = await ambiente();
  await minerarSolo(dev, 2);
  const c = await montarCandidato({ chain: dev.chain, cadeia: dev.cadeia, raiz: await raizUnica(dev, h32('antiga')), tempo: dev.now + 1 });
  await minerarSolo(dev, 6);
  const hb = c.cabecalho.slice();
  for (let nonce = 0; ; nonce++) { hb[80] = nonce & 255; hb[79] = nonce >> 8; if (hashMeetsTarget(await powHash(hb, NET), c.alvoParte)) break; }
  const r = await dev.cadeia.adicionar(c.finalizar(hb.slice(73, 81)).parte);
  assert.equal(r.status, 'aceita', r.motivo);
});

await t('Parte sobre bloco 1 ou 2 atrás ainda vale (internet lenta)', async () => {
  const dev = await ambiente();
  await minerarSolo(dev, 2);
  const c = await montarCandidato({ chain: dev.chain, cadeia: dev.cadeia, raiz: await raizUnica(dev, h32('lento2')), tempo: dev.now + 1 });
  await minerarSolo(dev, 2);
  const hb = c.cabecalho.slice();
  for (let nonce = 0; ; nonce++) { hb[80] = nonce & 255; hb[79] = nonce >> 8; if (hashMeetsTarget(await powHash(hb, NET), c.alvoParte) && !hashMeetsTarget(await powHash(hb, NET), c.alvoRede)) break; }
  const r = await dev.cadeia.adicionar(c.finalizar(hb.slice(73, 81)).parte);
  assert.equal(r.status, 'aceita', r.motivo);
});

await t('Dificuldade da rede falsa no cabeçalho é recusada', async () => {
  const dev = await ambiente();
  await minerarSolo(dev, 2);
  const ctx = dev.ctx;
  const e = dev.chain.tip;
  const r = await ctx.redeConfere({ version: 1, prev: e.hash, bits: dev.chain.nextBits(e) + 1, time: dev.now + 10 }, { coinbase: { height: e.height + 1 } });
  assert.match(r, /dificuldade/);
  const r2 = await ctx.redeConfere({ version: 1, prev: e.hash, bits: dev.chain.nextBits(e), time: dev.now + 10 }, { coinbase: { height: e.height + 5 } });
  assert.match(r2, /altura/);
  const r3 = await ctx.redeConfere({ version: 1, prev: h32('inventado'), bits: 0, time: 0 }, { coinbase: { height: 1 } });
  assert.match(r3, /desconhecido/);
});

await t('Índice de pagos acompanha reorganização da rede', async () => {
  const fake = { best: ['g', 'a1', 'a2'], entries: new Map() };
  const bloco = (hex, addrHex) => fake.entries.set(hex, { txs: [{ tx: { coinbase: { height: 1 }, outputs: [{ type: 1, value: 100_000_000, addr: h32(addrHex) }] } }] });
  bloco('g', 'gen'); bloco('a1', 'X'); bloco('a2', 'Y'); bloco('b1', 'Z'); bloco('b2', 'W'); bloco('b3', 'Y');
  const idx = new IndicePagos(fake);
  const k = (s) => chaveEnd(1, h32(s));
  assert.equal(idx.pagoAte(k('Y'), 2), true);
  assert.equal(idx.pagoAte(k('Y'), 1), false);            // até a altura 1, Y ainda não tinha recebido
  fake.best = ['g', 'b1', 'b2', 'b3'];                      // reorganização
  assert.equal(idx.pagoAte(k('X'), 3), false);              // X sumiu da cadeia principal
  assert.equal(idx.pagoAte(k('Y'), 2), false);
  assert.equal(idx.pagoAte(k('Y'), 3), true);
  assert.equal(idx.pagoAte(k('Z'), 1), true);
});

await t('Queima com 1 kostab não funciona: só conta recompensa de bloco com pelo menos 0,1 BLUN (auditoria C1)', async () => {
  const fake = { best: ['g', 'a1'], entries: new Map() };
  fake.entries.set('g', { txs: [{ tx: { coinbase: { height: 0 }, outputs: [{ type: 1, value: 0, addr: h32('gen') }] } }] });
  fake.entries.set('a1', { txs: [
    { tx: { coinbase: { height: 1 }, outputs: [{ type: 1, value: 50_00000000, addr: h32('minerador') }, { type: 1, value: 1, addr: h32('vítima-cb') }] } },
    { tx: { coinbase: null, inputs: [{}], outputs: [{ type: 1, value: 1, addr: h32('taxa-0') }, { type: 1, value: 20_000_000, addr: h32('vítima-tx') }] } },
  ] });
  const idx = new IndicePagos(fake);
  const k = (s) => chaveEnd(1, h32(s));
  assert.equal(idx.pagoAte(k('minerador'), 1), true);
  assert.equal(idx.pagoAte(k('vítima-cb'), 1), false, '1 kostab numa recompensa não queima');
  assert.equal(idx.pagoAte(k('taxa-0'), 1), false, '1 kostab numa transferência não queima a lista da taxa');
  assert.equal(idx.pagoAte(k('vítima-tx'), 1), false, 'transferência comum não conta, nem com valor alto');
});

await t('Lista da taxa: impressão digital confere, repetido e adulterado são recusados', async () => {
  const addrs = await Promise.all([1, 2, 3].map((i) => addressToText(h32('lista' + i))));
  const texto = addrs.join('\r\n') + '\r\n';
  const { impressao } = await impressaoLista(texto);
  const { lista } = await carregarListaTaxa(texto, impressao);
  assert.equal(lista.length, 3);
  assert.equal(toHex(lista[1].addr), toHex(h32('lista2')));
  await assert.rejects(carregarListaTaxa(addrs.slice(0, 2).join('\n'), impressao), /impressão/);
  await assert.rejects(carregarListaTaxa([addrs[0], addrs[0]].join('\n')), /repetido/);
  const i = addrs[0].length - 5, troca = addrs[0][i] === 'q' ? 'p' : 'q';
  await assert.rejects(carregarListaTaxa(addrs[0].slice(0, i) + troca + addrs[0].slice(i + 1)), /Checksum/);
});

console.log(`\nPool · rede: ${ok} testes passaram.`);
