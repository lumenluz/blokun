// A mesma carteira, com as mesmas operações sorteadas, no código publicado e no novo com a proposta desligada: cada
// pagamento tem de sair com os mesmos bytes, e saldo, histórico e carteira guardada têm de ser iguais. No meio, a carteira
// guardada pela versão publicada é aberta pela nova (atualização) e a da nova pela publicada (volta).
//   BLOKUN_TEST_GENESIS=1796860800 BLOKUN_TEST_POW=sha256 node --no-warnings sim/carteira-igual.mjs <pasta publicada> [histórias=30] [passos=60]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ANTIGA = resolve(process.argv[2]), NOVA = resolve(new URL('..', import.meta.url).pathname), HISTORIAS = +(process.argv[3] ?? 30), PASSOS = +(process.argv[4] ?? 60), COIN = 1e8;
const ler = async (dir) => { const m = {}; for (const f of ['chain', 'params', 'block', 'keys', 'bytes', 'seed']) Object.assign(m, await import(pathToFileURL(`${dir}/src/core/${f}.js`))); return m; };
const V = [await ler(ANTIGA), await ler(NOVA)]; assert.ok(!V[1].NET.raiz, 'a proposta está desligada');
let relogio = 1_796_900_000; Date.now = () => relogio * 1000;
const semente = (n) => { let x = n; return (k) => { x = (x + 0x6D2B79F5) | 0; let y = Math.imul(x ^ (x >>> 15), 1 | x); y = (y + Math.imul(y ^ (y >>> 7), 61 | y)) ^ y; return ((y ^ (y >>> 14)) >>> 0) % k; }; };
const guarda = (m) => m.memoryKeyStore(), tot = { pagamentos: 0, recusas: 0, blocos: 0, trocas: 0, voltas: 0, restauros: 0 };
const extras = new Set();
/** Estado guardado, sem os campos que só a versão nova tem (contados à parte: têm de estar vazios). */
const vazio = (v) => v == null || v === false || v === 0 || (typeof v === 'object' && !Object.keys(v).length);
const limpo = (s, base) => {
  if (Array.isArray(s) && Array.isArray(base)) return s.map((x, i) => limpo(x, base[i]));
  if (!s || !base || Object.getPrototypeOf(s) !== Object.prototype || Object.getPrototypeOf(base) !== Object.prototype) return s;
  const o = {}; for (const [k, v] of Object.entries(s)) if (k === 'used' && base[k] === true && typeof v === 'string') o[k] = true; // ao restaurar, a nova anota qual pagamento usou a chave
    else if (k in base) o[k] = limpo(v, base[k]); else { extras.add(k); assert.ok(vazio(v), `campo novo com conteúdo: ${k} = ${JSON.stringify(v)}`); } return o;
};

