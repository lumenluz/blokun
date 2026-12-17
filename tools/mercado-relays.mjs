// Teste contra os relays PÚBLICOS reais do Mercado P2P (roda no GitHub Actions, que tem internet).
// Para cada relay: publica uma oferta de teste (kind 30747, expiração, tag própria de teste — não aparece
// no mercado), lê de volta pelo mesmo filtro do site, cancela (evento substituível mais novo) e confere
// que a leitura passa a trazer só o cancelamento. No fim, lê o mercado de verdade com buscarOfertas().
import { readFileSync } from 'node:fs';
import { montarOferta, KIND_OFERTA, VALIDADE_S } from '../src/market/ofertas.js';
import { RELAYS_MERCADO, buscarOfertas, publicarEvento, eventoValido, pubkeyDe, novoId } from '../src/market/rede.js';
import { makeEvent } from '../src/transport/nostr.js';

globalThis.nobleSchnorr = new Function(`${readFileSync(new URL('../src/vendor/noble-schnorr.js', import.meta.url), 'utf8')}; return nobleSchnorr;`)();
const TAG_TESTE = 'blokun-1-mercado-teste';
const sk = crypto.getRandomValues(new Uint8Array(32));
const pk = pubkeyDe(sk);
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const agora = () => Math.floor(Date.now() / 1000);

function ler(url, filtro, ms = 12_000) {
  return new Promise((resolve) => {
    const out = []; let fim = false, como = 'tempo esgotado';
    const ws = new WebSocket(url);
    const acabar = () => { if (fim) return; fim = true; try { ws.close(); } catch {} resolve({ eventos: out, como }); };
    setTimeout(acabar, ms);
    ws.onopen = () => ws.send(JSON.stringify(['REQ', 'q', filtro]));
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d[0] === 'EVENT') out.push(d[2]); if (d[0] === 'EOSE') { como = 'EOSE'; acabar(); } if (d[0] === 'CLOSED') { como = `CLOSED ${d[2]}`; acabar(); } };
    ws.onerror = () => { como = 'erro de conexão'; acabar(); };
  });
}

const r = montarOferta({ lado: 'vender', moeda: 'BRL', preco: '0,01', min: '1', max: '2', pagamento: 'teste automático', contatoTipo: 'email', contato: 'blokunkostab@gmail.com', nota: 'teste de CI — ignorar' });
if (r.erro) throw new Error(r.erro);
let falhas = 0;
const ok = (c, msg) => { console.log(`  ${c ? '✓' : '✗'} ${msg}`); if (!c) falhas++; };

const ALVOS = process.env.MERCADO_RELAYS ? process.env.MERCADO_RELAYS.split(',') : RELAYS_MERCADO;
for (const url of ALVOS) {
  console.log(`\n${url}`);
  const id = novoId(), t0 = agora();
  const tags = (lado) => [['d', id], ['t', TAG_TESTE], ['expiration', String(t0 + VALIDADE_S)], ['lado', lado]];
  const ev = await makeEvent(sk, KIND_OFERTA, tags('vender'), JSON.stringify(r.oferta), t0);
  const p = await publicarEvento(ev, { relays: [url] });
  ok(p.aceitos === 1, `aceita a oferta ${p.motivos.join('; ')}`);
  await dorme(2500);
  const filtro = { kinds: [KIND_OFERTA], '#t': [TAG_TESTE], authors: [pk], since: agora() - VALIDADE_S - 60, limit: 500 };
  // Relays indexam com algum atraso: lê de novo algumas vezes antes de concluir que não guardou.
  const lerAte = async (id) => { let l; for (let i = 0; i < 4; i++) { l = await ler(url, filtro); if (l.eventos.some((e) => e.id === id)) break; await dorme(3000); } return l; };
  const l1 = await lerAte(ev.id);
  const volta = l1.eventos.find((e) => e.id === ev.id);
  ok(l1.como === 'EOSE', `responde a busca (${l1.como})`);
  ok(!!volta, 'devolve a oferta pelo filtro kind + #t');
  if (volta) {
    ok(await eventoValido(volta), 'assinatura confere');
    ok(JSON.stringify(volta.tags) === JSON.stringify(ev.tags) && volta.content === ev.content, 'tags (com expiração) e conteúdo intactos');
  }
  await dorme(1500);
  const cancel = await makeEvent(sk, KIND_OFERTA, tags('vender'), JSON.stringify({ v: 1, status: 'cancelada' }), agora());
  const c = await publicarEvento(cancel, { relays: [url] });
  ok(c.aceitos === 1, `aceita o cancelamento ${c.motivos.join('; ')}`);
  await dorme(2500);
  const l2 = await lerAte(cancel.id);
  ok(l2.eventos.some((e) => e.id === cancel.id), 'devolve o cancelamento');
  const velha = l2.eventos.some((e) => e.id === ev.id);
  console.log(`  ${velha ? '·' : '✓'} ${velha ? 'ainda guarda a versão antiga (o site usa a mais nova — sem efeito)' : 'substituiu a versão antiga'}`);
}

console.log('\nMercado real (blokun-1-mercado)');
const t1 = Date.now();
const m = await buscarOfertas();
ok(m.relaysOk === RELAYS_MERCADO.length, `${m.relaysOk} de ${RELAYS_MERCADO.length} relays responderam em ${Date.now() - t1} ms; ${m.ofertas.length} ofertas válidas`);
console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo nos relays reais.');
process.exit(falhas ? 1 : 0);
