// Diagnóstico de lentidão: dificuldade exigida agora × força real, blocos além da ponta em qualquer relay, escuta ao vivo.
import WebSocket from '../relay/node_modules/ws/wrapper.mjs';
import { decodeBlock, compactToTarget, targetToCompact, workOf } from '../src/core/block.js';
import { toHex } from '../src/core/bytes.js';
const RELAYS = ['wss://relay.blokun.org', 'wss://relay2.blokun.org', 'wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.nostr.band', 'wss://nostr.wine'];
const TAG = 'blokun-1', T = 600, N = 60;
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
const blocos = new Map();
const guardar = (e, url) => { try { const b = decodeBlock(Uint8Array.from(Buffer.from(e.content, 'base64'))); const hex = e.tags.find((x) => x[0] === 'x')?.[1]; const h = +e.tags.find((x) => x[0] === 'h')?.[1];
  const v = blocos.get(hex) || { hex, h, prev: toHex(b.header.prev), time: b.header.time, bits: b.header.bits, pub: e.pubkey.slice(0, 6), relays: new Set(), ca: e.created_at }; v.relays.add(url.replace('wss://', '')); blocos.set(hex, v); } catch {} };
// 1) qualquer bloco >= 1080 em qualquer relay (ramos ou blocos que não chegaram ao relay2)
console.log('== Blocos de altura >= 1080 em todos os relays');
for (const url of RELAYS) { const r = await pegar(url, [{ kinds: [4747], '#t': [TAG], '#h': faixa(1080, 1200), limit: 500 }], 15000); r.evs.forEach((e) => guardar(e, url)); console.log(`  ${url}: ${r.evs.length} eventos${r.erro ? ' (' + r.erro + ')' : ''}`); }
for (const b of [...blocos.values()].sort((a, b) => a.h - b.h)) console.log(`  #${b.h} ${b.hex.slice(0, 10)} prev ${b.prev.slice(0, 10)} · ${hora(b.time)} · anunciado ${hora(b.ca)} por ${b.pub} · em: ${[...b.relays].join(', ')}`);
// 2) janela de 80 blocos do relay2 para recalcular o LWMA
const r = await pegar('wss://relay2.blokun.org', [{ kinds: [4747], '#t': [TAG], '#h': faixa(980, 1100), limit: 1000 }]);
r.evs.forEach((e) => guardar(e, 'wss://relay2.blokun.org'));
const lista = [...blocos.values()].sort((a, b) => a.h - b.h);
const acum = new Map(); for (const b of lista) acum.set(b.hex, (acum.get(b.prev) || 0n) + workOf(compactToTarget(b.bits)));
const ponta = lista.reduce((m, b) => (!m || acum.get(b.hex) > acum.get(m.hex) ? b : m), null);
const cad = []; for (let c = ponta; c; c = blocos.get(c.prev)) cad.push(c); cad.reverse();
const win = cad.slice(-(N + 1));
let wsum = 0, st = 0n; for (let i = 1; i < win.length; i++) { const s = Math.max(1, Math.min(6 * T, win[i].time - win[i - 1].time)); wsum += s * i; st += compactToTarget(win[i].bits); }
const n = win.length - 1;
const next = (st / BigInt(n)) * BigInt(wsum) / BigInt((n * (n + 1) / 2) * T);
const trabalho = Number(workOf(next));
console.log(`\n== Próximo bloco (#${ponta.h + 1}) exige ~${(trabalho / 1e6).toFixed(1)} milhões de tentativas Argon2id (bits ${targetToCompact(next).toString(16)})`);
console.log(`  ponta #${ponta.h} minerada ${hora(ponta.time)} · há ${Math.round((agora - ponta.time) / 60)} min`);
for (const hs of [100e3, 200e3, 300e3, 540e3, 1000e3, 1500e3]) console.log(`  com ${(hs / 1e3).toFixed(0)} kH/s → média ${(trabalho / hs / 60).toFixed(0)} min por bloco`);
console.log('\n== Últimos 25 blocos: altura · hora · intervalo · tentativas exigidas · quem anunciou');
cad.slice(-25).forEach((b, i, a) => { const prev = blocos.get(b.prev); console.log(`  #${b.h} · ${hora(b.time)} · ${prev ? Math.round((b.time - prev.time) / 60) + ' min' : '?'} · ${(Number(workOf(compactToTarget(b.bits))) / 1e6).toFixed(1)} M · ${b.pub}`); });
// força média pelos mineradores entre #1040 e ponta
const fr = (k) => { const a = cad.slice(-k); const dt = a.at(-1).time - a[0].time; const w = a.slice(1).reduce((s, b) => s + Number(workOf(compactToTarget(b.bits))), 0); return w / dt; };
console.log(`\n  força estimada: últimos 6 blocos ${(fr(7) / 1e3).toFixed(0)} kH/s · 12: ${(fr(13) / 1e3).toFixed(0)} kH/s · 60: ${(fr(61) / 1e3).toFixed(0)} kH/s`);
// 3) escuta ao vivo 4 min: blocos e partes da pool
console.log('\n== Escuta ao vivo (4 min) em relay2, damus, nos.lol');
const ouvidos = [];
await Promise.all(['wss://relay2.blokun.org', 'wss://relay.damus.io', 'wss://nos.lol'].map((url) => new Promise((res) => {
  let ws; try { ws = new WebSocket(url); } catch { return res(); }
  const t = setTimeout(() => { try { ws.close(); } catch {} res(); }, 240000);
  ws.on('open', () => ws.send(JSON.stringify(['REQ', 'v', { kinds: [4747, 4748, 4749], '#t': [TAG], since: Math.floor(Date.now() / 1000) }])));
  ws.on('message', (m) => { const d = JSON.parse(m); if (d[0] === 'EVENT') ouvidos.push(`${url.replace('wss://', '')} kind ${d[2].kind} h=${d[2].tags.find((x) => x[0] === 'h')?.[1] ?? '-'} por ${d[2].pubkey.slice(0, 6)}`); });
  ws.on('error', () => { clearTimeout(t); res(); });
})));
const resumo = {}; ouvidos.forEach((o) => { resumo[o] = (resumo[o] || 0) + 1; });
console.log(Object.keys(resumo).length ? Object.entries(resumo).map(([k, v]) => `  ${k} ×${v}`).join('\n') : '  nada recebido');