for (let n = 0; n < HISTORIAS; n++) {
  if (n) console.log(`  ${n} histórias iguais`, JSON.stringify(tot)); const sorte = semente(n + 1), frase = await V[0].seedToPhrase(new Uint8Array(createHash('sha256').update('historia' + n).digest()).slice(0, 32));
  const net = (m) => ({ ...m.NETWORKS.teste, pow: { algo: 'sha256' }, powLimitBits: 4, genesisTime: relogio - 1_000_000, coinbaseMaturity: 3 });
  const L = await Promise.all(V.map(async (m) => ({ m, c: await new m.Chain(m.memoryChainStore(), { net: net(m), clock: () => relogio }).init(), g: guarda(m) })));
  for (const l of L) { l.w = new l.m.KeyWallet(l.g); await l.w.restore(frase, l.c); }
  const dois = async (f) => { const r = []; for (const l of L) { try { r.push({ v: await f(l) }); } catch (e) { r.push({ erro: e.message }); } } assert.deepEqual(limpo(r[1], r[0]), r[0], `história ${n}`); return r[0]; };
  const bloco = async (addr, pai = null) => { // monta no publicado e entrega aos dois
    const m = V[0], c = L[0].c, t = await c.template(addr, 'Blokun'), alvo = m.compactToTarget(t.header.bits), h = { ...t.header, nonce: new Uint8Array(8) };
    for (let i = 0; ; i++) { new DataView(h.nonce.buffer).setUint32(4, i); if (m.hashMeetsTarget(new Uint8Array(createHash('sha256').update(m.encodeHeader(h)).digest()), alvo)) break; }
    const b = m.encodeBlock(h, t.txs), r = await dois((l) => l.c.addBlock(b).then((x) => [x.status, x.reason ?? null])); assert.equal(r.v[0], 'aceito', r.v[1]); tot.blocos++; return b;
  };
  const igual = () => { const [a, b] = L.map((l) => JSON.parse(JSON.stringify(l.g.load()))); assert.deepEqual(limpo(b, a), a, `história ${n}: carteira guardada`); };
  const novoEndereco = async () => { const r = await dois(async (l) => V[0].toHex(await l.w.minerAddress())); return V[0].fromHex(r.v); };
  for (let i = 0; i < 5; i++) { relogio += 600; await bloco(await novoEndereco()); }
  for (let p = 0; p < PASSOS; p++) {
    relogio += 60; const q = sorte(20);
    if (q < 7) { relogio += 540; await bloco(q < 5 ? await novoEndereco() : new Uint8Array(32).fill(1 + sorte(200))); }
    else if (q < 14) {
      const para = q === 13 ? V[0].fromHex((await dois(async (l) => V[0].toHex(await l.w.newAddress()))).v) : new Uint8Array(createHash('sha256').update(`${n}/${p}`).digest()), valor = 1 + sorte(q === 12 ? 900 * COIN : 80 * COIN), taxa = [0, 1000, 50_000][sorte(3)], op = sorte(2) ? { channel: 'internet' } : {};
      const r = await dois(async (l) => { const x = await l.w.pay(l.c, para, valor, taxa, op); return [V[0].toHex(x.bytes), x.txidHex]; });
      if (r.erro) { tot.recusas++; continue; } tot.pagamentos++;
      await dois((l) => l.c.addTx(V[0].fromHex(r.v[0])).then((x) => [x.status, x.reason ?? null]));
    } else if (q < 16) await dois((l) => l.w.balance(l.c));
    else if (q === 16) { // atualização e volta: cada versão abre o que a outra guardou
      const g = L.map((l) => l.g.load()); L[0].g.save(g[1]); L[1].g.save(g[0]); for (const l of L) l.w = new l.m.KeyWallet(l.g); tot.trocas++;
      const [a, b] = L.map((l) => JSON.parse(JSON.stringify(l.w.state))); assert.deepEqual(limpo(a, g[0]), JSON.parse(JSON.stringify(g[0]))); assert.deepEqual(limpo(b, g[0]), JSON.parse(JSON.stringify(g[0]))); L[0].g.save(g[0]);  L[0].w = new L[0].m.KeyWallet(L[0].g); continue;
    } else if (q === 17) { for (const l of L) { l.w = new l.m.KeyWallet(l.g = guarda(l.m)); await l.w.restore(frase, l.c); } tot.restauros++; }
    else if (q === 18) { // outro ramo, mais longo, toma o lugar dos últimos blocos
      const alt = L[0].c.height, desde = Math.max(1, alt - 1 - sorte(3)), m = V[0], outra = await new m.Chain(m.memoryChainStore(), { net: net(m), clock: () => relogio }).init(); for (let h = 1; h < desde; h++) await outra.addBlock(L[0].c.entryAt(h).bytes);
      const novos = []; while (outra.height <= alt) { relogio += 60; const t = await outra.template(new Uint8Array(32).fill(250), 'Blokun'), alvo = m.compactToTarget(t.header.bits), h = { ...t.header, nonce: new Uint8Array(8) }; for (let i = 0; ; i++) { new DataView(h.nonce.buffer).setUint32(4, i); if (m.hashMeetsTarget(new Uint8Array(createHash('sha256').update(m.encodeHeader(h)).digest()), alvo)) break; } const b = m.encodeBlock(h, t.txs); assert.equal((await outra.addBlock(b)).status, 'aceito'); novos.push(b); }
      for (const b of novos) await dois((l) => l.c.addBlock(b).then((x) => [x.status, x.reason ?? null])); tot.voltas++;
    } else await dois(async (l) => l.w.receiveAddresses(l.c));
    igual(); await dois((l) => l.w.balance(l.c)); await dois((l) => l.w.history(l.c)); assert.equal(L[0].c.tipHex, L[1].c.tipHex);
  }
}
console.log(`✓ ${HISTORIAS} histórias iguais nas duas versões:`, JSON.stringify(tot), '· campos novos, todos vazios:', [...extras].join(', ') || 'nenhum');
