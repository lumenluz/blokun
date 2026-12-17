// Raio-x da rede Blokun ao vivo: lê os relays, refaz a cadeia principal e relata saúde, mineradores, pool e pagamentos.
import WebSocket from '../relay/node_modules/ws/wrapper.mjs';
import { decodeBlock, compactToTarget, workOf } from '../src/core/block.js';
import { toHex } from '../src/core/bytes.js';

const RELAYS = ['wss://relay.blokun.org', 'wss://relay2.blokun.org', 'wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];
const TAG = 'blokun-1';
const agora = Math.floor(Date.now() / 1000);
const hora = (t) => new Date(t * 1000).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const pegar = (url, filtros, ms = 25000) => new Promise((res) => {
  const evs = []; let n = 0, ws;
  const fim = (erro) => { clearTimeout(t); try { ws.close(); } catch {} res({ evs, erro }); };
  const t = setTimeout(() => fim('tempo esgotado'), ms);
  try { ws = new WebSocket(url); } catch (e) { return fim(String(e)); }
  ws.on('open', () => filtros.forEach((f, i) => ws.send(JSON.stringify(['REQ', 'q' + i, f]))));
  ws.on('message', (m) => { const d = JSON.parse(m); if (d[0] === 'EVENT') evs.push(d[2]); if (d[0] === 'EOSE' && ++n === filtros.length) fim(null); });
  ws.on('error', (e) => fim(String(e.message || e)));
});
const faixa = (a, b) => { const r = []; for (let i = a; i <= b; i++) r.push(String(i)); return r; };

// 1) pontas de cada relay
const pontas = {};
for (const url of RELAYS) {
  const r = await pegar(url, [{ kinds: [4747], '#t': [TAG], limit: 5 }], 15000);
  const hs = r.evs.map((e) => +e.tags.find((x) => x[0] === 'h')?.[1]).filter(Number.isFinite);
  pontas[url] = r.erro && !hs.length ? `FORA (${r.erro})` : `ponta #${Math.max(...hs)}`;
}
console.log('== Relays'); for (const [u, s] of Object.entries(pontas)) console.log(' ', u, '→', s);

// 2) blocos dos dois relays do projeto, cadeia principal pelo maior trabalho
const blocos = new Map(), anunciou = new Map();
let maxH = 0;
for (const url of RELAYS.slice(0, 2)) {
  const r0 = await pegar(url, [{ kinds: [4747], '#t': [TAG], limit: 1 }], 15000);
  const topo = Math.max(0, ...r0.evs.map((e) => +e.tags.find((x) => x[0] === 'h')?.[1] || 0));
  maxH = Math.max(maxH, topo);
  for (let a = Math.max(1, topo - 600); a <= topo + 5; a += 150) {
    const r = await pegar(url, [{ kinds: [4747], '#t': [TAG], '#h': faixa(a, a + 149), limit: 2000 }]);
    for (const e of r.evs) {
      try {
        const bytes = Uint8Array.from(Buffer.from(e.content, 'base64'));
        const b = decodeBlock(bytes);
        const hex = e.tags.find((x) => x[0] === 'x')?.[1];
        if (hex && !blocos.has(hex)) blocos.set(hex, { hex, h: +e.tags.find((x) => x[0] === 'h')[1], prev: toHex(b.header.prev), time: b.header.time, bits: b.header.bits, txs: b.txs });
        const v = anunciou.get(hex); if (!v || e.created_at < v.ca) anunciou.set(hex, { pub: e.pubkey.slice(0, 6), ca: e.created_at });
      } catch {}
    }
  }
}
for (const b of blocos.values()) if (!Number.isFinite(b.h)) b.h = 0;
// trabalho acumulado (dentro da janela) para escolher a ponta
const lista = [...blocos.values()].sort((a, b) => a.h - b.h);
const acum = new Map();
for (const b of lista) acum.set(b.hex, (acum.get(b.prev) || 0n) + workOf(compactToTarget(b.bits)));
if (!lista.length) { console.log('Sem blocos lidos.'); process.exit(0); }
let ponta = lista.reduce((m, b) => (!m || acum.get(b.hex) > acum.get(m.hex) ? b : m), null);
const principal = []; for (let c = ponta; c; c = blocos.get(c.prev)) principal.push(c);
principal.reverse();
const naPrincipal = new Set(principal.map((b) => b.hex));
console.log(`\n== Cadeia principal (janela de ${principal.length} blocos)`);
console.log(`  ponta #${ponta.h} · ${hora(ponta.time)} · há ${Math.round((agora - ponta.time) / 60)} min`);

// 3) ritmo e força
const ritmo = (n) => { const a = principal.slice(-n); const dt = a.at(-1).time - a[0].time; const w = a.slice(1).reduce((s, b) => s + Number(workOf(compactToTarget(b.bits))), 0); return `${n} blocos: ${(dt / 60 / (a.length - 1)).toFixed(1)} min/bloco · ${(w / dt / 1e6).toFixed(2)} MH/s`; };
for (const n of [12, 36, 144]) if (principal.length > n) console.log('  ' + ritmo(n));
const intervalos = principal.slice(-50).map((b, i, a) => i ? b.time - a[i - 1].time : 0).slice(1);
console.log(`  maior intervalo nos últimos 50: ${Math.round(Math.max(...intervalos) / 60)} min · negativos (relógio): ${intervalos.filter((x) => x < 0).length}`);

// 4) ramos laterais / reorganizações recentes
const laterais = lista.filter((b) => !naPrincipal.has(b.hex) && b.h > ponta.h - 300);
console.log(`\n== Blocos fora da cadeia principal (últimos 300): ${laterais.length}`);
for (const b of laterais.slice(-10)) console.log(`  #${b.h} ${b.hex.slice(0, 10)} · ${hora(b.time)} · anunciado por ${anunciou.get(b.hex)?.pub}`);

// 5) mineradores
const sig = (b) => { const x = b.txs[0]?.tx?.coinbase?.extra; if (!x?.length) return '—'; if (x[0] === 66 && x[1] === 75 && x[2] === 80 && x[3] === 49) return 'Pool Blokun'; return Buffer.from(x).toString('latin1').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 20) || '—'; };
const contar = (n, f) => { const c = {}; principal.slice(-n).forEach((b) => { const k = f(b); c[k] = (c[k] || 0) + 1; }); return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}:${v}`).join('  '); };
console.log('\n== Mineradores (chave que anunciou)');
for (const n of [30, 100]) console.log(`  últimos ${n}: ${contar(n, (b) => anunciou.get(b.hex)?.pub || '?')}`);
console.log('== Programa (assinatura)');
for (const n of [30, 100]) console.log(`  últimos ${n}: ${contar(n, sig)}`);
const pool = principal.filter((b) => sig(b) === 'Pool Blokun');
console.log(`  blocos da pool na janela: ${pool.length}${pool.length ? ' · último #' + pool.at(-1).h + ' ' + hora(pool.at(-1).time) : ''}`);

// 6) pagamentos (transações além da recompensa)
const comPag = principal.filter((b) => b.txs.length > 1);
console.log(`\n== Pagamentos na janela: ${comPag.reduce((s, b) => s + b.txs.length - 1, 0)} em ${comPag.length} blocos`);
for (const b of comPag.slice(-5)) console.log(`  #${b.h} · ${hora(b.time)} · ${b.txs.length - 1} pagamento(s)`);
const r4748 = await pegar(RELAYS[1], [{ kinds: [4748], '#t': [TAG], since: agora - 6 * 3600, limit: 200 }]);
console.log(`  transações anunciadas nas últimas 6 h (relay2): ${r4748.evs.length}`);

// 7) pool (partes da última meia hora)
const rp = await pegar(RELAYS[1], [{ kinds: [4749], '#t': [TAG], since: agora - 1800, limit: 3000 }]);
let w = 0; const raizes = new Set();
for (const e of rp.evs) { try { const b = Buffer.from(e.content, 'base64'); let o = 82; const lc = b.readUInt16BE(o); o += 2 + lc; const nr = b[o]; o += 1 + 32 * nr + 2; w += Number(workOf(compactToTarget(b.readUInt32BE(o + 69)))); raizes.add(b.slice(o + 37, o + 69).toString('hex').slice(0, 6)); } catch {} }
console.log(`\n== Pool (30 min): ${rp.evs.length} partes · ${Math.round(w / 1800)} H/s · ${raizes.size} mineradores`);
