// Ensaio do PR #28 com uma cópia dos eventos reais do relay publicado. Só lê de relay.blokun.org; escreve num banco local.
// Uso: node ensaio/dados-reais.mjs <pasta da main> <pasta do PR>
import { Miniflare } from 'miniflare'; import { build } from 'esbuild';
import { execSync } from 'node:child_process'; import { DatabaseSync } from 'node:sqlite'; import { mkdtempSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const [ANTIGA, NOVA] = process.argv.slice(2); const TAG = 'blokun-1', KINDS = [4747, 4748, 4749, 4750];
const tag = (e, n) => e.tags.find((t) => t[0] === n)?.[1]; const espera = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0; const confere = (ok, texto) => { console.log(`${ok ? '✓' : '✗'} ${texto}`); if (!ok) falhas++; };

function cliente(ws) {
  const f = []; let acorda;
  ws.addEventListener('message', (m) => { f.push(JSON.parse(m.data)); acorda?.(); });
  const ate = async (p, ms = 60000) => { const fim = Date.now() + ms; for (;;) { const i = f.findIndex(p); if (i >= 0) return f.splice(0, i + 1); if (Date.now() > fim) throw new Error('tempo esgotado'); await new Promise((ok) => { acorda = ok; setTimeout(ok, 200); }); } };
  let n = 0;
  return { ws, envia: (m) => ws.send(JSON.stringify(m)),
    async tudo(kind) { const vistos = new Map(); let until;
      for (let pag = 0; pag < 400; pag++) { const id = 'q' + n++; this.envia(['REQ', id, { kinds: [kind], '#t': [TAG], limit: 1000, ...(until !== undefined ? { until } : {}) }]);
        const r = await ate((x) => ['EOSE', 'CLOSED'].includes(x[0]) && x[1] === id); if (r.at(-1)[0] === 'CLOSED') throw new Error('fechada: ' + r.at(-1)[2]); this.envia(['CLOSE', id]);
        const evs = r.filter((x) => x[0] === 'EVENT' && x[1] === id).map((x) => x[2]); let novos = 0; for (const e of evs) if (!vistos.has(e.id)) { vistos.set(e.id, e); novos++; }
        if (evs.length < 1000 || !novos) break; until = Math.min(...evs.map((e) => e.created_at)); }
      return vistos; },
    async publica(e) { this.envia(['EVENT', e]); return (await ate((x) => x[0] === 'OK' && x[1] === e.id)).at(-1); } };
}

const real = new WebSocket('wss://relay.blokun.org'); await new Promise((ok, no) => { real.onopen = ok; real.onerror = () => no(new Error('sem conexão')); });
const c0 = cliente(real); const eventos = [];
for (const k of KINDS) { const m = await c0.tudo(k); console.log(`copiados do relay publicado · kind ${k}: ${m.size}`); eventos.push(...m.values()); } real.close();

const { decodeBlock, headerHash } = await import(NOVA + '/src/core/block.js'); const { fromBase64, toHex } = await import(NOVA + '/src/core/bytes.js');
const blocos = new Map(); for (const e of eventos) if (e.kind === 4747) { const b = fromBase64(e.content); blocos.set(toHex(await headerHash(b.subarray(0, 81))), { e, prev: toHex(decodeBlock(b).header.prev) }); }
const altura = (x) => { let h = 0; for (let b = blocos.get(x); b; b = blocos.get(b.prev)) h++; return h; };
const raiz = (x) => { let r = x; while (blocos.has(r)) r = blocos.get(r).prev; return r; };
const GENESE = '06ce3a1d1f76440ac86c87f8d1295de8087a00210442cea5d48f5af9e5a25428';
const pontas = [...blocos.keys()].filter((x) => raiz(x) === GENESE && ![...blocos.values()].some((b) => b.prev === x)).map((x) => [altura(x), x]).sort((a, b) => b[0] - a[0]);
const principal = []; for (let x = pontas[0][1]; blocos.has(x); x = blocos.get(x).prev) principal.unshift(blocos.get(x).e);
const soltos = [...blocos.keys()].filter((x) => raiz(x) !== GENESE).length;
const semH = [...blocos.values()].filter(({ e }) => tag(e, 'h') === undefined).length;
console.log(`blocos: ${blocos.size} · cadeia principal: ${principal.length} · fora dela: ${blocos.size - principal.length} · sem ligação até o gênese: ${soltos} · sem etiqueta de altura: ${semH}`);
const errados = principal.filter((e, i) => tag(e, 'h') !== undefined && Number(tag(e, 'h')) !== i + 1).length; console.log('blocos da principal com altura anunciada errada:', errados);
{ // Kostab sem dono: saídas de recompensa para o endereço zero
  let poeira = [0, 0], esgotada = [0, 0], blocosPool = 0; const linhas = []; const zero = '00'.repeat(32);
  principal.forEach((e, i) => { const cb = decodeBlock(fromBase64(e.content)).txs[0].tx; const outs = cb.outputs; if (outs.length > 1) blocosPool++;
    for (const o of outs) if (toHex(o.addr) === zero) { const v = Number(o.value); const alvo = v < 1e7 ? poeira : esgotada; alvo[0]++; alvo[1] += v; linhas.push([i + 1, v / 1e8, outs.length, new Date(e.created_at * 1000).toISOString().slice(0, 16)]); } });
  console.log('KOSTAB blocos com mais de uma saída:', blocosPool, '· menos de 0,1 BLUN:', JSON.stringify(poeira), '· 0,1 ou mais:', JSON.stringify(esgotada)); for (const l of linhas) console.log('KOSTAB', JSON.stringify(l)); }
{ const ids = new Set(principal.map((e) => e.id)); const fora = [...blocos.entries()].filter(([, b]) => !ids.has(b.e.id)); const faixas = {};
  const { compactToTarget, hashMeetsTarget } = await import(NOVA + '/src/core/block.js'); let alvoErrado = 0, semPai = 0; const autores = new Map();
  for (const [x, b] of fora) { const h = Number(tag(b.e, 'h')); const f = Math.floor(h / 100) * 100; faixas[f] = (faixas[f] ?? 0) + 1; autores.set(b.e.pubkey, (autores.get(b.e.pubkey) ?? 0) + 1);
    if (raiz(x) !== GENESE) semPai++; else { const irmao = principal[altura(x) - 1]; if (irmao && decodeBlock(fromBase64(irmao.content)).header.bits !== decodeBlock(fromBase64(b.e.content)).header.bits) alvoErrado++; } }
  console.log('ramos por faixa de altura:', JSON.stringify(faixas)); console.log('ramo mais alto:', Math.max(...fora.map(([, b]) => Number(tag(b.e, 'h')))), '· dificuldade diferente do bloco principal na mesma altura:', alvoErrado, '· sem pai:', semPai, '· publicadores:', [...autores.values()].sort((m, n) => n - m).slice(0, 8).join(','));
  let maior = 0; for (const [n, x] of pontas) { let k = 0; for (let y = x; blocos.has(y) && !ids.has(blocos.get(y).e.id); y = blocos.get(y).prev) k++; maior = Math.max(maior, k); } console.log('ramo mais comprido:', maior); if (process.env.SO_RAMOS) process.exit(0); }
const guardados = new Set(principal.slice(-3).map((e) => e.id));

const DIR = mkdtempSync(join(tmpdir(), 'ensaio-'));
const sobe = async (d, novo) => new Miniflare({ modules: true, script: (await build({ entryPoints: [d + '/relay/dist/worker.js'], bundle: true, format: 'esm', write: false, target: 'es2022' })).outputFiles[0].text,
  compatibilityDate: '2026-01-01', durableObjectsPersist: DIR, bindings: { POOL: '1', NET_TAG: TAG }, durableObjects: { RELAY: { className: 'Relay', useSQLite: true }, ...(novo ? { VERIFY_POW: { className: 'RelayPow', useSQLite: true } } : {}) } });
let ip = 0; const liga = async (mf) => { const r = await mf.dispatchFetch('http://relay.blokun.org/', { headers: { Upgrade: 'websocket', 'CF-Connecting-IP': '10.0.0.' + (++ip % 250) } }); const c = cliente(r.webSocket); r.webSocket.accept(); return c; };
const le = async (mf, kind) => { const c = await liga(mf); const m = await c.tudo(kind); c.ws.close(); return m; };
const banco = () => { for (const f of execSync(`find ${DIR} -name '*.sqlite'`).toString().trim().split('\n')) { const d = new DatabaseSync(f); if (d.prepare("SELECT 1 FROM sqlite_master WHERE name='events'").get()) return d; d.close(); } throw new Error('banco não achado'); };

let mf = await sobe(ANTIGA, false); await le(mf, 4747); await mf.dispose();
let db = banco(); const ins = db.prepare('INSERT OR IGNORE INTO events (id, kind, created_at, t, x, h, json) VALUES (?, ?, ?, ?, ?, ?, ?)'); db.exec('BEGIN');
for (const e of eventos.filter((v) => !guardados.has(v.id)).sort((a, b) => a.created_at - b.created_at)) { const h = tag(e, 'h'); ins.run(e.id, e.kind, e.created_at, tag(e, 't'), tag(e, 'x') ?? null, h === undefined ? null : Number(h), JSON.stringify(e)); }
db.exec('COMMIT'); db.close();

mf = await sobe(ANTIGA, false); const antes = {}; for (const k of KINDS) antes[k] = await le(mf, k); await mf.dispose();
console.log('versão atual serve:', JSON.stringify(Object.fromEntries(KINDS.map((k) => [k, antes[k].size]))));

mf = await sobe(NOVA, true); const t0 = Date.now(); let min = Infinity, leituras = 0, novo;
const doente = (await le(mf, 4747)).size; confere(doente === antes[4747].size, `logo depois de atualizar serve ${doente} de ${antes[4747].size} blocos`);
let c = await liga(mf); let r = await c.publica(principal.at(-3)); confere(r[2] === true, `aceita bloco novo durante a migração (${r[3] || 'ok'})`); c.ws.close();
let feito = false; let servidosDurante = [];
while (!feito && Date.now() - t0 < 1500_000) {
  const s = (await le(mf, 4747)).size; const d = banco(); feito = d.prepare("SELECT v FROM meta WHERE k = 'headers-v1:blokun-1'").get()?.v === 'done'; const idx = d.prepare('SELECT count(*) n FROM relay_block_headers').get().n; d.close();
  if (!feito) { min = Math.min(min, s); leituras++; servidosDurante = [s, idx]; await espera(5000); }
}
confere(feito, `migração terminou em ${Math.round((Date.now() - t0) / 1000)} s`); if (leituras) confere(min >= antes[4747].size, `durante a migração, ${leituras} leituras, mínimo de ${min} blocos`);
for (const e of principal.slice(-2)) { c = await liga(mf); r = await c.publica(e); confere(r[2] === true, `aceita o bloco seguinte ${tag(e, 'h')} (${r[3] || 'ok'})`); c.ws.close(); }
const depois = {}; for (const k of KINDS) depois[k] = await le(mf, k);
console.log('PR serve:', JSON.stringify(Object.fromEntries(KINDS.map((k) => [k, depois[k].size]))));
const faltam = principal.filter((e) => !depois[4747].has(e.id)); confere(!faltam.length, `cadeia principal inteira servida (faltam ${faltam.length}: ${faltam.slice(0, 10).map((e) => tag(e, 'h'))})`);
for (const k of [4748, 4749, 4750]) { const f = [...antes[k].keys()].filter((id) => !depois[k].has(id)).length; confere(f === 0, `kind ${k}: nenhum evento perdido (${f})`); }
console.log('ramos antigos que deixam de ser servidos:', [...antes[4747].keys()].filter((id) => !depois[4747].has(id)).length); await mf.dispose();
mf = await sobe(ANTIGA, false); const volta = await le(mf, 4747); confere(principal.every((e) => volta.has(e.id)), `voltar à versão atual: cadeia principal inteira (${volta.size} blocos servidos)`); await mf.dispose();
console.log(falhas ? `${falhas} falha(s)` : 'ensaio aprovado'); process.exit(falhas ? 1 : 0);
