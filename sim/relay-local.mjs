// Blokun · simulador — o MESMO código do relay da Cloudflare (relay/relay.js), rodando local
// com SQLite do Node e um servidor WebSocket. Uso: node sim/relay-local.mjs [porta]
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';

/**
 * env: opções do relay (ex.: leitorRaiz). livre: sem limite de eventos por minuto, para testes com um IP só.
 * banco: arquivo do banco, para religar com o mesmo histórico. conferirParte(sql): conferência das partes da pool.
 */
export async function startRelay(port = 7777, { livre = false, banco = ':memory:', conferirParte = null, ...env } = {}) {
  const lib = readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8');
  globalThis.nobleSchnorr = new Function(`${lib}; return nobleSchnorr;`)();
  const file = join(mkdtempSync(join(tmpdir(), 'blokun-relay-')), 'relay.mjs');
  writeFileSync(file, readFileSync(new URL('../relay/relay.js', import.meta.url), 'utf8').replace(/nobleSchnorr\./g, 'globalThis.nobleSchnorr.'));
  const { Relay } = await import(file);
  const db = new DatabaseSync(banco);
  const sql = { exec: (q, ...a) => { const st = db.prepare(q); const rows = /^\s*SELECT/i.test(q) ? st.all(...a) : (st.run(...a), []); return { toArray: () => rows }; } };
  const sockets = new Set();
  if (conferirParte) env.verificarParte = conferirParte(sql);
  const relay = new Relay({ storage: { sql }, acceptWebSocket() {}, getWebSockets: () => [...sockets] }, env);
  if (livre) relay.rate.take = relay.writeBudget.take = relay.readBudget.take = () => true;
  const stats = { events: 0, blocks: 0, txs: 0 };
  const wss = new WebSocketServer({ port });
  wss.on('connection', (raw) => {
    let att = null;
    const ws = { send: (m) => raw.send(m), serializeAttachment: (a) => { att = a; }, deserializeAttachment: () => att };
    sockets.add(ws);
    raw.on('message', async (data) => {
      const text = data.toString();
      try { const m = JSON.parse(text); if (m[0] === 'EVENT') { stats.events++; if (m[1]?.kind === 4747) stats.blocks++; if (m[1]?.kind === 4748) stats.txs++; } } catch {}
      await relay.webSocketMessage(ws, text);
    });
    raw.on('close', () => sockets.delete(ws));
  });
  await new Promise((r) => wss.on('listening', r));
  return { url: `ws://localhost:${port}`, stats, count: () => db.prepare('SELECT kind, COUNT(*) n FROM events GROUP BY kind').all(), close: () => { wss.close(); if (banco !== ':memory:') { for (const c of wss.clients) c.terminate(); db.close(); } } };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = await startRelay(Number(process.argv[2]) || 7777);
  console.log(`relay local em ${r.url}`);
}
