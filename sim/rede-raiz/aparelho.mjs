// Um aparelho da rede simulada, num processo só dele: cadeia, relay, carteira e pool da versão que está em `raiz`
// (a pasta do código: a publicada ou a nova). Obedece ao simulador por mensagens. Nada aqui é código da rede.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { pathToFileURL } from 'node:url';

const op = JSON.parse(process.env.APARELHO);
const usar = (f) => import(pathToFileURL(join(op.raiz, f)).href);
globalThis.nobleSchnorr = runInThisContext(readFileSync(join(op.raiz, 'src/vendor/noble-schnorr.js'), 'utf8') + '\n;nobleSchnorr;');
const { networkParams } = await usar('node/lib/networks.mjs');
const { Chain, memoryChainStore } = await usar('src/core/chain.js');
const { encodeBlock, hashMeetsTarget } = await usar('src/core/block.js');
const { KeyWallet, SCAN_GAP, RECOVERY_GAP } = await usar('src/core/keys.js');
const { NostrSync } = await usar('src/transport/nostr.js');
const { PoolSessao } = await usar('src/pool/sessao.js');
const { toHex, fromHex } = await usar('src/core/bytes.js');
const { blockReward } = await usar('src/core/params.js');
const { chaveEnd } = await usar('src/pool/rede.js');
const nova = existsSync(join(op.raiz, 'src/core/raiz.js'));
const SINAL = nova ? (await usar('src/core/raiz.js')).SINAL_RAIZ : ''; // cada versão avisa com o texto dela

const net = networkParams('regtest', { genesisTime: op.genesis, maturity: 10, raiz: op.regraRaiz });
const arq = (n) => join(op.pasta, n), json = (n, padrao) => (existsSync(arq(n)) ? JSON.parse(readFileSync(arq(n), 'utf8')) : padrao);
let agora = op.agora;
const chain = new Chain({
  ...memoryChainStore(),
  async loadBlocks() { return existsSync(arq('blocos')) ? readFileSync(arq('blocos'), 'utf8').trim().split('\n').map((l) => [+l.split(' ')[0], Buffer.from(l.split(' ')[1], 'base64')]).sort((a, b) => a[0] - b[0]).map(([, b]) => new Uint8Array(b)) : []; },
  async saveBlock(_h, bytes, altura) { appendFileSync(arq('blocos'), `${altura} ${Buffer.from(bytes).toString('base64')}\n`); },
}, { net, clock: () => agora });
await chain.init();
const w = new KeyWallet({ load: () => json('carteira.json', null), save: (s) => writeFileSync(arq('carteira.json'), JSON.stringify(s)) });
let motores = null;
if (nova) {
  motores = new (await usar('node/lib/root-workers.mjs')).RootWorkers(2);
  w.motoresDeRaiz = () => motores.executores();
}
if (op.palavras) await w.restore(op.palavras, chain); else if (!w.exists) await w.createNew();
const guardado = json('estado.json', {}), guarda = { get: (k) => guardado[k] ?? null, set(k, v) { guardado[k] = v; writeFileSync(arq('estado.json'), JSON.stringify(guardado)); } };
const sync = new NostrSync(chain, { relays: op.relays, store: guarda, gapMs: 15, repairMs: 1500, okTimeoutMs: 1500, retainFor: (hex) => w.isMine(hex) });
sync.start();
let pool = null;
const sha = (b) => new Uint8Array(createHash('sha256').update(b).digest());
const moer = (cab, alvo) => {
  const hb = cab.slice();
  for (let n = 0; ; n++) { hb[77] = n >>> 24; hb[78] = (n >>> 16) & 255; hb[79] = (n >>> 8) & 255; hb[80] = n & 255; const h = sha(hb); if (hashMeetsTarget(h, alvo)) return { hb, h }; }
};

