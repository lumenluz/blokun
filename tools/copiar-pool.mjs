// Copia o histórico da pool (listas kind 4750 e partes kind 4749) de um relay para outro, na ordem
// certa (listas primeiro, partes por altura), respeitando o limite por IP do relay de destino.
// Os eventos vão como estão (assinados pelos mineradores); o destino confere tudo de novo.
// Uso: node tools/copiar-pool.mjs wss://relay2.blokun.org wss://relay.blokun.org [minutos-acompanhando]
const [origem = 'wss://relay2.blokun.org', destino = 'wss://relay.blokun.org', minutosVivo = '20'] = process.argv.slice(2);
const TAG = 'blokun-1';
const POR_MINUTO = { 4749: 36, 4750: 9 };   // abaixo do limite do relay (40 e 10 por minuto)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const h = (ev) => Number(ev.tags.find((t) => t[0] === 'h')?.[1] ?? 0);

function abrir(url) {
  return new Promise((ok, falha) => {
    const ws = new WebSocket(url);
    const t = setTimeout(() => falha(new Error('sem conexão: ' + url)), 20_000);
    ws.onopen = () => { clearTimeout(t); ok(ws); };
    ws.onerror = () => { clearTimeout(t); falha(new Error('erro: ' + url)); };
  });
}

async function buscarTudo(ws, kind, since) {
  const vistos = new Map();
  let ate;
  for (let pagina = 0; pagina < 400; pagina++) {
    const id = `c${kind}-${pagina}`;
    const evs = await new Promise((ok) => {
      const lista = [];
      const t = setTimeout(() => ok(lista), 30_000);
      ws.onmessage = (m) => {
        const d = JSON.parse(m.data);
        if (d[1] !== id) return;
        if (d[0] === 'EVENT') lista.push(d[2]);
        if (d[0] === 'EOSE' || d[0] === 'CLOSED') { clearTimeout(t); ok(lista); }
      };
      ws.send(JSON.stringify(['REQ', id, { kinds: [kind], '#t': [TAG], limit: 1000, ...(since ? { since } : {}), ...(ate !== undefined ? { until: ate } : {}) }]));
    });
    ws.send(JSON.stringify(['CLOSE', id]));
    let novos = 0, min = Infinity;
    for (const ev of evs) { min = Math.min(min, ev.created_at); if (!vistos.has(ev.id)) { vistos.set(ev.id, ev); novos++; } }
    if (evs.length < 1000 || !novos) break;
    ate = min;
  }
  return [...vistos.values()];
}

const enviados = new Set();
async function publicar(ws, ev) {
  if (enviados.has(ev.id)) return 'já';
  for (let tentativa = 0; tentativa < 4; tentativa++) {
    const r = await new Promise((ok) => {
      const t = setTimeout(() => ok(['OK', ev.id, false, 'sem resposta']), 30_000);
      ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d[0] === 'OK' && d[1] === ev.id) { clearTimeout(t); ok(d); } };
      ws.send(JSON.stringify(['EVENT', ev]));
    });
    if (r[2] === true) { enviados.add(ev.id); return r[3] && String(r[3]).startsWith('duplicate') ? 'duplicada' : 'guardada'; }
    if (/^rate-limited|sem resposta/.test(String(r[3]))) { await sleep(20_000); continue; }
    enviados.add(ev.id);
    return 'recusada: ' + r[3];
  }
  return 'falhou';
}

async function copiar(src, dst, eventos) {
  const contagem = {};
  for (const ev of eventos) {
    const t0 = Date.now();
    const r = await publicar(dst, ev);
    const chave = r.startsWith('recusada') ? r : r;
    contagem[chave] = (contagem[chave] || 0) + 1;
    if (r !== 'já') await sleep(Math.max(0, 60_000 / POR_MINUTO[ev.kind] - (Date.now() - t0)));
  }
  return contagem;
}

// Modo delta (agendado a cada poucos minutos): só o que o destino ainda não tem das últimas horas,
// com conexões novas a cada rodada (uma conexão parada por muito tempo pode cair sem aviso).
if (process.argv.includes('--delta')) {
  const horas = Number(process.argv[process.argv.indexOf('--delta') + 1]) || 3;
  const since = Math.floor(Date.now() / 1000) - horas * 3600;
  const src = await abrir(origem), dst = await abrir(destino);
  const temNoDestino = new Set([...(await buscarTudo(dst, 4750)), ...(await buscarTudo(dst, 4749, since))].map((e) => e.id));
  const listasNovas = (await buscarTudo(src, 4750)).filter((e) => !temNoDestino.has(e.id));
  const partesNovas = (await buscarTudo(src, 4749, since)).filter((e) => !temNoDestino.has(e.id)).sort((a, b) => h(a) - h(b) || a.created_at - b.created_at);
  console.log(`delta ${origem} → ${destino}: ${listasNovas.length} listas, ${partesNovas.length} partes`);
  if (listasNovas.length || partesNovas.length) console.log(JSON.stringify(await copiar(src, dst, [...listasNovas, ...partesNovas])));
  src.close(); dst.close();
  process.exit(0);
}

const src = await abrir(origem);
const dst = await abrir(destino);
const listas = await buscarTudo(src, 4750);
const partes = (await buscarTudo(src, 4749)).sort((a, b) => h(a) - h(b) || a.created_at - b.created_at);
console.log(`origem: ${listas.length} listas, ${partes.length} partes (alturas ${partes.length ? h(partes[0]) : '-'} a ${partes.length ? h(partes.at(-1)) : '-'})`);
console.log('listas:', JSON.stringify(await copiar(src, dst, listas)));
console.log('partes:', JSON.stringify(await copiar(src, dst, partes)));
// acompanha as novas até a troca dos mineradores
const fim = Date.now() + Number(minutosVivo) * 60_000;
src.close(); dst.close();
while (Date.now() < fim) {
  await sleep(60_000);
  const src = await abrir(origem), dst = await abrir(destino);
  const novas = (await buscarTudo(src, 4750)).filter((e) => !enviados.has(e.id));
  const novasPartes = (await buscarTudo(src, 4749)).filter((e) => !enviados.has(e.id)).sort((a, b) => h(a) - h(b));
  if (novas.length || novasPartes.length) console.log(new Date().toISOString(), 'novas:', JSON.stringify(await copiar(src, dst, [...novas, ...novasPartes])));
  src.close(); dst.close();
}
console.log('fim');