const fazer = {
  estado() {
    const u = createHash('sha256');
    for (const [k, x] of [...chain.utxo].sort((a, b) => (a[0] < b[0] ? -1 : 1))) u.update(`${k}|${x.value}|${x.addrHex}|${x.height}|${x.coinbase}\n`);
    const b = w.balance(chain);
    return {
      altura: chain.height, ponta: chain.tipHex, moedas: u.digest('hex'), soma: [...chain.utxo.values()].reduce((s, x) => s + x.value, 0), criado: chain.mined,
      fila: [...chain.mempool.keys()].sort(), raiz: nova ? chain.estadoRaiz() : null, relay: sync.connected,
      saldo: b.spendable + b.immature + (b.travado ?? 0) + (b.aguardando ?? 0), gastavel: b.spendable, entrando: b.incoming, travado: b.travado ?? 0,
      pool: pool ? { pronta: pool.pronta, ponta: pool.cadeia.ponta?.hex ?? null, altura: pool.cadeia.ponta?.altura ?? -1, raizes: !!pool.usandoRaizes, recusadas: pool.relay.recusadas } : null,
    };
  },
  /** Soma das moedas que a carteira reconhece como dela, contada direto na cadeia. */
  meus() { let s = 0, n = 0; for (const x of chain.utxo.values()) if (w.isMine(x.addrHex)) { s += x.value; n++; } return { s, n }; },
  /** Cada bloco: a coinbase paga exatamente prêmio + taxas, e nada vai para o endereço sem dono. */
  auditar() {
    const erros = []; let daPool = 0, comSinal = 0;
    for (let h = 1; h <= chain.height; h++) {
      const e = chain.entryAt(h), cb = e.txs[0].tx;
      const total = cb.outputs.reduce((s, o) => s + o.value, 0);
      let taxas = 0;
      for (const { tx } of e.txs.slice(1)) taxas += tx.inputs.reduce((s, i) => s + chain.allOutputs.get(toHex(i.prevTxid))[i.prevIndex].value, 0) - tx.outputs.reduce((s, o) => s + o.value, 0);
      if (total !== blockReward(h, net) + taxas) erros.push(`bloco ${h}: coinbase ${total}, esperado ${blockReward(h, net) + taxas}`);
      for (const o of cb.outputs) if (!o.addr.some((x) => x)) erros.push(`bloco ${h}: ${o.value} kostab sem dono`);
      const texto = Buffer.from(cb.coinbase.extra).toString('latin1');
      if (texto.includes('BKP1')) daPool++;
      if (texto.includes(SINAL)) comSinal++;
    }
    return { erros, daPool, comSinal };
  },
  async minerar({ n = 1, vazio = false } = {}) {
    for (let i = 0; i < n; i++) {
      if (!vazio) agora += 60;
      const tpl = await chain.template(await w.minerAddress(), op.sinal ? `Blokun ${SINAL}` : 'Blokun'), { hb } = moer(tpl.headerBytes, tpl.target);
      const r = await chain.addBlock(encodeBlock({ ...tpl.header, nonce: hb.slice(73, 81) }, tpl.txs));
      if (r.status !== 'aceito') throw new Error(`bloco recusado: ${r.status} ${r.reason ?? ''}`);
    }
    return { ponta: chain.tipHex, altura: chain.height, agora };
  },
  async entrarNaPool({ taxaTexto, impressao, regra3 }) {
    if (pool) pool.parar();
    pool = await new PoolSessao({
      chain, sk: sha(op.nome), guarda, relays: op.relays, taxaTexto, taxaImpressao: impressao, alturaRegra2: 0, alturaRegra3: regra3,
      novosEnderecos: async (q) => (await w.newAddresses(q, 'mineração')).map((addr) => ({ tipo: 1, addr })),
      raizesDaCarteira: () => (nova ? w.raizesDaPool() : []),
    }).iniciar();
    return true;
  },
  async sairDaPool() { pool?.parar(); pool = null; return true; },
  async parte() {
    agora += 30;
    const c = await pool.candidato(), { hb, h } = moer(c.cabecalho, c.alvoParte), r = await pool.entregar(c, hb, h);
    return { ...r, altura: chain.height, agora };
  },
  async endereco({ fixo = false } = {}) {
    if (fixo) { const r = await w.garantirRaiz(chain); return r && { tipo: r.tipo, hex: r.addr }; }
    return { tipo: 1, hex: toHex(await w.newAddress('receber')) };
  },
  async pagar({ para, valor, taxa = 0 }) { const r = await w.pay(chain, fromHex(para.hex), valor, taxa, nova ? { toType: para.tipo === 1 ? 0 : para.tipo } : {}); const a = await chain.addTx(r.bytes); if (a.status !== 'aceita') throw new Error(`pagamento recusado: ${a.status} ${a.reason ?? ''}`); return r.txidHex; },
  async receber({ b64 }) { const r = await chain.addTx(new Uint8Array(Buffer.from(b64, 'base64'))); return { status: r.status, motivo: r.reason }; },
  /** As mesmas buscas que o app faz sozinho (src/core/wallet-sync.js) e as dos endereços fixos. */
  async sincronizar() {
    const ate = () => Math.max(w.state.rescannedUpTo || 0, w.state.nextKey + SCAN_GAP);
    if (w.state.needsRescan) for (const g of [SCAN_GAP, RECOVERY_GAP]) await w.rescan(chain, 10000, g, { minIndex: ate(), markSynced: g === RECOVERY_GAP });
    if (nova) { await w.recuperarRaizes?.(chain, { etapa: 'comum' }); await w.sincronizarRaizes(chain); }
    return true;
  },
  async recuperarTudo() { if (nova) await w.recuperarRaizes(chain); return true; },
  async destravar() { return w.destravarPresas(chain); },
  /** Duas raízes de 65.536 de verdade. Levam minutos: ficam guardadas entre uma simulação e outra, com a carteira dona. */
  async raizesDaPool({ guardadas }) {
    if (guardadas && !(w.state.raizes ?? []).some((r) => r.tipo === 5)) { w.state.raizes = [...(w.state.raizes ?? []), ...guardadas]; w.save(); }
    const r = await w.garantirRaizesDaPool(chain);
    return r && w.state.raizes.filter((x) => x.tipo === 5);
  },
  carteira() { return w.state; },
  palavras() { return w.phrase; },
  relogio({ t }) { agora = Math.max(agora, t); return agora; },
  minhaChave({ hex, tipo }) { return tipo === 1 ? w.isMine(hex) : chaveEnd(tipo, fromHex(hex)); },
};
process.on('message', async ({ id, cmd, arg }) => {
  try { process.send({ id, r: await fazer[cmd](arg ?? {}) }); } catch (e) { process.send({ id, erro: e.message, pilha: e.stack }); }
});
process.on('disconnect', () => process.exit(0));
process.send({ pronto: true });
